import dataSource from '../src/modules/database/data-source.js';
import { Order } from '../src/modules/database/entities/order.entity.js';
import { seedDatabase } from '../src/modules/database/seed/seed-database.js';
import { startObservedApp } from './observability-helper.js';

const PORT = 22_952;
const DEMO_EMAIL = 'customer.one@example.com';
const DEMO_PASSWORD = 'demo-password';
const DEMO_ORDER_KEY = 'seed-order-001';
const TARGET_ROUTE = '/orders/:id';
const TOP_FINITE_LE = '5';

type PromSample = {
  name: string;
  labels: Record<string, string>;
  value: number;
};

function parsePromSamples(text: string): PromSample[] {
  const samples: PromSample[] = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match =
      /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{([^}]*)\})?\s+([0-9eE.+\-]+)$/.exec(
        line,
      );
    if (!match) continue;
    const [, name, labelStr = '', valueStr] = match;
    const labels: Record<string, string> = {};
    for (const m of labelStr.matchAll(/([a-zA-Z_][a-zA-Z0-9_]*)="([^"]*)"/g)) {
      labels[m[1]] = m[2];
    }
    samples.push({ name, labels, value: Number(valueStr) });
  }
  return samples;
}

async function scrapeMetrics(baseUrl: string): Promise<PromSample[]> {
  const res = await fetch(`${baseUrl}/metrics`);
  if (!res.ok) throw new Error(`GET /metrics failed with ${res.status}`);
  return parsePromSamples(await res.text());
}

function summarize(samples: PromSample[]) {
  const reqSamples = samples.filter((s) => s.name === 'http_requests_total');
  const routeReqs = reqSamples.filter((s) => s.labels.route === TARGET_ROUTE);
  const total = routeReqs.reduce((acc, s) => acc + s.value, 0);
  const errors = routeReqs
    .filter((s) => /^5\d\d$/.test(s.labels.status ?? ''))
    .reduce((acc, s) => acc + s.value, 0);

  const durCount = samples
    .filter(
      (s) =>
        s.name === 'http_request_duration_seconds_count' &&
        s.labels.route === TARGET_ROUTE,
    )
    .reduce((acc, s) => acc + s.value, 0);
  const topBucket = samples
    .filter(
      (s) =>
        s.name === 'http_request_duration_seconds_bucket' &&
        s.labels.route === TARGET_ROUTE &&
        s.labels.le === TOP_FINITE_LE,
    )
    .reduce((acc, s) => acc + s.value, 0);

  return {
    series: reqSamples.length,
    total,
    errors,
    aboveTopBucket: durCount - topBucket,
  };
}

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
  if (!res.ok) throw new Error(`Login failed with ${res.status}`);
  const body = (await res.json()) as { accessToken: string };
  return body.accessToken;
}

async function main(): Promise<void> {
  const orderId = await prepareSeededOrderId();
  const app = await startObservedApp(PORT);

  try {
    const token = await login(app.baseUrl);
    const headers = { authorization: `Bearer ${token}` };

    // Warm up all 3 bounded status codes on /orders/:id before measuring series-before
    await fetch(`${app.baseUrl}/orders/${orderId}`, { headers });
    await fetch(`${app.baseUrl}/orders/900000`, { headers });
    await fetch(`${app.baseUrl}/orders/${orderId}`, {
      headers: { ...headers, 'x-simulate-error': '500' },
    });

    const before = summarize(await scrapeMetrics(app.baseUrl));

    let sentOk = 0;
    let sentFail = 0;

    // 20 real 200 OK lookups on seeded order
    for (let i = 0; i < 20; i += 1) {
      const res = await fetch(`${app.baseUrl}/orders/${orderId}`, { headers });
      await res.arrayBuffer();
      if (res.status >= 500) sentFail += 1;
      else sentOk += 1;
    }

    // 100 distinct order IDs (10 simulated 500s + 90 404s) to prove bounded cardinality
    for (let i = 1; i <= 100; i += 1) {
      const distinctId = 900_000 + i;
      const failHeaders =
        i <= 10 ? { ...headers, 'x-simulate-error': '500' } : headers;
      const res = await fetch(`${app.baseUrl}/orders/${distinctId}`, {
        headers: failHeaders,
      });
      await res.arrayBuffer();
      if (res.status >= 500) sentFail += 1;
      else sentOk += 1;
    }

    const after = summarize(await scrapeMetrics(app.baseUrl));

    const counterDelta = after.total - before.total;
    const errorsDelta = after.errors - before.errors;

    console.log(`sent-ok=${sentOk}`);
    console.log(`sent-fail=${sentFail}`);
    console.log(`counter-delta=${counterDelta}`);
    console.log(`errors-delta=${errorsDelta}`);
    console.log(`above-top-bucket=${after.aboveTopBucket}`);
    console.log(`series-before=${before.series}`);
    console.log(`series-after=${after.series}`);

    const ok =
      sentOk + sentFail >= 50 &&
      counterDelta === sentOk + sentFail &&
      errorsDelta === sentFail &&
      after.aboveTopBucket === 0 &&
      after.series === before.series;

    if (!ok) {
      process.exitCode = 1;
    }
  } finally {
    await app.stop();
    if (dataSource.isInitialized) await dataSource.destroy();
  }
}

void main();
