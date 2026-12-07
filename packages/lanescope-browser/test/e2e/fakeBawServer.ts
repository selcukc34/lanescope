// A fake BAW for the end-to-end test, over HTTPS with a certificate made for
// the run (openssl, in a temporary folder): a Process Designer page, the
// assets of a branch, the processApps list, the app's tracks (branches), the
// export of a branch (twx-kit's synthetic export, or the head of twx-diff's
// synthetic pair) and of a snapshot (the pair's base; for one snapshot id
// another snapshot, as BAW sends another app's snapshot without an error),
// all only with the session cookie (else
// 401), as BAW sets it: HttpOnly, Secure, SameSite=Strict. Every request is
// recorded. `options` change the answers between tests: assets failing (the
// panel then asks processApps) and a slow export (the quick list stays in view).

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import * as path from 'node:path';
import { assetsResponse, branchesResponse, processAppsResponse, SYN_APP_ID, SYN_BRANCH_ID } from '../fakeBaw';

export const SESSION_COOKIE = { name: 'LtpaToken2', value: 'synthetic-session' };

export interface Recorded {
  path: string;
  cookie: boolean;
  accept: string;
  origin?: string;
  authorization: boolean;
}

export interface FakeBawOptions {
  /** assets answers 500 (as a BAW without it might). */
  assetsFails: boolean;
  /** Milliseconds between the five pieces of the export. */
  exportDelayMs: number;
}

export interface FakeBaw {
  origin: string;
  requests: Recorded[];
  options: FakeBawOptions;
  close(): Promise<void>;
}

/** Makes a self-signed certificate for 127.0.0.1 in `dir`. */
export function makeCertificate(dir: string): { key: string; cert: string } {
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], {
    stdio: 'ignore',
  });
  return { key: readFileSync(key, 'utf8'), cert: readFileSync(cert, 'utf8') };
}

/**
 * `exportBytes`: the tip of the synthetic branch; `snapshots`: the export of
 * each snapshot id (a snapshot id it does not know answers 404, as BAW does).
 */
export async function startFakeBaw(tls: { key: string; cert: string }, exportBytes: Uint8Array, snapshots: Record<string, Uint8Array> = {}): Promise<FakeBaw> {
  const requests: Recorded[] = [];
  const options: FakeBawOptions = { assetsFails: false, exportDelayMs: 20 };
  const server: Server = createServer(tls, (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'https://127.0.0.1');
    const cookie = (req.headers.cookie ?? '').split(/;\s*/).includes(`${SESSION_COOKIE.name}=${SESSION_COOKIE.value}`);
    requests.push({
      path: url.pathname + url.search,
      cookie,
      accept: String(req.headers.accept ?? ''),
      ...(req.headers.origin ? { origin: String(req.headers.origin) } : {}),
      authorization: req.headers.authorization !== undefined,
    });
    if (url.pathname === '/WebPD/jsp/bootstrap.jsp' || url.pathname === '/other.html') {
      res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Synthetic page</title><p>Synthetic page');
      return;
    }
    if (!cookie) {
      res.writeHead(401, { 'content-type': 'text/plain' }).end('CWTBG0019E: synthetic: authentication required');
      return;
    }
    if (url.pathname === '/rest/bpm/wle/pd/v1/assets') {
      const body = options.assetsFails ? undefined : assetsResponse(url.searchParams.get('containerRef') ?? '');
      if (options.assetsFails) res.writeHead(500, { 'content-type': 'text/plain' }).end('synthetic: assets failed');
      else if (body === undefined) res.writeHead(404, { 'content-type': 'text/plain' }).end('CWLLG3038E: synthetic: not found');
      else res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      return;
    }
    if (url.pathname === '/rest/bpm/wle/v1/processApps') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(processAppsResponse()));
      return;
    }
    const branches = /^\/bpm\/repo\/projects\/([^/]+)\/branches$/.exec(url.pathname);
    if (branches) {
      const body = branchesResponse(decodeURIComponent(branches[1]));
      if (body === undefined) res.writeHead(404, { 'content-type': 'text/plain' }).end('CWLLG3036E: synthetic: not found');
      else res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      return;
    }
    if (url.pathname === `/bpm/repo/projects/${SYN_APP_ID}/export`) {
      const accept = String(req.headers.accept ?? '');
      if (!accept.includes('application/zip') && !accept.includes('*/*')) {
        res.writeHead(406).end();
        return;
      }
      const snapshot = url.searchParams.get('snapshot');
      let body = exportBytes;
      if (snapshot !== null) {
        const found = snapshots[snapshot];
        if (!found) {
          res.writeHead(404, { 'content-type': 'text/plain' }).end(`CWLLG3038E: The Snapshot with the id of ''${snapshot}'' does not exist.`);
          return;
        }
        body = found;
      } else if (url.searchParams.get('branch') !== SYN_BRANCH_ID) {
        // BAW would send the app's default branch for a branch of another app; the extension must never ask for one.
        res.writeHead(500, { 'content-type': 'text/plain' }).end('the test server serves the synthetic branch only');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/zip', 'content-length': String(body.length) });
      // In pieces, so the panel shows progress.
      let at = 0;
      const step = Math.ceil(body.length / 5);
      const next = () => {
        if (at >= body.length) {
          res.end();
          return;
        }
        res.write(body.subarray(at, at + step));
        at += step;
        setTimeout(next, options.exportDelayMs);
      };
      next();
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' }).end('CWLLG3036E: synthetic: not found');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `https://127.0.0.1:${port}`,
    requests,
    options,
    close: () => new Promise((r) => server.close(() => r())),
  };
}
