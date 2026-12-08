import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

export type LogRecord = Record<string, unknown>;

export type Traceparent = {
  traceId: string;
  parentId: string;
  traceparent: string;
};

export function makeTraceparent(): Traceparent {
  const traceId = randomBytes(16).toString('hex');
  const parentId = randomBytes(8).toString('hex');
  return {
    traceId,
    parentId,
    traceparent: `00-${traceId}-${parentId}-01`,
  };
}

export type ObservedApp = {
  baseUrl: string;
  rawLines: string[];
  jsonLines: LogRecord[];
  nonJsonLines: string[];
  stop: () => Promise<void>;
};

export async function startObservedApp(port: number): Promise<ObservedApp> {
  const baseUrl = `http://127.0.0.1:${port}`;
  const rawLines: string[] = [];
  const jsonLines: LogRecord[] = [];
  const nonJsonLines: string[] = [];

  const child: ChildProcess = spawn(
    process.execPath,
    ['--import', './dist/observability/tracing.js', 'dist/main.js'],
    {
      env: { ...process.env, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  let buffer = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8');
    const parts = buffer.split('\n');
    buffer = parts.pop() ?? '';
    for (const line of parts) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      rawLines.push(trimmed);
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          jsonLines.push(parsed as LogRecord);
        } else {
          nonJsonLines.push(trimmed);
        }
      } catch {
        nonJsonLines.push(trimmed);
      }
    }
  });

  const stderrChunks: string[] = [];
  child.stderr?.on('data', (chunk: Buffer) => {
    stderrChunks.push(chunk.toString('utf8'));
  });

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `App exited early (code=${child.exitCode}):\n${stderrChunks.join('')}`,
      );
    }
    try {
      const res = await fetch(`${baseUrl}/readyz`);
      if (res.ok) {
        return {
          baseUrl,
          rawLines,
          jsonLines,
          nonJsonLines,
          stop: () => stopChild(child),
        };
      }
    } catch {
      // keep polling until ready
    }
    await delay(200);
  }

  await stopChild(child);
  throw new Error(`App did not become ready on ${baseUrl}/readyz within 30s`);
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
  });
  child.kill('SIGTERM');
  await Promise.race([exited, delay(5_000)]);
  if (child.exitCode === null) {
    child.kill('SIGKILL');
    await exited;
  }
}
