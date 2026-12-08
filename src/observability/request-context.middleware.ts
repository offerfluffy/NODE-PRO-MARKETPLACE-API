import { Injectable, NestMiddleware } from '@nestjs/common';
import { runWithRequestContext } from './request-context.js';
import { AsyncResource } from 'async_hooks';
import { createLayerLogger } from './logger.js';
import { NextFunction, Request, Response } from 'express';

const httpLogger = createLayerLogger('http');

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const tenant = req.header('x-tenant-id');
    const idempotencyKey = req.header('idempotency-key');

    runWithRequestContext({ tenant, idempotencyKey }, () => {
      res.on(
        'finish',
        AsyncResource.bind(() => {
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
