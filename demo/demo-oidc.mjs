import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

async function startLocalOidcServer(publicJwk) {
  const server = createServer((req, res) => {
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    if (req.url === '/.well-known/openid-configuration') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          issuer: baseUrl,
          jwks_uri: `${baseUrl}/.well-known/jwks`,
        }),
      );
      return;
    }

    if (req.url === '/.well-known/jwks') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: [publicJwk] }));
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return { server, issuer: `http://127.0.0.1:${addr.port}` };
}

function runGate(issuer, audience, token) {
  return new Promise((resolve) => {
    const child = spawn('node', ['scripts/oidc-gate.mjs'], {
      env: {
        ...process.env,
        OIDC_POLICY_PATH: 'oidc/policy.json',
        OIDC_ISSUER: issuer,
        OIDC_AUDIENCE: audience,
        OIDC_TOKEN: token,
      },
    });
    let stdout = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.on('close', (code) => {
      resolve({ status: code ?? 1, stdout: stdout.trim() });
    });
  });
}

function tamperSignature(jwt) {
  const parts = jwt.split('.');
  const sig = parts[2];
  const flipped = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
  return `${parts[0]}.${parts[1]}.${flipped}`;
}

async function main() {
  const audience = 'marketplace-api-deploy';
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const publicJwk = {
    ...(await exportJWK(publicKey)),
    kid: 'local-demo-key-1',
    alg: 'RS256',
    use: 'sig',
  };

  const { server, issuer } = await startLocalOidcServer(publicJwk);

  try {
    const greenToken = await new SignJWT({
      sub: 'repo:offerfluffy@126505100/NODE-PRO-MARKETPLACE-API@1360085378:ref:refs/heads/main',
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'local-demo-key-1' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

    const foreignSubToken = await new SignJWT({
      sub: 'repo:evil/attacker:ref:refs/heads/main',
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'local-demo-key-1' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

    const badSigToken = tamperSignature(greenToken);

    const cases = [
      { name: 'green', token: greenToken, expectExit: 0 },
      { name: 'foreign-sub', token: foreignSubToken, expectExit: 1 },
      { name: 'bad-signature', token: badSigToken, expectExit: 1 },
    ];

    let allOk = true;
    for (const c of cases) {
      const result = await runGate(issuer, audience, c.token);
      console.log(`case=${c.name}`);
      console.log(result.stdout);
      if (result.status !== c.expectExit) {
        allOk = false;
      }
    }

    process.exit(allOk ? 0 : 1);
  } finally {
    server.close();
  }
}

main();
