import { AsyncLocalStorage } from 'async_hooks';

export type RequestContext = {
  userId?: string;
  tenant?: string;
  idempotencyKey?: string;
};

export const requestContextStorage = new AsyncLocalStorage<RequestContext>();

export function runWithRequestContext<T>(
  initial: RequestContext,
  fn: () => T,
): T {
  return requestContextStorage.run({ ...initial }, fn);
}

export function getRequestContext(): RequestContext | undefined {
  return requestContextStorage.getStore();
}

export function setRequestContextFields(patch: Partial<RequestContext>): void {
  const store = requestContextStorage.getStore();
  if (!store) return;

  if (patch.userId !== undefined) store.userId = patch.userId;
  if (patch.tenant !== undefined) store.tenant = patch.tenant;
  if (patch.idempotencyKey !== undefined)
    store.idempotencyKey = patch.idempotencyKey;
}
