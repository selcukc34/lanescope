// The assets answer: the branch's project and its objects by kind; any
// other answer is not used (the panel falls back to processApps).

import { describe, expect, it } from 'vitest';
import { AssetsShapeError, MAX_ASSETS, parseAssets } from '../src/baw/assets';
import { assetsUrl } from '../src/baw/client';
import { assetsResponse, OTHER_APP_ID, OTHER_BRANCH_ID, SYN_APP_ID, SYN_BRANCH_ID, UNKNOWN_BRANCH_ID } from './fakeBaw';

describe('parseAssets', () => {
  it('names the project of the branch and lists its objects by kind, empty kinds left out', () => {
    const a = parseAssets(assetsResponse(SYN_BRANCH_ID), SYN_BRANCH_ID);
    expect(a.app).toEqual({ id: SYN_APP_ID, name: 'Synthetic App', shortName: 'SYN', branches: new Map() });
    expect(a.branchName).toBe('Main');
    expect(a.groups.map((g) => g.label)).toEqual(['Processes', 'Service Flows']);
    expect(a.count).toBe(4);
    expect(parseAssets(assetsResponse(OTHER_BRANCH_ID), OTHER_BRANCH_ID).app.id).toBe(OTHER_APP_ID);
  });

  it.each([
    ['nothing', undefined],
    ['no data', { status: '200' }],
    ['no project id', { data: { branchId: SYN_BRANCH_ID } }],
    ['a project id that is not one', { data: { projectId: '2066.a/../b', branchId: SYN_BRANCH_ID } }],
    ['another branch', { data: { projectId: SYN_APP_ID, branchId: UNKNOWN_BRANCH_ID } }],
  ])('rejects %s', (_what, json) => {
    expect(() => parseAssets(json, SYN_BRANCH_ID)).toThrow(AssetsShapeError);
  });

  it('keeps names short and the list bounded; skips items without a name', () => {
    const items = [...Array.from({ length: MAX_ASSETS + 10 }, (_, i) => ({ name: `Object ${i}` })), { name: '' }, { poId: 'x' }, 'junk'];
    const a = parseAssets({ data: { projectId: SYN_APP_ID, branchId: SYN_BRANCH_ID, BPD: { items }, Long: { displayName: 'L', items: [{ name: 'x'.repeat(300) }] } } }, SYN_BRANCH_ID);
    expect(a.count).toBe(MAX_ASSETS);
    expect(a.groups.find((g) => g.label === 'BPD')!.names).toHaveLength(MAX_ASSETS);
    expect(a.app.name).toBe(SYN_APP_ID);
  });

  it('asks for the branch by its id', () => {
    expect(assetsUrl('https://baw.example.test/ctx', '2063.a b')).toBe('https://baw.example.test/ctx/rest/bpm/wle/pd/v1/assets?containerRef=2063.a%20b');
  });
});
