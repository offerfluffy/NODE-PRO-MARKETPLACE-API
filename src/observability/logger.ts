import pino from 'pino';
import { getRequestContext } from './request-context.js';
import { isSpanContextValid, trace } from '@opentelemetry/api';

export const rootLogger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  redact: {
    paths: [
      'password',
      'authorization',
      'cookie',
      'accessToken',
      'refreshToken',
      '*.password',
      '*.authorization',
      '*.cookie',
      '*.accessToken',
      '*.refreshToken',
      'headers.authorization',
      'headers.cookie',
      'req.headers.authorization',
      'req.headers.cookie',
      'body.password',
      'req.body.password',
      'body.refreshToken',
      'req.body.refreshToken',
    ],
    censor: '[REDACTED]',
  },
  mixin() {
    const spanContext = trace.getActiveSpan()?.spanContext();

    const ctx = getRequestContext();
    return {
      ...(spanContext && isSpanContextValid(spanContext)
        ? { trace_id: spanContext.traceId, span_id: spanContext.spanId }
        : {}),
      ...(ctx ?? {}),
    };
  },
});

export function createLayerLogger(layer: string) {
  return rootLogger.child({ layer });
}
