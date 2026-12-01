// Loops in Bob output and in the BPMN the viewer draws: the reader takes
// bpmn:standardLoopCharacteristics and bpmn:multiInstanceLoopCharacteristics
// into FlowNode.loop; toDiagramXml writes the empty loop element, so bpmn-js
// draws the standard marker, and never the loop's expressions. The Bob
// fixtures have no loops; the BPMN here is written in memory.

import { BpmnModdle, type ModdleElement } from 'bpmn-moddle';
import { describe, expect, it } from 'vitest';
import { readBpmn } from '../../src/bpmn/bpmnReader';
import { toDiagramXml } from '../../src/bpmn/toDiagramXml';
import type { FlowNode, Process } from '../../src/model/model';
import { subProcessDiagram, subProcessLevelId } from '../../src/model/subProcess';
import { readBpmnPackage } from '../../src/input/bpmnInput';
import { readProcessPackage } from '../../src/bpmn/bpmnReader';
import { BOB_ZIP } from '../paths';

const NS = `xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"`;

const LOOPING = `<bpmn:definitions ${NS} id="d">
  <bpmn:process id="p">
    <bpmn:task id="plain" name="Plain"/>
    <bpmn:task id="std" name="Retry">
      <bpmn:standardLoopCharacteristics loopMaximum="3">
        <bpmn:loopCondition xsi:type="bpmn:tFormalExpression">tw.local.tries &lt; 3</bpmn:loopCondition>
      </bpmn:standardLoopCharacteristics>
    </bpmn:task>
    <bpmn:callActivity id="seq" name="Each In Turn">
      <bpmn:multiInstanceLoopCharacteristics isSequential="true">
        <bpmn:loopCardinality xsi:type="bpmn:tFormalExpression">tw.local.items.listLength</bpmn:loopCardinality>
        <bpmn:completionCondition xsi:type="bpmn:tFormalExpression">tw.local.done</bpmn:completionCondition>
      </bpmn:multiInstanceLoopCharacteristics>
    </bpmn:callActivity>
    <bpmn:subProcess id="par" name="All At Once">
      <bpmn:multiInstanceLoopCharacteristics/>
    </bpmn:subProcess>
  </bpmn:process>
</bpmn:definitions>`;

describe('Bob reader: loops', () => {
  it('reads standard and multi-instance loop characteristics into the loop field', async () => {
    const read = await readBpmn(LOOPING);
    expect(read.warnings).toEqual([]);
    const [p] = read.processes;
    const loop = (id: string) => p.nodes.find((n) => n.id === id)!.loop;
    expect(loop('std')).toEqual({ kind: 'standard', maximum: '3', condition: 'tw.local.tries < 3' });
    expect(loop('seq')).toEqual({ kind: 'multiInstance', sequential: true, instances: 'tw.local.items.listLength', completionCondition: 'tw.local.done' });
    expect(loop('par')).toEqual({ kind: 'multiInstance', sequential: false });
    expect(Object.hasOwn(p.nodes.find((n) => n.id === 'plain')!, 'loop')).toBe(false);
  });

  it('gives the committed Bob fixture no loop at all', async () => {
    const pkg = await readProcessPackage(await readBpmnPackage(BOB_ZIP));
    for (const n of pkg.processes.flatMap((p) => p.nodes)) expect(Object.hasOwn(n, 'loop'), n.name).toBe(false);
  });
});

const task = (id: string, kind: FlowNode['kind'], extra: Partial<FlowNode> = {}): FlowNode => ({
  id,
  name: id,
  kind,
  originalType: kind,
  inputs: [],
  outputs: [],
  ...extra,
});

const SECRET_CONDITION = 'tw.local.secretCondition == 42';
const SECRET_COUNT = 'tw.local.secretCount';

function looping(): Process {
  return {
    id: 'P',
    name: 'P',
    documentation: '',
    lanes: [],
    flows: [],
    nodes: [
      task('plain', 'task'),
      task('standard', 'scriptTask', { loop: { kind: 'standard', maximum: SECRET_COUNT, condition: SECRET_CONDITION } }),
      task('sequential', 'callActivity', {
        loop: { kind: 'multiInstance', sequential: true, instances: SECRET_COUNT, flowCondition: 'Complex', completionCondition: SECRET_CONDITION, cancelRemaining: true },
      }),
      task('parallel', 'userTask', { loop: { kind: 'multiInstance', sequential: false, instances: '4', flowCondition: 'All', cancelRemaining: false } }),
      task('other', 'task', { loop: { kind: 'unknown', type: 'ext:tOtherLoopSettings' } }),
      task('sub', 'subProcess', { loop: { kind: 'standard' } }),
      task('inner', 'task', { parentId: 'sub', loop: { kind: 'multiInstance', sequential: false } }),
    ],
  };
}

async function loopElements(xml: string): Promise<Map<string, ModdleElement | undefined>> {
  const { rootElement } = await BpmnModdle().fromXML(xml);
  const process = (rootElement.rootElements as ModdleElement[]).find((e) => e.$type === 'bpmn:Process')!;
  const out = new Map<string, ModdleElement | undefined>();
  for (const el of process.flowElements as ModdleElement[]) out.set(el.id as string, el.loopCharacteristics as ModdleElement | undefined);
  return out;
}

describe('toDiagramXml: loop markers', () => {
  it('writes the standard and multi-instance loop elements, isSequential explicit', async () => {
    const { xml } = await toDiagramXml(looping());
    expect(xml).toContain('<bpmn:standardLoopCharacteristics />');
    expect(xml).toContain('<bpmn:multiInstanceLoopCharacteristics isSequential="true" />');
    expect(xml).toContain('<bpmn:multiInstanceLoopCharacteristics isSequential="false" />');
    const loops = await loopElements(xml);
    expect(loops.get('plain')).toBeUndefined();
    expect(loops.get('standard')?.$type).toBe('bpmn:StandardLoopCharacteristics');
    expect(loops.get('sequential')?.$type).toBe('bpmn:MultiInstanceLoopCharacteristics');
    expect(loops.get('sequential')?.isSequential).toBe(true);
    expect(loops.get('parallel')?.isSequential).toBe(false);
    expect(loops.get('sub')?.$type).toBe('bpmn:StandardLoopCharacteristics');
  });

  it('draws no marker for a loop of an unknown form', async () => {
    const loops = await loopElements((await toDiagramXml(looping())).xml);
    expect(loops.get('other')).toBeUndefined();
  });

  it('never writes a loop expression or condition', async () => {
    const { xml } = await toDiagramXml(looping());
    expect(xml).not.toContain('secret');
    expect(xml).not.toMatch(/loopCondition|loopCardinality|completionCondition|loopMaximum/);
  });

  it('draws the marker in the diagram of a sub-process inside', async () => {
    const p = looping();
    const inside = subProcessDiagram(p, subProcessLevelId(p.nodes.find((n) => n.id === 'sub')!))!;
    const { xml } = await toDiagramXml(inside);
    expect(xml).toContain('<bpmn:multiInstanceLoopCharacteristics isSequential="false" />');
  });
});
