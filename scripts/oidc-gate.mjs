import { readFileSync } from 'node:fs';
import { createRemoteJWKSet, jwtVerify } from 'jose';

function loadPolicy(policyPath) {
  const raw = readFileSync(policyPath, 'utf8');
  const policy = JSON.parse(raw);
  if (!policy.issuer || !policy.audience || !Array.isArray(policy.allowedSubjects)) {
    throw new Error(`Invalid OIDC policy file: ${policyPath}`);
  }
  return policy;
}

async function fetchGitHubOidcToken(audience) {
  const reqUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const reqToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!reqUrl || !reqToken) {
    throw new Error(
      'Missing OIDC_TOKEN and GitHub Actions OIDC env vars (did you forget permissions: id-token: write on the job?)',
    );
  }
  const sep = reqUrl.includes('?') ? '&' : '?';
  const url = `${reqUrl}${sep}audience=${encodeURIComponent(audience)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${reqToken}` },
  });
  if (!res.ok) {
    throw new Error(`Failed to request OIDC token from GitHub: HTTP ${res.status}`);
  }
  const body = await res.json();
  if (!body.value) {
    throw new Error('GitHub OIDC response did not contain token value');
  }
  return body.value;
}

async function discoverJwksUri(issuer) {
  const base = issuer.replace(/\/+$/, '');
  const res = await fetch(`${base}/.well-known/openid-configuration`);
  if (!res.ok) {
    throw new Error(`OIDC discovery failed at ${base}: HTTP ${res.status}`);
  }
  const doc = await res.json();
  if (!doc.jwks_uri) {
    throw new Error('openid-configuration response missing jwks_uri');
  }
  return doc.jwks_uri;
}

async function main() {
  const policyPath = process.env.OIDC_POLICY_PATH || 'oidc/policy.json';
  const policy = loadPolicy(policyPath);

  const issuer = process.env.OIDC_ISSUER || policy.issuer;
  const audience = process.env.OIDC_AUDIENCE || policy.audience;
  const token = process.env.OIDC_TOKEN || (await fetchGitHubOidcToken(audience));
  const jwksUri = process.env.OIDC_JWKS_URI || (await discoverJwksUri(issuer));

  const jwks = createRemoteJWKSet(new URL(jwksUri));

  let payload;
  try {
    const verified = await jwtVerify(token, jwks, {
      issuer,
      audience,
      algorithms: ['RS256'],
    });
    payload = verified.payload;
  } catch {
    console.log('sig-verified=0');
    console.log('policy-allow=0');
    process.exit(1);
  }

  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  const iss = typeof payload.iss === 'string' ? payload.iss : '';
  const aud = Array.isArray(payload.aud)
    ? payload.aud.join(',')
    : String(payload.aud ?? '');

  const allowed = policy.allowedSubjects.includes(sub);

  console.log('sig-verified=1');
  console.log(`policy-allow=${allowed ? 1 : 0}`);
  console.log(`oidc-iss=${iss}`);
  console.log(`oidc-aud=${aud}`);
  console.log(`oidc-sub=${sub}`);

  process.exit(allowed ? 0 : 1);
}

main().catch((err) => {
  console.error(err.message);
  console.log('sig-verified=0');
  console.log('policy-allow=0');
  process.exit(1);
});
