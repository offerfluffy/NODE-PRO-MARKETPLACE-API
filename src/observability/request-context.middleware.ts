import { Injectable, NestMiddleware } from '@nestjs/common';
import { AsyncResource } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import { runWithRequestContext } from './request-context.js';
import { createLayerLogger } from './logger.js';
import { normalizeRoute, recordHttpMetrics } from './metrics.js';

const httpLogger = createLayerLogger('http');

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const startNs = process.hrtime.bigint();
    const tenant = req.header('x-tenant-id');
    const idempotencyKey = req.header('idempotency-key');

    runWithRequestContext({ tenant, idempotencyKey }, () => {
      res.on(
        'finish',
        AsyncResource.bind(() => {
          if (req.path !== '/metrics') {
            const durationSeconds =
              Number(process.hrtime.bigint() - startNs) / 1e9;
            recordHttpMetrics(
              req.method,
              normalizeRoute(req),
              res.statusCode,
              durationSeconds,
            );
          }

          httpLogger.info(
            {
              method: req.method,
              path: req.path,
              status: res.statusCode,
              headers: req.headers,
              body: req.body,
            },
            'http request',
          );
        }),
      );
      next();
    });
  }
}
