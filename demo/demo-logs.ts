import { setTimeout as delay } from 'node:timers/promises';
import dataSource from '../src/modules/database/data-source.js';
import { Order } from '../src/modules/database/entities/order.entity.js';
import { seedDatabase } from '../src/modules/database/seed/seed-database.js';
import {
  makeTraceparent,
  startObservedApp,
  type LogRecord,
} from './observability-helper.js';

const PORT = 22_951;
const DEMO_EMAIL = 'customer.one@example.com';
const DEMO_PASSWORD = 'demo-password';
const DEMO_ORDER_KEY = 'seed-order-001';
const BURST_SIZE = 8;
const SECRET_TOKEN_MARKER = 'SECRET_BEARER_MARKER_L29';
const SECRET_PASSWORD_MARKER = 'SECRET_PASSWORD_MARKER_L29';

async function prepareSeededOrderId(): Promise<string> {
  await dataSource.initialize();
  await dataSource.runMigrations();
  await seedDatabase(dataSource);
  const order = await dataSource.getRepository(Order).findOneByOrFail({
    idempotencyKey: DEMO_ORDER_KEY,
  });
  return order.id;
}

async function login(baseUrl: string): Promise<string> {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: DEMO_EMAIL, password: DEMO_PASSWORD }),
  });
  if (!res.ok) {
    throw new Error(`Login failed with status ${res.status}`);
  }
  const body = (await res.json()) as { accessToken: string };
  return body.accessToken;
}

function logsForTrace(lines: LogRecord[], traceId: string): LogRecord[] {
  return lines.filter((line) => line.trace_id === traceId);
}

async function main(): Promise<void> {
  const orderId = await prepareSeededOrderId();
  const app = await startObservedApp(PORT);

  try {
    const token = await login(app.baseUrl);
    const authHeaders = {
      authorization: `Bearer ${token}`,
      'x-tenant-id': 'tenant-demo',
    };

    // 1. Single request across >= 3 layers with explicit traceparent
    const single = makeTraceparent();
    const singleRes = await fetch(`${app.baseUrl}/orders/${orderId}`, {
      headers: { ...authHeaders, traceparent: single.traceparent },
    });
    if (!singleRes.ok) {
      throw new Error(
        `Single GET /orders/${orderId} returned ${singleRes.status}`,
      );
    }

    // 2. Burst of 8 parallel requests, each with its own traceparent
    const burstTraces = Array.from({ length: BURST_SIZE }, () =>
      makeTraceparent(),
    );
    const burstResponses = await Promise.all(
      burstTraces.map((tp) =>
        fetch(`${app.baseUrl}/orders/${orderId}`, {
          headers: { ...authHeaders, traceparent: tp.traceparent },
        }),
      ),
    );
    for (const res of burstResponses) {
      if (!res.ok) throw new Error(`Burst request returned ${res.status}`);
    }

    // 3. Secret redaction: send Bearer token + password marker
    const secretTp = makeTraceparent();
    await fetch(`${app.baseUrl}/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${SECRET_TOKEN_MARKER}`,
        traceparent: secretTp.traceparent,
      },
      body: JSON.stringify({
        email: DEMO_EMAIL,
        password: SECRET_PASSWORD_MARKER,
      }),
    });

    await delay(200);

    const singleLogs = logsForTrace(app.jsonLines, single.traceId);
    const singleLayers = new Set(
      singleLogs
        .map((l) => l.layer)
        .filter((x): x is string => typeof x === 'string'),
    );
    const distinctTraceIds = new Set(singleLogs.map((l) => l.trace_id)).size;

    const burstCounts = burstTraces.map(
      (tp) => logsForTrace(app.jsonLines, tp.traceId).length,
    );
    const burstTraceIds = burstCounts.filter((c) => c > 0).length;
    const expectedCount = burstCounts[0] ?? 0;
    const burstUneven = burstCounts.filter((c) => c !== expectedCount).length;

    const secretLogs = logsForTrace(app.jsonLines, secretTp.traceId);
    const secretReqLogged = secretLogs.length > 0 ? 1 : 0;
    const secretInLogs = app.rawLines.filter(
      (line) =>
        line.includes(SECRET_TOKEN_MARKER) ||
        line.includes(SECRET_PASSWORD_MARKER),
    ).length;

    const nonJsonLines = app.nonJsonLines.length;
    const traceIdMatchesHeader = singleLogs.length > 0 ? 1 : 0;

    console.log(`non-json-lines=${nonJsonLines}`);
    console.log(`layers=${singleLayers.size}`);
    console.log(`distinct-trace-ids=${distinctTraceIds}`);
    console.log(`trace-id-matches-header=${traceIdMatchesHeader}`);
    console.log(`burst=${BURST_SIZE}`);
    console.log(`burst-trace-ids=${burstTraceIds}`);
    console.log(`burst-uneven=${burstUneven}`);
    console.log(`secret-req-logged=${secretReqLogged}`);
    console.log(`secret-in-logs=${secretInLogs}`);

    const ok =
      nonJsonLines === 0 &&
      singleLayers.size >= 3 &&
      distinctTraceIds === 1 &&
      traceIdMatchesHeader === 1 &&
      BURST_SIZE >= 8 &&
      burstTraceIds === BURST_SIZE &&
      burstUneven === 0 &&
      secretReqLogged === 1 &&
      secretInLogs === 0;

    if (!ok) {
      if (nonJsonLines > 0) {
        console.error('Non-JSON lines sample:', app.nonJsonLines.slice(0, 5));
      }
      process.exitCode = 1;
    }
  } finally {
    await app.stop();
    if (dataSource.isInitialized) await dataSource.destroy();
  }
}

void main();
