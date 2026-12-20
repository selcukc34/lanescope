// Business objects, EPVs and environment variables of packed toolkits
// (twx-kit's synthetic export with `toolkits` and `scripting`), and
// gateway rules on in-memory models.

import type { TwxFlow, TwxNode, TwxService } from 'twx-kit';
import { syntheticTwxBytes } from 'twx-kit/testing';
import { describe, expect, it } from 'vitest';
import { createTw, loadTwx, runScript, TwMockGateway } from '../src/index';

describe('packed toolkits', () => {
  it('builds a toolkit business object and offers its EPVs and environment variables', async () => {
    const app = await loadTwx(await syntheticTwxBytes({ scripting: true, toolkits: true }));
    const tw = app.service('Ship Order').createTw();
    runScript(tw, 'tw.local.notice = new tw.object.Notice();');
    expect(tw.local.notice).toEqual({ text: 'hello' });
    expect(tw.epv.toolkit).toEqual({ SYNKIT: { KitSettings: { retries: 2 } } });
    expect(tw.env.KIT_URL).toBe('https://kit.example.test');
    expect(tw.env.toolkit).toEqual({ SYNKIT: { KIT_URL: 'https://kit.example.test' } });
    expect(tw.env.SHIP_URL).toBe('');
  });

  it('reads none of them with toolkits: false', async () => {
    const app = await loadTwx(await syntheticTwxBytes({ scripting: true, toolkits: true }), { toolkits: false });
    const tw = app.createTw();
    expect(() => runScript(tw, 'new tw.object.Notice();')).toThrow('tw.object.Notice is not defined in this export or its toolkits.');
    expect(tw.env.toolkit).toBeUndefined();
  });
});

describe('gateway rules on in-memory models', () => {
  const gateway: Extract<TwxNode, { kind: 'gateway' }> = { kind: 'gateway', id: 'g', name: 'G?', element: 'exclusiveGateway', gatewayType: 'exclusive' };
  const end = (id: string): TwxNode => ({ kind: 'event', id, name: id.toUpperCase(), element: 'endEvent', position: 'end', definitions: [] });
  const service = (flows: TwxFlow[]): TwxService => ({
    kind: 'service',
    id: '1.x',
    name: 'S',
    serviceType: 'serviceFlow',
    inputs: [],
    outputs: [],
    variables: [],
    epvs: [],
    nodes: [gateway, end('a'), end('b')],
    flows,
    hasModel: true,
  });
  const flow = (id: string, targetId: string, condition?: string, isDefault = false, conditionOrder?: number): TwxFlow => ({
    id,
    name: '',
    sourceId: 'g',
    targetId,
    isDefault,
    ...(condition !== undefined ? { condition: { kind: 'flowCondition', text: condition } } : {}),
    ...(conditionOrder !== undefined ? { conditionOrder } : {}),
  });

  it('takes the single outgoing flow of a merging gateway', () => {
    const gw = new TwMockGateway(service([flow('f', 'a')]), gateway, 'service', []);
    expect(gw.decide(createTw())).toMatchObject({ id: 'f', targetName: 'A', isDefault: false, tested: [] });
  });

  it('treats an empty condition as none', () => {
    const gw = new TwMockGateway(service([flow('f', 'a', '  '), flow('d', 'b', undefined, true)]), gateway, 'service', []);
    expect(() => gw.decide(createTw())).toThrow('the flow to "A" has no condition and is not the default flow');
    expect(() => gw.compile()).not.toThrow();
  });

  it('tests conditions without an order after those with one, in document order', () => {
    const gw = new TwMockGateway(service([flow('f1', 'a', 'true'), flow('f2', 'b', 'true', false, 1)]), gateway, 'service', []);
    expect(gw.decide(createTw()).id).toBe('f2');
  });
});
