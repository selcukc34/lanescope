// Services BAW generates and names after their own id (the client-side human
// service of an inline user task, the service of a UCA) are named after their
// owner, the same in every view: Contents, Calls, Search, the breadcrumb and
// Details. Synthetic export with `generated` (twx-kit/testing); the local
// exports count the services still shown by their id (skipped without them).

import { isGeneratedServiceName } from 'twx-kit';
import { describe, expect, it } from 'vitest';
import { buildCallGraph } from '../../src/model/callGraph';
import type { ProcessPackage } from '../../src/model/model';
import { search } from '../../src/search/search';
import { buildSearchIndex } from '../../src/search/searchIndex';
import { generatedServiceName } from '../../src/twx/generatedNames';
import { readTwxPackage } from '../../src/twx/twxImport';
import { CallsTree, ContentsTree, type TreeItemData } from '../../src/views/treeData';
import { buildRenderMessage, levelSummary } from '../../src/views/viewModel';
import { DEFAULT_VIEW_OPTIONS } from '../../src/views/protocol';
import { hasLocalTwx, localTwx, LOCAL_TWX, type LocalTwx } from '../localFixtures';
import {
  ORPHAN_TASK_SERVICE_ID,
  RETURN_TASK_SERVICE_ID,
  RETURN_UCA_SERVICE_ID,
  RETURN_UCA_SERVICE_NAME,
  RETURNS_BPD_ID,
  syntheticTwxPackage,
} from '../syntheticPackage';

const TASK_NAME = 'Approve Return, … (inline user task)';
const UCA_NAME = 'Return Arrived (UCA service)';
const ORPHAN_NAME = 'Unnamed client-side human service';

describe('generatedServiceName', () => {
  it('names a service after its owner and what the owner makes of it', () => {
    expect(generatedServiceName('Client-side human service', [{ name: 'Approve Order', kind: 'inlineUserTask' }])).toBe('Approve Order (inline user task)');
    expect(generatedServiceName('Undercover agent service', [{ name: 'Order Arrived', kind: 'uca' }])).toBe('Order Arrived (UCA service)');
    expect(generatedServiceName('Service flow', [{ name: 'Run It', kind: 'activity' }])).toBe('Run It (generated service)');
  });

  it('takes the first owner and adds "…" when other owners have other names', () => {
    const owners = [
      { name: 'Approve Order ', kind: 'inlineUserTask' as const },
      { name: 'Second Look', kind: 'inlineUserTask' as const },
    ];
    expect(generatedServiceName('Client-side human service', owners)).toBe('Approve Order, … (inline user task)');
    // Owners of the same name: no "…".
    expect(generatedServiceName('Client-side human service', [owners[0], owners[0]])).toBe('Approve Order (inline user task)');
    // An owner without a name does not count.
    expect(generatedServiceName('Client-side human service', [{ name: ' ', kind: 'inlineUserTask' }, owners[1]])).toBe('Second Look (inline user task)');
  });

  it('names a service without an owner after its kind', () => {
    expect(generatedServiceName('Client-side human service', [])).toBe('Unnamed client-side human service');
    expect(generatedServiceName('Undercover agent service', [])).toBe('Unnamed undercover agent service');
    expect(generatedServiceName('Service (processType 42)', [])).toBe('Unnamed service');
    expect(generatedServiceName('Service', [])).toBe('Unnamed service');
  });
});

describe('generated services of the synthetic export', () => {
  const open = () => syntheticTwxPackage({ generated: true });

  it('lists them under their owner\'s name, marked generated', async () => {
    const pkg = await open();
    const entries = pkg.calleeDiagrams!.list();
    const byId = new Map(entries.map((e) => [e.id, e]));
    expect(byId.get(RETURN_TASK_SERVICE_ID)).toEqual({ id: RETURN_TASK_SERVICE_ID, name: TASK_NAME, kind: 'Client-side human service, generated' });
    expect(byId.get(ORPHAN_TASK_SERVICE_ID)).toEqual({ id: ORPHAN_TASK_SERVICE_ID, name: ORPHAN_NAME, kind: 'Client-side human service, generated' });
    expect(byId.get(RETURN_UCA_SERVICE_ID)).toEqual({ id: RETURN_UCA_SERVICE_ID, name: UCA_NAME, kind: 'Undercover agent service, generated' });
    // A service a person named is not touched.
    expect(entries.find((e) => e.name === 'Price Order')?.kind).toBe('Service flow');
    expect(pkg.calleeDiagrams!.name(RETURN_TASK_SERVICE_ID)).toBe(TASK_NAME);
    // Nothing is listed by its id any more.
    expect(entries.filter((e) => isGeneratedServiceName(e.id, e.name))).toEqual([]);
    // The names BAW wrote are still the ones in the file.
    expect(RETURN_UCA_SERVICE_NAME).not.toBe(UCA_NAME);
  });

  it('names the call, the opened diagram (breadcrumb, Details title) and keeps the id in Details', async () => {
    const pkg = await open();
    const returns = pkg.processes.find((p) => p.originalId === RETURNS_BPD_ID)!;
    const approve = returns.nodes.find((n) => n.name === 'Approve Return')!;
    expect(approve.calledElement).toMatchObject({ id: RETURN_TASK_SERVICE_ID, name: TASK_NAME, kind: 'Client-side human service, generated' });

    const msg = await buildRenderMessage(pkg, DEFAULT_VIEW_OPTIONS, false, 0, returns.id);
    const details = Object.values(msg.elements).find((e) => e.kind === 'node' && e.name === 'Approve Return') as { calls?: string; openCallee?: string };
    expect(details.calls).toBe(`${TASK_NAME} (Client-side human service, generated)`);
    expect(details.openCallee).toBe(RETURN_TASK_SERVICE_ID);

    const diagram = (await pkg.calleeDiagrams!.read(RETURN_TASK_SERVICE_ID))!;
    expect(diagram.process.name).toBe(TASK_NAME);
    expect(levelSummary(diagram.process)).toMatchObject({ id: RETURN_TASK_SERVICE_ID, name: TASK_NAME, kind: 'Client-side human service' });
    const path = [levelSummary(returns), levelSummary(diagram.process)];
    const level = await buildRenderMessage(pkg, DEFAULT_VIEW_OPTIONS, false, 0, returns.id, undefined, { process: diagram.process, path });
    // The breadcrumb and the Details title (with the id in its Id row).
    expect(level.path.map((l) => l.name)).toEqual(['Handle Returns', TASK_NAME]);
    expect(level.process).toMatchObject({ name: TASK_NAME, originalId: RETURN_TASK_SERVICE_ID });
  });

  it('shows the same names in Contents (id in the tooltip), Calls and Search', async () => {
    const pkg = await open();
    const contents = new ContentsTree({ fileName: 'synthetic.twx', pkg });
    const groups = await contents.children(contents.roots()[0]);
    const services = await contents.children(groups.find((g) => g.label === 'Services')!);
    const item = (label: string) => services.find((s) => s.label === label)!;
    expect(item(TASK_NAME)).toMatchObject({ description: 'Client-side human service, generated', tooltip: `Client-side human service, generated: ${TASK_NAME}, id ${RETURN_TASK_SERVICE_ID}` });
    expect(item(UCA_NAME).tooltip).toBe(`Undercover agent service, generated: ${UCA_NAME}, id ${RETURN_UCA_SERVICE_ID} (Undercover agent service: no diagram)`);
    expect(item(ORPHAN_NAME)).toBeDefined();
    expect(item('Price Order').tooltip).toBe('Service flow: Price Order');
    expect(services.some((s) => s.label.startsWith('1.') || isGeneratedServiceName('1.x', s.label))).toBe(false);

    const graph = await buildCallGraph(pkg, undefined, {});
    const calls = new CallsTree({ graph, mode: 'calls', source: pkg.calleeDiagrams! });
    const returns = calls.roots().find((r) => r.label === 'Handle Returns')!;
    expect((await calls.children(returns)).map((c) => [c.label, c.description])).toEqual([
      [TASK_NAME, 'via Approve Return'],
      [TASK_NAME, 'via Second Look'],
    ]);
    const calledBy = new CallsTree({ graph, mode: 'calledBy', source: pkg.calleeDiagrams! });
    const labels = await allLabels(calledBy);
    expect(labels).toContain(TASK_NAME);
    expect(labels.some((l) => l.startsWith('1.00000000'))).toBe(false);

    const index = await buildSearchIndex(pkg, { showScripts: true });
    const hits = search(index, 'Approve Return');
    expect(hits.objects.map((o) => o.object.name)).toEqual(expect.arrayContaining(['Handle Returns', TASK_NAME]));
    const service = index.objects.find((o) => o.id === RETURN_TASK_SERVICE_ID)!;
    expect(service.name).toBe(TASK_NAME);
    expect(service.calledBy?.map((c) => [c.ownerName, c.name])).toEqual([
      ['Handle Returns', 'Approve Return'],
      ['Handle Returns', 'Second Look'],
    ]);
    expect(search(index, 'Return Arrived').objects.map((o) => o.object.name)).toContain(UCA_NAME);
  });

  it('leaves the default synthetic export as it was', async () => {
    const pkg = await syntheticTwxPackage();
    expect(pkg.calleeDiagrams!.list().map((e) => [e.name, e.kind])).toEqual([
      ['Apply Discount', 'Service flow'],
      ['Price Order', 'Service flow'],
    ]);
  });
});

async function allLabels(tree: CallsTree): Promise<string[]> {
  const out: string[] = [];
  const walk = async (items: TreeItemData[], depth: number) => {
    for (const item of items) {
      out.push(item.label);
      if (item.expandable && depth < 3) await walk(await tree.children(item), depth + 1);
    }
  };
  await walk(tree.roots(), 0);
  return out;
}

// ---------------------------------------------------------------------------
// Real BAW exports (../localFixtures; skipped when they are not there)

const LOCAL = Object.keys(LOCAL_TWX) as LocalTwx[];

/** Services listed by a name BAW generated from their id. */
function shownById(pkg: ProcessPackage): number {
  return pkg.calleeDiagrams!.list().filter((e) => isGeneratedServiceName(e.id, e.name)).length;
}

describe.skipIf(!hasLocalTwx(...LOCAL))('generated services of local TWX exports', () => {
  it('none is listed by its id; each is named after its owner', async () => {
    let generated = 0;
    for (const name of LOCAL) {
      const pkg = await readTwxPackage(localTwx(name));
      expect({ name, shownById: shownById(pkg) }).toEqual({ name, shownById: 0 });
      const entries = pkg.calleeDiagrams!.list().filter((e) => e.kind.endsWith(', generated'));
      for (const e of entries) expect(e.name).toMatch(/ \((inline user task|UCA service|generated service)\)$|^Unnamed /);
      generated += entries.length;
    }
    expect(generated).toBeGreaterThan(0);
  }, 120_000);
});
