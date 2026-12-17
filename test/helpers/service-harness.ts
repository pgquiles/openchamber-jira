// The service harness shared by the contract tests: it runs the checked-in
// `service/main.js` the way OpenChamber does — a loopback port and bearer, a
// callback listener that plays OpenChamber's outbound proxy (handle → Jira
// origin, Basic credential, allowed methods) — and a typed `call` that parses
// every answer with the SDK's tracker schemas.

import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

import {
  OPENCHAMBER_HOST_CALLBACK_URL,
  SOURCE_CONTROL_OUTBOUND_METHODS,
  TRACKER_OUTBOUND_PATH,
  TRACKER_PROVIDER_PATH,
  isTrackerProviderWriteMethod,
  type TrackerProviderDataByMethod,
  type TrackerProviderInputs,
  type TrackerProviderMethod,
  type TrackerProviderResult,
} from '@openchamber/sdk';
import { trackerProviderSchemasV1 } from '@openchamber/sdk/schemas';

export const serviceEntry = fileURLToPath(new URL('../../service/main.js', import.meta.url));
export const PROVIDER = 'ext-jira-tracker';
export const READ_ONLY: readonly string[] = ['GET'];

export type Grant = { origin: string; token: string | null; email: string; methods: readonly string[] };

export const freePort = (): Promise<number> => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    server.close(() => resolve(Number(typeof address === 'object' && address ? address.port : 0)));
  });
});

export type RunningService = { child: ChildProcess; port: number; token: string };

export const startService = async (callbackUrl: string): Promise<RunningService> => {
  const token = randomBytes(16).toString('hex');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const port = await freePort();
    const child = spawn('node', [serviceEntry], {
      env: {
        PATH: process.env.PATH,
        OPENCHAMBER_SERVICE_PORT: String(port),
        OPENCHAMBER_SERVICE_TOKEN: token,
        [OPENCHAMBER_HOST_CALLBACK_URL]: callbackUrl,
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
    const deadline = Date.now() + 5000;
    let healthy = false;
    while (Date.now() < deadline && !healthy) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/health`, { headers: { authorization: `Bearer ${token}` } });
        healthy = response.ok;
      } catch {
        // not listening yet
      }
      if (!healthy) await new Promise((resolve) => { setTimeout(resolve, 25); });
    }
    if (healthy) return { child, port, token };
    child.kill();
    if (!stderr.includes('EADDRINUSE')) throw new Error(`service did not start:\n${stderr}`);
  }
  throw new Error('service could not find a free port');
};

/** OpenChamber's outbound proxy: a handle names the origin, the credential and
 * the methods the call may use; the proxy pins the request to that origin. */
export const startProxy = (handles: Map<string, Grant>) => {
  const proxy = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      if (new URL(request.url).pathname !== TRACKER_OUTBOUND_PATH) {
        return Response.json({ error: { message: 'not found', code: 'NOT_FOUND' } }, { status: 404 });
      }
      const grant = handles.get((request.headers.get('authorization') ?? '').replace(/^Bearer /, ''));
      if (!grant) {
        return Response.json({ error: { message: 'Unknown handle', code: 'HANDLE_UNKNOWN' } }, { status: 403 });
      }
      const outbound = await request.json() as {
        method: string;
        path: string;
        query?: Record<string, string>;
        headers?: Record<string, string>;
        body?: string;
      };
      if (!grant.methods.includes(outbound.method)) {
        return Response.json({
          error: { message: `A read's handle sends GET; ${outbound.method} is refused`, code: 'METHOD_NOT_ALLOWED' },
        }, { status: 403 });
      }
      const target = new URL(outbound.path, grant.origin);
      if (target.origin !== grant.origin) {
        return Response.json({ error: { message: 'Off the instance', code: 'OFF_ORIGIN' } }, { status: 403 });
      }
      for (const [key, value] of Object.entries(outbound.query ?? {})) target.searchParams.set(key, value);
      const headers = new Headers(outbound.headers as Record<string, string> | undefined);
      if (grant.token !== null) {
        headers.set('authorization', `Basic ${Buffer.from(`${grant.email}:${grant.token}`).toString('base64')}`);
      }
      let answer: Response;
      try {
        answer = await fetch(target, {
          method: outbound.method,
          headers,
          body: outbound.body,
          redirect: 'manual',
        });
      } catch {
        return Response.json({
          error: { message: 'The forge did not answer', code: 'FORGE_UNREACHABLE' },
        }, { status: 502 });
      }
      // The host relays content-type, Retry-After and the numeric headers,
      // never Location.
      const relayed: Record<string, string> = {
        'content-type': answer.headers.get('content-type') ?? '',
      };
      for (const [name, value] of answer.headers) {
        const lower = name.toLowerCase();
        if (lower === 'retry-after' || lower.startsWith('x-ratelimit-')) relayed[lower] = value;
      }
      return Response.json({
        status: answer.status,
        headers: relayed,
        body: await answer.text(),
      });
    },
  });
  return { port: proxy.port, stop: () => proxy.stop(true) };
};

export type CallOptions<M extends TrackerProviderMethod> = {
  token: string | null;
  account?: { id: string; login: string | null } | null;
  input?: TrackerProviderInputs[M];
  methods?: readonly string[];
  origin?: string;
  email?: string;
};

/** A `call(method, options)` bound to one running service. `defaults.origin`
 * and `defaults.email` fill what a call does not name, matching the fake Jira
 * the tests run against. */
export const callFactory = (
  service: RunningService,
  handles: Map<string, Grant>,
  defaults: { origin: string; email: string },
) => {
  let requests = 0;
  const call = async <M extends TrackerProviderMethod>(
    method: M,
    { token, account = null, input, methods, origin, email }: CallOptions<M>,
  ): Promise<TrackerProviderResult> => {
    const handle = randomBytes(16).toString('base64url');
    const callOrigin = origin ?? defaults.origin;
    handles.set(handle, {
      origin: callOrigin,
      token,
      email: email ?? defaults.email,
      methods: methods ?? (isTrackerProviderWriteMethod(method) ? SOURCE_CONTROL_OUTBOUND_METHODS : READ_ONLY),
    });
    try {
      const response = await fetch(`http://127.0.0.1:${service.port}${TRACKER_PROVIDER_PATH}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${service.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          v: 1,
          requestId: `req-${requests += 1}`,
          method,
          provider: PROVIDER,
          session: { instance: callOrigin, handle, account },
          input: input ?? {},
        }),
      });
      if (response.status !== 200) throw new Error(`${method} answered HTTP ${response.status}: ${await response.text()}`);
      return trackerProviderSchemasV1.envelope.parse(await response.json()) as TrackerProviderResult;
    } finally {
      handles.delete(handle);
    }
  };
  return call;
};

/** The data of a call that must have succeeded, parsed with its own schema. */
export const readOf = <M extends TrackerProviderMethod>(
  method: M,
  result: TrackerProviderResult,
): TrackerProviderDataByMethod[M] => {
  if (!result.ok) throw new Error(`${method} failed: ${result.error.message}`);
  const parsed = trackerProviderSchemasV1.data[method].safeParse(result.data);
  if (!parsed.success) throw new Error(`${method} does not match its schema: ${parsed.error.message}`);
  // SAFETY: `schemas.data[method]` is the schema of this method's answer.
  return parsed.data as TrackerProviderDataByMethod[M];
};
