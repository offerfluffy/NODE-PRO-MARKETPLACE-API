import { setTimeout as delay } from 'node:timers/promises';
import dataSource from '../src/modules/database/data-source.js';
import { Order } from '../src/modules/database/entities/order.entity.js';
import { seedDatabase } from '../src/modules/database/seed/seed-database.js';
import { makeTraceparent, startObservedApp } from './observability-helper.js';

const PORT = 22_953;
const DEMO_EMAIL = 'customer.one@example.com';
const DEMO_PASSWORD = 'demo-password';
const DEMO_ORDER_KEY = 'seed-order-001';

type TempoSpan = {
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  name?: string;
  status?: { code?: number | string };
};

type TempoTraceResponse = {
  batches?: Array<{
    scopeSpans?: Array<{
      spans?: TempoSpan[];
    }>;
  }>;
};

function toHexId(raw: string | undefined, byteLen: number): string {
  if (!raw) return '';
  const cleaned = raw.trim();
  if (/^[0-9a-fA-F]+$/.test(cleaned) && cleaned.length === byteLen * 2) {
    return cleaned.toLowerCase();
  }
  return Buffer.from(cleaned, 'base64').toString('hex').toLowerCase();
}

export async function fetchTraceSpans(
  traceApiUrl: string,
  traceId: string,
  timeoutMs = 15_000,
): Promise<TempoSpan[]> {
  const base = traceApiUrl.replace(/\/+$/, '');
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/api/traces/${traceId}`);
      if (res.ok) {
        const body = (await res.json()) as TempoTraceResponse;
        const spans =
          body.batches?.flatMap(
            (b) => b.scopeSpans?.flatMap((s) => s.spans ?? []) ?? [],
          ) ?? [];
        if (spans.length >= 2) {
          return spans;
        }
      }
    } catch {
      // retry until timeout
    }
    await delay(300);
  }

  return [];
}

export function analyzeSpans(
  spans: TempoSpan[],
  expectedTraceId: string,
  expectedParentId: string,
) {
  const spanIds = new Set(spans.map((s) => toHexId(s.spanId, 8)));

  let orphanSpans = 0;
  let allMatchHeader = spans.length > 0;
  let hasErrorStatus = false;

  for (const span of spans) {
    const tid = toHexId(span.traceId, 16);
    const pid = toHexId(span.parentSpanId, 8);

    if (tid !== expectedTraceId.toLowerCase()) {
      allMatchHeader = false;
    }

    if (pid && pid !== expectedParentId.toLowerCase() && !spanIds.has(pid)) {
      orphanSpans += 1;
    }

    if (
      span.status?.code === 2 ||
      span.status?.code === 'STATUS_CODE_ERROR'
    ) {
      hasErrorStatus = true;
    }
  }

  return {
    spanCount: spans.length,
    orphanSpans,
    traceMatchesHeader: allMatchHeader ? 1 : 0,
    spanStatusError: hasErrorStatus ? 1 : 0,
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
  const traceApiUrl =
    process.env.TRACE_API_URL?.trim() || 'http://127.0.0.1:22904';
  const orderId = await prepareSeededOrderId();
  const app = await startObservedApp(PORT);
  let stopped = false;

  try {
    const token = await login(app.baseUrl);
    const tp = makeTraceparent();

    const res = await fetch(`${app.baseUrl}/orders/${orderId}`, {
      headers: {
        authorization: `Bearer ${token}`,
        traceparent: tp.traceparent,
        'x-simulate-error': '500',
      },
    });
    await res.arrayBuffer();
    if (res.status !== 500) {
      throw new Error(`Expected 500 from simulated error, got ${res.status}`);
    }

    // Stop app gracefully so shutdownTracing() runs forceFlush() immediately
    await app.stop();
    stopped = true;

    const spans = await fetchTraceSpans(traceApiUrl, tp.traceId);
    const analysis = analyzeSpans(spans, tp.traceId, tp.parentId);
    const matchedLogLines = app.jsonLines.filter(
      (line) => line.trace_id === tp.traceId,
    );
    const traceMatchesLog =
      matchedLogLines.length > 0 && analysis.traceMatchesHeader === 1 ? 1 : 0;

    console.log(`spans=${analysis.spanCount}`);
    console.log(`orphan-spans=${analysis.orphanSpans}`);
    console.log(`trace-matches-header=${analysis.traceMatchesHeader}`);
    console.log(`trace-matches-log=${traceMatchesLog}`);
    console.log(`span-status-error=${analysis.spanStatusError}`);

    const ok =
      analysis.spanCount >= 2 &&
      analysis.orphanSpans === 0 &&
      analysis.traceMatchesHeader === 1 &&
      traceMatchesLog === 1 &&
      analysis.spanStatusError === 1;

    if (!ok) {
      process.exitCode = 1;
    }
  } finally {
    if (!stopped) await app.stop();
    if (dataSource.isInitialized) await dataSource.destroy();
  }
}

void main();
