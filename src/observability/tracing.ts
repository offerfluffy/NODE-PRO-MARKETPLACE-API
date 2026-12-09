import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';

function buildTracesUrl(): string {
  const raw =
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim() || 'http://127.0.0.1:22918';
  const normalized = raw.replace(/\/+$/, '');
  return normalized.endsWith('/v1/traces')
    ? normalized
    : `${normalized}/v1/traces`;
}

const traceExporter = new OTLPTraceExporter({ url: buildTracesUrl() });

const sdk = new NodeSDK({
  resource: resourceFromAttributes({
    [ATTR_SERVICE_NAME]:
      process.env.OTEL_SERVICE_NAME?.trim() || 'marketplace-api',
  }),
  traceExporter,
  instrumentations: [
    new HttpInstrumentation(),
    new ExpressInstrumentation(),
    new PgInstrumentation(),
  ],
});

let started = false;

if (process.env.OTEL_SDK_DISABLED !== 'true') {
  sdk.start();
  started = true;
}

export async function shutdownTracing(): Promise<void> {
  if (!started) {
    return;
  }
  started = false;
  await sdk.shutdown();
}
