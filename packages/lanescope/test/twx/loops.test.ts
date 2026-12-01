// Loops of BPD activities: twx-kit reads them into the raw model (TwxLoop),
// the converter (src/twx/convert toLoop) puts them on the activity. The
// synthetic export's "Track Shipment" BPD (extended) has a standard loop, a
// multi-instance loop in both models and one only the classic model holds.
// The case for a real export is skipped when the file is not there.

import { beforeAll, describe, expect, it } from 'vitest';
import type { TwxLoop } from 'twx-kit';
import type { ActivityLoop, FlowNode, Process, ProcessPackage } from '../../src/model/model';
import { toLoop } from '../../src/twx/convert';
import { readTwxPackage } from '../../src/twx/twxImport';
import { hasLocalTwx, localTwx } from '../localFixtures';
import { syntheticTwxPackage, TRACK_BPD_ID } from '../syntheticPackage';

let pkg: ProcessPackage;
let track: Process;

beforeAll(async () => {
  pkg = await syntheticTwxPackage({ extended: true });
  track = pkg.processes.find((p) => (p.originalId ?? p.id) === TRACK_BPD_ID)!;
});

const node = (name: string): FlowNode => {
  const n = track.nodes.find((x) => x.name === name);
  if (!n) throw new Error(`node "${name}" not found`);
  return n;
};

describe('TWX conversion: loops', () => {
  it('reads a standard loop: maximum and condition', () => {
    expect(node('Count Parcels').loop).toEqual({ kind: 'standard', maximum: '5', condition: 'tw.local.count < 3' });
  });

  it('reads a parallel multi-instance loop with a Complex flow condition', () => {
    expect(node('Rate Parcels').loop).toEqual({
      kind: 'multiInstance',
      sequential: false,
      instances: 'tw.local.parcels.listLength',
      flowCondition: 'Complex',
      completionCondition: 'tw.local.status == "rated"',
      cancelRemaining: true,
    });
  });

  it('reads a sequential multi-instance loop that only the classic model holds', () => {
    expect(node('Notify').loop).toEqual({ kind: 'multiInstance', sequential: true, instances: '4', flowCondition: 'All', cancelRemaining: false });
  });

  it('leaves the field out on activities that run once, and on events and gateways', () => {
    for (const n of track.nodes.filter((x) => !['Count Parcels', 'Rate Parcels', 'Notify'].includes(x.name))) {
      expect(Object.hasOwn(n, 'loop'), n.name).toBe(false);
    }
    for (const p of pkg.processes.filter((x) => x !== track)) {
      for (const n of p.nodes) expect(Object.hasOwn(n, 'loop'), n.name).toBe(false);
    }
  });

  it('gives service steps no loop', async () => {
    for (const entry of pkg.calleeDiagrams!.list()) {
      const diagram = await pkg.calleeDiagrams!.read(entry.id);
      for (const n of diagram?.process.nodes ?? []) expect(Object.hasOwn(n, 'loop'), n.name).toBe(false);
    }
  });
});

describe('toLoop', () => {
  it('keeps only the type of loop settings of an unknown form', () => {
    const other: TwxLoop = { kind: 'unknown', raw: { name: 'loopSettings', attrs: { type: 'ext:tOtherLoopSettings' }, text: '', children: [] } };
    expect(toLoop(other)).toEqual({ kind: 'unknown', type: 'ext:tOtherLoopSettings' });
    const bpmn: TwxLoop = { kind: 'unknown', raw: { name: 'standardLoopCharacteristics', attrs: {}, text: '', children: [] } };
    expect(toLoop(bpmn)).toEqual({ kind: 'unknown', type: 'standardLoopCharacteristics' });
  });

  it('leaves blank expressions out and normalises line ends of conditions', () => {
    expect(toLoop({ kind: 'standard', maximum: '  ', condition: { kind: 'loopCondition', text: ' \n ' } })).toEqual({ kind: 'standard' });
    expect(toLoop({ kind: 'standard', condition: { kind: 'loopCondition', text: 'a &&\r\nb' } })).toEqual({ kind: 'standard', condition: 'a &&\nb' });
    expect(toLoop(undefined)).toBeUndefined();
  });
});

describe.skipIf(!hasLocalTwx('twMockSample2'))('TWX conversion: loops of a local export', () => {
  it('reads its three looping activities: one standard loop, one sequential and one parallel multi-instance loop', async () => {
    const real = await readTwxPackage(localTwx('twMockSample2'));
    const loops: ActivityLoop[] = real.processes.flatMap((p) => p.nodes.flatMap((n) => (n.loop ? [n.loop] : [])));
    const types = loops.map((l) => (l.kind === 'multiInstance' ? `multiInstance:${l.sequential ? 'sequential' : 'parallel'}` : l.kind)).sort();
    expect(types).toEqual(['multiInstance:parallel', 'multiInstance:sequential', 'standard']);
  });
});
