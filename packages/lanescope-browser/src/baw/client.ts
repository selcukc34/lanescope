// The BAW REST calls, with the browser session only: every request is
// fetch(url, { credentials: "include" }), so the browser adds the session
// cookies of the user's BAW sign-in. Lanescope never asks for, stores or
// sends a password or token of its own, and sends requests to the BAW
// origin of the open Process Designer tab only.
//
//   GET {base}/rest/bpm/wle/pd/v1/assets?containerRef={branchId}    the branch's app and objects (Process Designer's own call)
//   GET {base}/rest/bpm/wle/v1/processApps                          the process apps (when assets does not answer)
//   GET {base}/bpm/repo/projects/{appId}/branches                   the app's tracks (Changes: a track's tip as the baseline)
//   GET {base}/bpm/repo/projects/{appId}/export?branch={branchId}   the branch tip as a .twx
//   GET {base}/bpm/repo/projects/{appId}/export?snapshot={snapId}   a snapshot as a .twx (Changes: the baseline)
//
// The export does not check that the branch or the snapshot belongs to the
// app: BAW sends the app's default branch for a branch of another app, and
// the other app's snapshot for a snapshot id of another app (BAW 8.6.6). The
// caller checks package.xml of what came.
//
// `fetch` is passed in, so the tests use a fake one.

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type BawErrorKind =
  /** 401 / 403, or a sign-in page instead of the answer. */
  | 'session'
  | 'not-found'
  | 'not-acceptable'
  | 'server'
  | 'http'
  | 'network'
  | 'aborted'
  /** 200, but not JSON / not a zip. */
  | 'bad-response'
  | 'too-large';

export class BawError extends Error {
  constructor(
    readonly kind: BawErrorKind,
    message: string,
    readonly details: { request: string; status?: number; statusText?: string; body?: string } = { request: '' },
  ) {
    super(message);
    this.name = 'BawError';
  }
}

/** Characters of a server's error body kept for Details. */
export const MAX_ERROR_BODY = 600;

export interface DownloadProgress {
  received: number;
  /** From Content-Length; undefined when the server sends none. */
  total?: number;
}

export interface Download {
  bytes: Uint8Array;
  /** Wall time of the download in ms. */
  ms: number;
}

const PROCESS_APPS = '/rest/bpm/wle/v1/processApps';

export function processAppsUrl(base: string): string {
  return `${base}${PROCESS_APPS}`;
}

export function assetsUrl(base: string, branchId: string): string {
  return `${base}/rest/bpm/wle/pd/v1/assets?containerRef=${encodeURIComponent(branchId)}`;
}

/** What an export holds: a branch's tip (what Designer edits) or a snapshot. */
export type ExportOf = { branch: string } | { snapshot: string };

export function exportUrl(base: string, appId: string, of: ExportOf): string {
  const query = 'branch' in of ? `branch=${encodeURIComponent(of.branch)}` : `snapshot=${encodeURIComponent(of.snapshot)}`;
  return `${base}/bpm/repo/projects/${encodeURIComponent(appId)}/export?${query}`;
}

export function branchesUrl(base: string, appId: string): string {
  return `${base}/bpm/repo/projects/${encodeURIComponent(appId)}/branches`;
}

/** GET processApps: the parsed JSON. */
export function getProcessApps(fetchFn: FetchLike, base: string, signal?: AbortSignal): Promise<unknown> {
  return getJson(fetchFn, processAppsUrl(base), signal);
}

/** GET assets?containerRef=: the parsed JSON. */
export function getAssets(fetchFn: FetchLike, base: string, branchId: string, signal?: AbortSignal): Promise<unknown> {
  return getJson(fetchFn, assetsUrl(base, branchId), signal);
}

async function getJson(fetchFn: FetchLike, url: string, signal?: AbortSignal): Promise<unknown> {
  const res = await send(fetchFn, url, { headers: { Accept: 'application/json' }, ...(signal ? { signal } : {}) });
  const body = await readText(res, url, signal);
  try {
    return JSON.parse(body);
  } catch {
    throw new BawError('bad-response', 'not JSON', detailsOf(url, res, body));
  }
}

/** GET branches: the parsed JSON. */
export function getBranches(fetchFn: FetchLike, base: string, appId: string, signal?: AbortSignal): Promise<unknown> {
  return getJson(fetchFn, branchesUrl(base, appId), signal);
}

/** GET export?branch= or ?snapshot=: the bytes of the .twx, read as they come (progress), at most `maxBytes`. */
export async function downloadExport(
  fetchFn: FetchLike,
  base: string,
  appId: string,
  of: ExportOf,
  options: { signal?: AbortSignal; onProgress?: (p: DownloadProgress) => void; maxBytes: number; now?: () => number },
): Promise<Download> {
  const now = options.now ?? (() => performance.now());
  const started = now();
  const url = exportUrl(base, appId, of);
  // application/zip or */*: BAW answers 406 to application/octet-stream alone.
  const res = await send(fetchFn, url, { headers: { Accept: 'application/zip, */*;q=0.1' }, ...(options.signal ? { signal: options.signal } : {}) });
  const length = Number(res.headers.get('content-length'));
  const total = Number.isFinite(length) && length > 0 ? length : undefined;
  if (total !== undefined && total > options.maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new BawError('too-large', String(options.maxBytes), detailsOf(url, res));
  }
  const chunks: Uint8Array[] = [];
  let received = 0;
  options.onProgress?.({ received, ...(total !== undefined ? { total } : {}) });
  try {
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.length;
        if (received > options.maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new BawError('too-large', String(options.maxBytes), detailsOf(url, res));
        }
        chunks.push(value);
        options.onProgress?.({ received, ...(total !== undefined ? { total } : {}) });
      }
    } else {
      const all = new Uint8Array(await res.arrayBuffer());
      chunks.push(all);
      received = all.length;
    }
    // A body that ended because of the cancel is not a whole export.
    if (options.signal?.aborted) throw new BawError('aborted', 'aborted', { request: `GET ${pathOf(url)}` });
  } catch (err) {
    throw asBawError(err, url, options.signal);
  }
  const bytes = concat(chunks, received);
  // A sign-in page (HTML) can come with 200 when the session expired behind a proxy.
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new BawError('bad-response', 'not a zip', detailsOf(url, res, new TextDecoder().decode(bytes.subarray(0, 2 * MAX_ERROR_BODY))));
  }
  return { bytes, ms: now() - started };
}

async function send(fetchFn: FetchLike, url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetchFn(url, { method: 'GET', credentials: 'include', cache: 'no-store', ...init });
  } catch (err) {
    throw asBawError(err, url, init.signal ?? undefined);
  }
  if (res.ok) return res;
  const body = await res.text().catch(() => '');
  const kind: BawErrorKind =
    res.status === 401 || res.status === 403
      ? 'session'
      : res.status === 404
        ? 'not-found'
        : res.status === 406
          ? 'not-acceptable'
          : res.status >= 500
            ? 'server'
            : 'http';
  throw new BawError(kind, `HTTP ${res.status}`, detailsOf(url, res, body));
}

async function readText(res: Response, url: string, signal?: AbortSignal): Promise<string> {
  try {
    return await res.text();
  } catch (err) {
    throw asBawError(err, url, signal);
  }
}

function asBawError(err: unknown, url: string, signal: AbortSignal | undefined): BawError {
  if (err instanceof BawError) return err;
  if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) return new BawError('aborted', 'aborted', { request: `GET ${pathOf(url)}` });
  return new BawError('network', err instanceof Error ? err.message : String(err), { request: `GET ${pathOf(url)}` });
}

function detailsOf(url: string, res: Response, body?: string): BawError['details'] {
  return {
    request: `GET ${pathOf(url)}`,
    status: res.status,
    ...(res.statusText ? { statusText: res.statusText } : {}),
    ...(body ? { body: trimBody(body) } : {}),
  };
}

/** The path and query of a URL (the origin is shown elsewhere). */
function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
}

/** A server's body for Details: white space collapsed, at most MAX_ERROR_BODY characters. */
export function trimBody(body: string): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  return flat.length > MAX_ERROR_BODY ? `${flat.slice(0, MAX_ERROR_BODY)}…` : flat;
}

function concat(chunks: Uint8Array[], length: number): Uint8Array {
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
