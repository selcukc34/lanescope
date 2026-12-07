// The BAW REST client over a fake fetch: what it sends (the session only:
// credentials "include", no other credentials), the bytes and progress of
// an export (with and without Content-Length), and every way it can fail:
// 401, 403, 404, 406, 500, another status, a network error, a cancel, too
// large, and an answer of the wrong kind (a sign-in page).

import { describe, expect, it } from 'vitest';
import { BawError, branchesUrl, downloadExport, exportUrl, getBranches, getProcessApps, MAX_ERROR_BODY, processAppsUrl, trimBody, type FetchLike } from '../src/baw/client';
import { branchesResponse, processAppsResponse, SYN_APP_ID, SYN_BRANCH_ID, SYN_SNAPSHOT_ID } from './fakeBaw';

const BASE = 'https://baw.example.test/ctx';
const ZIP = new Uint8Array([0x50, 0x4b, 3, 4, ...Array.from({ length: 96 }, (_, i) => i)]);

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(answer: (url: string, init: RequestInit) => Response | Promise<Response>): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return answer(url, init);
    },
  };
}

/** A body sent in chunks of `size` bytes. */
function chunked(bytes: Uint8Array, size: number, onChunk?: (i: number) => void): ReadableStream<Uint8Array> {
  let at = 0;
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      onChunk?.(i++);
      if (at >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(at, at + size));
      at += size;
    },
  });
}

async function failure(p: Promise<unknown>): Promise<BawError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof BawError) return err;
    throw err;
  }
  throw new Error('did not fail');
}

describe('getBranches', () => {
  it('GETs the tracks of an app with the browser session only', async () => {
    const f = fakeFetch(() => Response.json(branchesResponse(SYN_APP_ID)));
    expect(await getBranches(f.fetch, BASE, SYN_APP_ID)).toEqual(branchesResponse(SYN_APP_ID));
    expect(f.calls[0].url).toBe(`${BASE}/bpm/repo/projects/${SYN_APP_ID}/branches`);
    expect(f.calls[0].init).toMatchObject({ method: 'GET', credentials: 'include' });
    expect(JSON.stringify(f.calls[0].init.headers)).not.toMatch(/authorization|csrf/i);
  });
});

describe('getProcessApps', () => {
  it('GETs processApps with the browser session only and returns the JSON', async () => {
    const f = fakeFetch(() => Response.json(processAppsResponse()));
    expect(await getProcessApps(f.fetch, BASE)).toEqual(processAppsResponse());
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].url).toBe('https://baw.example.test/ctx/rest/bpm/wle/v1/processApps');
    expect(f.calls[0].init).toMatchObject({ method: 'GET', credentials: 'include', cache: 'no-store', headers: { Accept: 'application/json' } });
    // No credentials of its own: no Authorization header, no body.
    expect(JSON.stringify(f.calls[0].init.headers)).not.toMatch(/authorization/i);
    expect(f.calls[0].init.body).toBeUndefined();
  });

  it('calls a sign-in page instead of JSON a bad response', async () => {
    const f = fakeFetch(() => new Response('<html><form action="j_security_check">', { status: 200, headers: { 'content-type': 'text/html' } }));
    const err = await failure(getProcessApps(f.fetch, BASE));
    expect(err.kind).toBe('bad-response');
    expect(err.details.body).toContain('j_security_check');
  });

  it.each([
    [401, 'session'],
    [403, 'session'],
    [404, 'not-found'],
    [406, 'not-acceptable'],
    [500, 'server'],
    [503, 'server'],
    [418, 'http'],
  ])('maps HTTP %i to %s, keeping the start of the body', async (status, kind) => {
    const f = fakeFetch(() => new Response(`CWTBG0000E: synthetic error ${'x'.repeat(2000)}`, { status, statusText: 'Synthetic' }));
    const err = await failure(getProcessApps(f.fetch, BASE));
    expect(err.kind).toBe(kind);
    expect(err.details).toMatchObject({ request: 'GET /ctx/rest/bpm/wle/v1/processApps', status, statusText: 'Synthetic' });
    expect(err.details.body!.length).toBeLessThanOrEqual(MAX_ERROR_BODY + 1);
    expect(err.details.body).toMatch(/^CWTBG0000E: synthetic error x+…$/);
  });

  it('maps a network error and a cancel', async () => {
    const net = await failure(getProcessApps(fakeFetch(() => Promise.reject(new TypeError('Failed to fetch'))).fetch, BASE));
    expect(net.kind).toBe('network');
    expect(net.message).toBe('Failed to fetch');
    const abort = new AbortController();
    abort.abort();
    const canceled = await failure(getProcessApps(fakeFetch(() => Promise.reject(new DOMException('aborted', 'AbortError'))).fetch, BASE, abort.signal));
    expect(canceled.kind).toBe('aborted');
  });
});

describe('downloadExport', () => {
  it('GETs export?branch= for the app with Accept application/zip and returns the bytes, with progress', async () => {
    const f = fakeFetch(() => new Response(chunked(ZIP, 30), { headers: { 'content-type': 'application/zip', 'content-length': String(ZIP.length) } }));
    const progress: Array<[number, number | undefined]> = [];
    let t = 1000;
    const d = await downloadExport(f.fetch, BASE, SYN_APP_ID, { branch: SYN_BRANCH_ID }, { maxBytes: 1000, onProgress: (p) => progress.push([p.received, p.total]), now: () => (t += 250) });
    expect(d.bytes).toEqual(ZIP);
    expect(d.ms).toBe(250);
    expect(f.calls[0].url).toBe('https://baw.example.test/ctx/bpm/repo/projects/2066.syn/export?branch=2063.syn');
    expect(f.calls[0].init).toMatchObject({ method: 'GET', credentials: 'include', headers: { Accept: 'application/zip, */*;q=0.1' } });
    expect(progress).toEqual([[0, 100], [30, 100], [60, 100], [90, 100], [100, 100]]);
  });

  it('reports bytes only when there is no Content-Length', async () => {
    const f = fakeFetch(() => new Response(chunked(ZIP, 64), { headers: { 'content-type': 'application/zip' } }));
    const progress: Array<[number, number | undefined]> = [];
    await downloadExport(f.fetch, BASE, SYN_APP_ID, { branch: SYN_BRANCH_ID }, { maxBytes: 1000, onProgress: (p) => progress.push([p.received, p.total]) });
    expect(progress).toEqual([[0, undefined], [64, undefined], [100, undefined]]);
  });

  it('encodes the ids in the URL', () => {
    expect(exportUrl('https://h', '2066.a b', { branch: '2063.x&y=1' })).toBe('https://h/bpm/repo/projects/2066.a%20b/export?branch=2063.x%26y%3D1');
    expect(processAppsUrl('https://h')).toBe('https://h/rest/bpm/wle/v1/processApps');
    expect(exportUrl('https://h', '2066.a', { snapshot: '2064.s&x' })).toBe('https://h/bpm/repo/projects/2066.a/export?snapshot=2064.s%26x');
    expect(branchesUrl('https://h', '2066.a b')).toBe('https://h/bpm/repo/projects/2066.a%20b/branches');
  });

  it('downloads a snapshot with the session only and Accept: application/zip', async () => {
    const f = fakeFetch(() => new Response(ZIP, { headers: { 'content-length': String(ZIP.length) } }));
    const d = await downloadExport(f.fetch, BASE, SYN_APP_ID, { snapshot: SYN_SNAPSHOT_ID }, { maxBytes: 1000 });
    expect(d.bytes).toEqual(ZIP);
    expect(f.calls[0].url).toBe(`${BASE}/bpm/repo/projects/${SYN_APP_ID}/export?snapshot=${SYN_SNAPSHOT_ID}`);
    expect(f.calls[0].init).toMatchObject({ method: 'GET', credentials: 'include', headers: { Accept: 'application/zip, */*;q=0.1' } });
  });

  it('reports an unknown snapshot (BAW: 404 CWLLG3038E) as not found', async () => {
    const f = fakeFetch(() => new Response("CWLLG3038E: The Snapshot with the id of ''2064.x'' does not exist.", { status: 404 }));
    const err = await failure(downloadExport(f.fetch, BASE, SYN_APP_ID, { snapshot: '2064.x' }, { maxBytes: 1000 }));
    expect(err.kind).toBe('not-found');
    expect(err.details.body).toContain('CWLLG3038E');
  });

  it('stops at the size limit, by Content-Length or while reading', async () => {
    const declared = await failure(
      downloadExport(fakeFetch(() => new Response(chunked(ZIP, 10), { headers: { 'content-length': '5000' } })).fetch, BASE, SYN_APP_ID, { branch: SYN_BRANCH_ID }, { maxBytes: 1000 }),
    );
    expect(declared.kind).toBe('too-large');
    const streamed = await failure(downloadExport(fakeFetch(() => new Response(chunked(ZIP, 10))).fetch, BASE, SYN_APP_ID, { branch: SYN_BRANCH_ID }, { maxBytes: 50 }));
    expect(streamed.kind).toBe('too-large');
    expect(streamed.message).toBe('50');
  });

  it('cancels while reading the body', async () => {
    // As fetch does: the body fails with an AbortError once the signal is aborted.
    const abort = new AbortController();
    let at = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (at === 30) abort.abort();
        if (abort.signal.aborted) controller.error(new DOMException('The operation was aborted.', 'AbortError'));
        else controller.enqueue(ZIP.slice(at, (at += 10)));
      },
    });
    const f = fakeFetch(() => new Response(body));
    const err = await failure(downloadExport(f.fetch, BASE, SYN_APP_ID, { branch: SYN_BRANCH_ID }, { maxBytes: 1000, signal: abort.signal }));
    expect(err.kind).toBe('aborted');
  });

  it('refuses an answer that is not a zip (a sign-in page with 200)', async () => {
    const f = fakeFetch(() => new Response('<!DOCTYPE html><title>Sign in</title>', { headers: { 'content-type': 'text/html' } }));
    const err = await failure(downloadExport(f.fetch, BASE, SYN_APP_ID, { branch: SYN_BRANCH_ID }, { maxBytes: 1000 }));
    expect(err.kind).toBe('bad-response');
    expect(err.details.body).toContain('Sign in');
  });

  it.each([401, 403, 404, 406, 500])('fails with HTTP %i before reading anything', async (status) => {
    const err = await failure(downloadExport(fakeFetch(() => new Response('no', { status })).fetch, BASE, SYN_APP_ID, { branch: SYN_BRANCH_ID }, { maxBytes: 1000 }));
    expect(err.details.status).toBe(status);
    expect(err.details.request).toBe('GET /ctx/bpm/repo/projects/2066.syn/export?branch=2063.syn');
  });
});

describe('trimBody', () => {
  it('collapses white space and cuts long bodies', () => {
    expect(trimBody('  a\n\n b\t c ')).toBe('a b c');
    expect(trimBody('y'.repeat(MAX_ERROR_BODY + 5))).toBe(`${'y'.repeat(MAX_ERROR_BODY)}…`);
  });
});
