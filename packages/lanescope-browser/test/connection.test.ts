// The panel's connection flow with a fake platform (tab URL, granted
// origins), a fake fetch (synthetic BAW answers) and a fake worker: which
// requests are sent when, and what the panel is told. In particular: no
// request without permission, no export when the branch's app is not
// found, nothing kept when BAW sends another branch, and no second
// download for the same branch.

import { describe, expect, it } from 'vitest';
import type { FetchLike } from '../src/baw/client';
import { SIGN_IN_MESSAGE } from '../src/baw/messages';
import { HIDDEN_TAB_MESSAGE, type TabUrl } from '../src/designer/designerUrl';
import { AMBIGUOUS_MESSAGE, Connection, NOT_FOUND_MESSAGE, WRONG_BRANCH_MESSAGE, type ConnectionState } from '../src/panel/connection';
import type { Platform } from '../src/platform/platform';
import type { ExportIdentity, LoadSummary } from '../src/protocol';
import { assetsResponse, designerUrl, OTHER_BRANCH_ID, processAppsResponse, SYN_APP_ID, SYN_BRANCH_ID, SYN_FEATURE_BRANCH_ID, UNKNOWN_BRANCH_ID } from './fakeBaw';

const BAW = 'https://baw.example.test';
const ZIP = new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3, 4]);

class FakePlatform implements Platform {
  readonly kind = 'extension' as const;
  url: TabUrl = undefined;
  granted = new Set<string>();
  answer = true;
  requested: string[] = [];
  targetUrl = async () => this.url;
  onTargetChange = () => undefined;
  hasOrigin = async (origin: string) => this.granted.has(origin);
  requestOrigin = async (origin: string) => {
    this.requested.push(origin);
    if (this.answer) this.granted.add(origin);
    return this.answer;
  };
  loadSettings = async () => ({});
  saveSettings = async () => undefined;
  loadStored = async () => undefined;
  saveStored = async () => undefined;
  openPage = async () => undefined;
}

interface Setup {
  platform: FakePlatform;
  connection: Connection;
  requests: string[];
  states: ConnectionState[];
  processed: number;
  /** What the fake server answers; change it between calls. */
  server: { assets: (branchId: string) => Response; processApps: () => Response; export: (url: string, init: RequestInit) => Response | Promise<Response> };
  /** What package.xml of the next export says. */
  identity: ExportIdentity;
  processFails: boolean;
}

function setup(): Setup {
  const platform = new FakePlatform();
  const s: Omit<Setup, 'connection'> & { connection?: Connection } = {
    platform,
    requests: [] as string[],
    states: [] as ConnectionState[],
    processed: 0,
    server: {
      assets: (branchId) => {
        const body = assetsResponse(branchId);
        return body === undefined ? new Response('CWLLG3038E: synthetic: not found', { status: 404 }) : Response.json(body);
      },
      processApps: () => Response.json(processAppsResponse()),
      export: () => new Response(ZIP, { headers: { 'content-length': String(ZIP.length) } }),
    },
    identity: { projectId: SYN_APP_ID, branchId: SYN_BRANCH_ID, branchName: 'Main' },
    processFails: false,
  };
  const fetchFn: FetchLike = async (url, init) => {
    s.requests.push(url.replace(BAW, ''));
    if (init.credentials !== 'include') throw new Error('every request must carry the browser session');
    if (url.includes('/pd/v1/assets?')) return s.server.assets(new URL(url).searchParams.get('containerRef') ?? '');
    return url.endsWith('/processApps') ? s.server.processApps() : s.server.export(url, init);
  };
  s.connection = new Connection({
    platform,
    fetch: fetchFn,
    process: async (bytes): Promise<LoadSummary> => {
      s.processed++;
      // As the worker client does: the bytes are transferred away.
      const files = bytes.length;
      structuredClone(bytes.buffer, { transfer: [bytes.buffer as ArrayBuffer] });
      if (s.processFails) throw new Error('not a TWX');
      return { files, toolkits: 0, chars: 10, identity: s.identity, ms: 5, rawMs: 3, model: { processes: 1, services: 0, dataTypes: 0, toolkits: 0, ms: 2 } };
    },
    maxBytes: 1000,
    now: () => new Date(2026, 0, 1, 9, 41),
    clock: (() => {
      let t = 0;
      return () => (t += 100);
    })(),
  });
  s.connection.onChange((state) => s.states.push(state));
  return s as Setup;
}

const assetsPath = (branch: string) => `/rest/bpm/wle/pd/v1/assets?containerRef=${encodeURIComponent(branch)}`;
const exportPath = (branch: string) => `/bpm/repo/projects/${SYN_APP_ID}/export?branch=${encodeURIComponent(branch)}`;

const onDesigner = (s: Setup, branch = SYN_BRANCH_ID, base = BAW) => {
  s.platform.url = designerUrl(base, branch);
};

describe('Connection', () => {
  it('says what to do on a page that is not Process Designer, and sends nothing', async () => {
    const s = setup();
    s.platform.url = 'https://example.test/news';
    await s.connection.refreshTab();
    expect(s.connection.current).toMatchObject({ tab: { kind: 'other', message: 'Open a process app in Process Designer to use Lanescope.' }, activity: { kind: 'idle' } });
    expect(s.requests).toEqual([]);
  });

  it('asks for the origin first; after Allow it finds the app and downloads the branch', async () => {
    const s = setup();
    onDesigner(s);
    await s.connection.refreshTab();
    expect(s.connection.current.activity).toEqual({ kind: 'needs-permission', origin: BAW });
    expect(s.requests).toEqual([]);

    await s.connection.allow();
    expect(s.platform.requested).toEqual([BAW]);
    expect(s.requests).toEqual([assetsPath(SYN_BRANCH_ID), exportPath(SYN_BRANCH_ID)]);
    const { source, activity } = s.connection.current;
    expect(activity).toEqual({ kind: 'idle' });
    expect(source).toMatchObject({ kind: 'baw', app: { id: SYN_APP_ID, name: 'Synthetic App', shortName: 'SYN' }, branchName: 'Main', bytes: ZIP.length, downloadMs: 100, resolvedBy: 'assets' });
    expect(s.connection.current.quickList).toBeUndefined();
    // Resolving, then progress, then reading, then done.
    const kinds = s.states.map((st) => st.activity.kind);
    expect(kinds.slice(kinds.indexOf('resolving'))).toEqual(['resolving', 'downloading', 'downloading', 'downloading', 'reading', 'idle']);
    expect(s.states.find((st) => st.activity.kind === 'downloading' && st.activity.received === ZIP.length)?.activity).toMatchObject({ total: ZIP.length });
  });

  it('stays on the permission prompt when the user says no', async () => {
    const s = setup();
    onDesigner(s);
    s.platform.answer = false;
    await s.connection.refreshTab();
    await s.connection.allow();
    expect(s.connection.current.activity).toEqual({ kind: 'needs-permission', origin: BAW, denied: true });
    expect(s.requests).toEqual([]);
  });

  it('says https only for an http BAW it may not ask for', async () => {
    const s = setup();
    onDesigner(s, SYN_BRANCH_ID, 'http://baw.example.test:9080');
    await s.connection.refreshTab();
    expect(s.connection.current.activity).toEqual({ kind: 'https-only', origin: 'http://baw.example.test:9080' });
  });

  it('downloads at once when the origin is granted, and not again for the same branch', async () => {
    const s = setup();
    s.platform.granted.add(BAW);
    onDesigner(s);
    await s.connection.refreshTab();
    expect(s.requests).toHaveLength(2);
    // Another tab of the same branch (other parameters), a focus change: nothing new.
    s.platform.url = `${designerUrl(BAW, SYN_BRANCH_ID)}&x=1`;
    await s.connection.refreshTab();
    await s.connection.refreshTab();
    expect(s.requests).toHaveLength(2);
    // Another page: the data stays, the panel says what to do.
    s.platform.url = 'https://example.test/';
    await s.connection.refreshTab();
    expect(s.connection.current).toMatchObject({ tab: { kind: 'other' }, source: { kind: 'baw' } });
    // Back to the branch: still nothing new.
    onDesigner(s);
    await s.connection.refreshTab();
    expect(s.requests).toHaveLength(2);
    // Refresh downloads the branch tip again.
    await s.connection.refresh();
    expect(s.requests).toHaveLength(4);
    // Another branch of the app is downloaded.
    s.identity = { projectId: SYN_APP_ID, branchId: SYN_FEATURE_BRANCH_ID };
    onDesigner(s, SYN_FEATURE_BRANCH_ID);
    await s.connection.refreshTab();
    expect(s.requests.slice(4)).toEqual([assetsPath(SYN_FEATURE_BRANCH_ID), exportPath(SYN_FEATURE_BRANCH_ID)]);
    expect(s.connection.current.source).toMatchObject({ branchName: 'Feature', resolvedBy: 'assets' });
  });

  it('downloads nothing for a branch no app holds, or two apps name', async () => {
    const s = setup();
    s.platform.granted.add(BAW);
    onDesigner(s, UNKNOWN_BRANCH_ID);
    await s.connection.refreshTab();
    expect(s.connection.current.activity).toEqual({ kind: 'error', message: NOT_FOUND_MESSAGE });
    // assets knows no such branch (404): processApps is asked, and holds none either.
    expect(s.requests).toEqual([assetsPath(UNKNOWN_BRANCH_ID), '/rest/bpm/wle/v1/processApps']);

    s.server.assets = () => new Response('', { status: 404 });
    s.server.processApps = () => Response.json({ data: { processAppsList: [{ ID: '2066.a', defaultBranchID: OTHER_BRANCH_ID }, { ID: '2066.b', defaultBranchID: OTHER_BRANCH_ID }] } });
    onDesigner(s, OTHER_BRANCH_ID);
    await s.connection.refreshTab();
    expect(s.connection.current.activity).toEqual({ kind: 'error', message: AMBIGUOUS_MESSAGE });
    expect(s.requests.filter((r) => r.includes('/export'))).toEqual([]);
  });

  it('shows the objects assets lists while the export downloads', async () => {
    const s = setup();
    s.platform.granted.add(BAW);
    onDesigner(s);
    await s.connection.refreshTab();
    const downloading = s.states.find((st) => st.activity.kind === 'downloading')!;
    expect(downloading.quickList).toEqual({
      app: 'Synthetic App',
      count: 4,
      groups: [
        { label: 'Processes', names: ['Synthetic Order'] },
        { label: 'Service Flows', names: ['Apply Discount', 'Notify Customer', 'Price Order'] },
      ],
    });
    expect(s.states.find((st) => st.activity.kind === 'reading')?.quickList).toBeDefined();
    expect(s.connection.current.quickList).toBeUndefined();
  });

  it.each([
    ['an error', () => new Response('boom', { status: 500 })],
    ['not JSON', () => new Response('<html>sign in</html>', { status: 200 })],
    ['another shape', () => Response.json({ data: { items: [] } })],
    ['another branch', () => Response.json(assetsResponse(SYN_FEATURE_BRANCH_ID))],
  ])('finds the app with processApps when assets answers with %s', async (_what, answer) => {
    const s = setup();
    s.platform.granted.add(BAW);
    s.server.assets = answer;
    onDesigner(s);
    await s.connection.refreshTab();
    expect(s.requests).toEqual([assetsPath(SYN_BRANCH_ID), '/rest/bpm/wle/v1/processApps', exportPath(SYN_BRANCH_ID)]);
    expect(s.connection.current.source).toMatchObject({ kind: 'baw', app: { id: SYN_APP_ID }, branchName: 'Main', isDefault: true, resolvedBy: 'processApps' });
    expect(s.states.some((st) => st.quickList !== undefined)).toBe(false);
  });

  it('stops on Cancel while assets is asked, without asking processApps', async () => {
    const s = setup();
    s.platform.granted.add(BAW);
    s.server.assets = () => {
      s.connection.cancel();
      throw new DOMException('aborted', 'AbortError');
    };
    onDesigner(s);
    await s.connection.refreshTab();
    expect(s.requests).toEqual([assetsPath(SYN_BRANCH_ID)]);
    expect(s.connection.current.activity).toEqual({ kind: 'error', message: 'Download canceled. Press Refresh to download again.' });
  });

  it('drops an export whose package.xml names another app or branch', async () => {
    const s = setup();
    s.platform.granted.add(BAW);
    onDesigner(s);
    s.identity = { projectId: SYN_APP_ID, branchId: OTHER_BRANCH_ID };
    await s.connection.refreshTab();
    expect(s.connection.current.activity).toEqual({ kind: 'error', message: WRONG_BRANCH_MESSAGE });
    expect(s.connection.current.source).toBeUndefined();
    s.identity = { projectId: '2066.other', branchId: SYN_BRANCH_ID };
    await s.connection.refresh();
    expect(s.connection.current.activity).toEqual({ kind: 'error', message: WRONG_BRANCH_MESSAGE });
  });

  it('asks to sign in on 401 / 403 and keeps what was loaded', async () => {
    const s = setup();
    s.platform.granted.add(BAW);
    onDesigner(s);
    await s.connection.refreshTab();
    const loaded = s.connection.current.source;
    s.server.assets = () => new Response('', { status: 401 });
    s.server.processApps = () => new Response('', { status: 401 });
    await s.connection.refresh();
    expect(s.connection.current.activity).toMatchObject({ kind: 'error', message: SIGN_IN_MESSAGE });
    expect(s.connection.current.source).toBe(loaded);
    s.server.processApps = () => Response.json(processAppsResponse());
    s.server.export = () => new Response('Forbidden', { status: 403 });
    await s.connection.refresh();
    expect(s.connection.current.activity).toMatchObject({ kind: 'error', message: SIGN_IN_MESSAGE, details: [expect.stringContaining('HTTP 403'), 'Response: Forbidden'] });
    // The same tab after an error: no new download on a focus change, only on Refresh.
    const before = s.requests.length;
    await s.connection.refreshTab();
    expect(s.requests).toHaveLength(before);
  });

  it('cancels a download; what was loaded before stays', async () => {
    const s = setup();
    s.platform.granted.add(BAW);
    onDesigner(s);
    await s.connection.refreshTab();
    const loaded = s.connection.current.source;
    s.server.export = (_url, init) =>
      new Response(
        new ReadableStream({
          pull(controller) {
            if (init.signal?.aborted) controller.error(new DOMException('aborted', 'AbortError'));
            else {
              controller.enqueue(new Uint8Array([0x50, 0x4b]));
              s.connection.cancel();
            }
          },
        }),
      );
    await s.connection.refresh();
    expect(s.connection.current.activity).toEqual({ kind: 'error', message: 'Download canceled. Press Refresh to download again.' });
    expect(s.connection.current.source).toBe(loaded);
  });

  it('opens a .twx file; it stays until the user loads from Process Designer', async () => {
    const s = setup();
    s.platform.granted.add(BAW);
    await s.connection.openFile('synthetic.twx', ZIP.slice());
    expect(s.connection.current.source).toMatchObject({ kind: 'file', name: 'synthetic.twx', bytes: ZIP.length });
    onDesigner(s);
    await s.connection.refreshTab();
    expect(s.requests).toEqual([]);
    expect(s.connection.current.source?.kind).toBe('file');
    await s.connection.refresh();
    expect(s.connection.current.source?.kind).toBe('baw');
  });

  it('says when a file or an export cannot be read, and holds nothing then', async () => {
    const s = setup();
    s.processFails = true;
    await s.connection.openFile('broken.twx', ZIP.slice());
    expect(s.connection.current.activity).toEqual({ kind: 'error', message: 'broken.twx could not be read as a .twx export.', details: ['not a TWX'] });
    expect(s.connection.current.source).toBeUndefined();
    s.platform.granted.add(BAW);
    onDesigner(s);
    await s.connection.refreshTab();
    expect(s.connection.current.activity).toEqual({ kind: 'error', message: 'The export could not be read.', details: ['not a TWX'] });
    expect(await s.connection.openFile('big.twx', new Uint8Array(2000)).then(() => s.connection.current.activity)).toMatchObject({ kind: 'error', message: expect.stringMatching(/larger than Lanescope reads/) });
  });

  it('asks for a click on the toolbar button when the browser hides the tab\'s URL', async () => {
    const s = setup();
    s.platform.url = { hidden: true };
    await s.connection.refreshTab();
    expect(s.connection.current).toMatchObject({ tab: { kind: 'other', message: HIDDEN_TAB_MESSAGE }, activity: { kind: 'idle' } });
    expect(s.requests).toEqual([]);
    // The click shows the panel the URL (activeTab): Designer on a BAW not allowed yet.
    onDesigner(s);
    await s.connection.refreshTab();
    expect(s.connection.current.activity).toEqual({ kind: 'needs-permission', origin: BAW });
    expect(s.requests).toEqual([]);
  });

  it('clears a permission prompt or an error when the tab leaves Designer', async () => {
    const s = setup();
    onDesigner(s);
    await s.connection.refreshTab();
    expect(s.connection.current.activity.kind).toBe('needs-permission');
    s.platform.url = 'chrome://newtab/';
    await s.connection.refreshTab();
    expect(s.connection.current.activity).toEqual({ kind: 'idle' });
  });
});
