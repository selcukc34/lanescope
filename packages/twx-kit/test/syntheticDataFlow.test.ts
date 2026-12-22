// The synthetic export's data-flow objects (syntheticTwxBytes({ dataFlow })):
// "Data Flow Order" with a script writer, gateways and a call whose input
// mappings are an expression, a literal and an unmapped input, and its callee
// "Book Round"; 'changed' changes only the writer's script; without the
// option the export is the same as before.

import { describe, expect, it } from 'vitest';
import { openTwx } from '../src/core';
import { BOOK_ROUND_SERVICE_ID, DATA_FLOW_SERVICE_ID, syntheticTwxBytes } from '../src/testing/syntheticTwx';

describe('syntheticTwxBytes({ dataFlow })', () => {
  it('holds the data-flow service and its callee', async () => {
    const twx = await openTwx(await syntheticTwxBytes({ scripting: true, dataFlow: true }), { path: 'synthetic.twx' });
    const flow = await twx.readObject(DATA_FLOW_SERVICE_ID);
    expect(flow?.kind).toBe('service');
    if (flow?.kind !== 'service') return;
    expect(flow.name).toBe('Data Flow Order');
    const call = flow.nodes.find((n) => n.kind === 'call');
    expect(call?.name).toBe('Book Round');
    if (call?.kind !== 'call') return;
    expect(call.calledElement?.id).toBe(BOOK_ROUND_SERVICE_ID);
    expect(call.mappings.inputs.map((m) => (m.kind === 'mapped' ? m.value : m.kind))).toEqual(['tw.local.finalTotal', '""express""']);
    expect(call.mappings.outputs.map((m) => (m.kind === 'mapped' ? m.value : m.kind))).toEqual(['tw.local.bookingId']);
    const callee = await twx.readObject(BOOK_ROUND_SERVICE_ID);
    expect(callee?.kind === 'service' ? callee.inputs.map((p) => p.name) : []).toEqual(['amount', 'mode', 'note']);
  });

  it("'changed' and 'text' change the writer's script only; without the option the export has neither", async () => {
    const text = async (dataFlow?: boolean | 'changed' | 'text') => {
      const twx = await openTwx(await syntheticTwxBytes({ scripting: true, ...(dataFlow !== undefined ? { dataFlow } : {}) }), { path: 'synthetic.twx' });
      const flow = await twx.readObject(DATA_FLOW_SERVICE_ID);
      return flow?.kind === 'service' ? flow.nodes.flatMap((n) => (n.kind === 'script' && n.script?.kind === 'server' ? [`${n.name}: ${n.script.text}`] : [])) : undefined;
    };
    const plain = await text(true);
    const changed = await text('changed');
    expect(plain?.find((s) => s.startsWith('Compute Total'))).toContain('* 1.2;');
    expect(changed?.find((s) => s.startsWith('Compute Total'))).toContain('* 1.25;');
    expect(changed?.filter((s) => !s.startsWith('Compute Total'))).toEqual(plain?.filter((s) => !s.startsWith('Compute Total')));
    expect((await text('text'))?.find((s) => s.startsWith('Compute Total'))).toContain('String(tw.local.amount * 1.2);');
    expect(await text()).toBeUndefined();
    expect(await syntheticTwxBytes({ scripting: true, dataFlow: false })).toEqual(await syntheticTwxBytes({ scripting: true }));
  });
});
