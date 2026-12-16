import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

function runExit(cmd, args, extraEnv = {}) {
  const res = spawnSync(cmd, args, {
    stdio: 'pipe',
    encoding: 'utf8',
    env: { ...process.env, ...extraEnv },
  });
  return res.status ?? 1;
}

function hasOasdiff() {
  return spawnSync('oasdiff', ['--version'], { stdio: 'ignore' }).status === 0;
}

function runOasdiff(baseFile, revFile) {
  if (hasOasdiff()) {
    return runExit('oasdiff', ['breaking', '--fail-on', 'ERR', baseFile, revFile]);
  }
  const absBase = path.resolve(baseFile);
  const absRev = path.resolve(revFile);
  return runExit('docker', [
    'run',
    '--rm',
    '-v',
    `${absBase}:/base.yaml:ro`,
    '-v',
    `${absRev}:/rev.yaml:ro`,
    'tufin/oasdiff:v1.11.7',
    'breaking',
    '--fail-on',
    'ERR',
    '/base.yaml',
    '/rev.yaml',
  ]);
}

// 1. Types & lint
const typesOk =
  runExit('npx', ['tsc', '--noEmit']) === 0 && runExit('npm', ['run', 'lint']) === 0
    ? 0
    : 1;

const brokenTypeFile = path.resolve('src/__gate_broken_types.tmp.ts');
let typesBroken = 0;
try {
  writeFileSync(
    brokenTypeFile,
    "export const brokenGateCheck: number = 'not-a-number';\n",
  );
  typesBroken = runExit('npx', ['tsc', '--noEmit']);
} finally {
  rmSync(brokenTypeFile, { force: true });
}

// 2. Contract (oasdiff)
const specPath = path.resolve('openapi/openapi.yaml');
const contractOk = runOasdiff(specPath, specPath);
const tmpDir = mkdtempSync(path.join(tmpdir(), 'hw32-gates-'));
let contractBroken = 0;
try {
  const brokenSpec = path.join(tmpDir, 'broken-openapi.yaml');
  const raw = readFileSync(specPath, 'utf8');
  writeFileSync(
    brokenSpec,
    raw.replace('  /products:', '  /products-removed-in-pr:'),
  );
  contractBroken = runOasdiff(specPath, brokenSpec);
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}

// 3. Architecture (dependency-cruiser)
const archOk = runExit('npx', [
  'depcruise',
  'src',
  '--config',
  '.dependency-cruiser.cjs',
]);
const brokenArchFile = path.resolve(
  'src/modules/database/__gate_broken_arch.tmp.ts',
);
let archBroken = 0;
try {
  writeFileSync(
    brokenArchFile,
    "import { OrdersController } from '../orders/orders.controller.js';\nexport const leak = OrdersController;\n",
  );
  archBroken = runExit('npx', [
    'depcruise',
    'src',
    '--config',
    '.dependency-cruiser.cjs',
  ]);
} finally {
  rmSync(brokenArchFile, { force: true });
}

// 4. Image scan (HW #28 scripts/scan.mjs)
const targetImage = process.env.IMAGE ?? 'marketplace-api:local';
if (runExit('docker', ['image', 'inspect', targetImage]) !== 0) {
  const tokenFile = path.resolve('.npm_token');
  const createdToken = !existsSync(tokenFile);
  if (createdToken) {
    writeFileSync(tokenFile, 'local-demo-dummy-token');
  }
  try {
    const buildStatus = runExit('npm', ['run', 'image:build']);
    if (buildStatus !== 0) {
      console.error(`Failed to build ${targetImage} before scan (exit=${buildStatus})`);
    }
  } finally {
    if (createdToken) {
      rmSync(tokenFile, { force: true });
    }
  }
}
const imageOk = runExit('npm', ['run', 'scan'], { SCAN_MAX: '99999' });
const imageBroken = runExit('npm', ['run', 'scan'], { SCAN_MAX: '-1' });

console.log(`types-ok=${typesOk}`);
console.log(`types-broken=${typesBroken}`);
console.log(`contract-ok=${contractOk}`);
console.log(`contract-broken=${contractBroken}`);
console.log(`arch-ok=${archOk}`);
console.log(`arch-broken=${archBroken}`);
console.log(`image-ok=${imageOk}`);
console.log(`image-broken=${imageBroken}`);

const allGood =
  typesOk === 0 &&
  typesBroken !== 0 &&
  contractOk === 0 &&
  contractBroken !== 0 &&
  archOk === 0 &&
  archBroken !== 0 &&
  imageOk === 0 &&
  imageBroken !== 0;

process.exit(allGood ? 0 : 1);
