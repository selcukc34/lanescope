// TwxConversion: callees as the viewer names them, business objects as data
// types, and the conversion of twx-kit's raw services (the `extended`
// objects of the synthetic export) into CalleeInternals and diagrams.

import { beforeAll, describe, expect, it } from 'vitest';
import type { CalleeInternals, CalleeStep } from '../../src/model/model';
import { TwxConversion } from '../../src/twx/context';
import { readServiceDiagram } from '../../src/twx/serviceReader';
import { EDIT_SERVICE_ID, ROUTE_SERVICE_ID, syntheticTwx } from '../syntheticPackage';
import { conversionOf } from './inMemoryTwx';

const SERVICE = `<teamworks><process id="1.svc" name="Validate">
  <processType>12</processType>
  <processParameter name="result"><processParameterId>2055.out</processParameterId><parameterType>2</parameterType>
    <isArrayOf>true</isArrayOf><classId>4a3c/12.db884a3c-c533-44b7-bb2d-47bec8ad4022</classId><seq>2</seq></processParameter>
  <processParameter name="customer"><processParameterId>2055.in</processParameterId><parameterType>1</parameterType>
    <isArrayOf>false</isArrayOf><classId>/12.bo</classId><seq>1</seq></processParameter>
</process></teamworks>`;
const BO = `<teamworks><twClass id="12.bo" name="Customer"><description>&lt;html&gt;&lt;body&gt;A customer&lt;/body&gt;&lt;/html&gt;</description>
  <definition><property><name>age</name><classRef>4a3c/12.3fa0d7a0-828a-4d60-99cc-db5ed143fc2d</classRef>
    <arrayProperty>false</arrayProperty><propertyRequired>true</propertyRequired></property></definition>
</twClass></teamworks>`;

describe('TwxConversion over objects in memory', () => {
  const ctx = conversionOf({ '1.svc': SERVICE, '12.bo': BO });

  it('names a callee and its kind as the viewer shows them, with type names', () => {
    expect(ctx.callee('/1.svc')).toEqual({
      id: '1.svc',
      name: 'Validate',
      kind: 'Service flow',
      processType: '12',
      generated: false,
      parameters: [
        { id: '2055.in', name: 'customer', direction: 'input', typeRef: '/12.bo', typeName: 'Customer', isList: false },
        {
          id: '2055.out',
          name: 'result',
          direction: 'output',
          typeRef: '4a3c/12.db884a3c-c533-44b7-bb2d-47bec8ad4022',
          typeName: 'String',
          isList: true,
        },
      ],
    });
    expect(ctx.callee('1.missing')).toBeUndefined();
  });

  it('maps business objects to data types', () => {
    expect(ctx.dataTypes()).toEqual([
      {
        name: 'Customer',
        documentation: 'A customer',
        fields: [{ name: 'age', type: 'Integer', required: true, list: false }],
      },
    ]);
  });
});

describe('the extended services of the synthetic export', () => {
  let ctx: TwxConversion;
  let route: CalleeInternals;
  const step = (inside: CalleeInternals, name: string): CalleeStep => {
    const s = inside.steps.find((x) => x.name === name);
    if (!s) throw new Error(`step "${name}" not found`);
    return s;
  };

  beforeAll(async () => {
    ctx = new TwxConversion(await syntheticTwx({ extended: true }));
    route = ctx.internals(ROUTE_SERVICE_ID)!;
  });

  it('lists the steps in flow order, leaves out the element the viewer does not draw', () => {
    expect(route.steps.map((s) => [s.kind, s.name])).toEqual([
      ['start', 'Start'],
      ['script', 'Pick Zone'],
      ['gateway', 'Heavy?'],
      ['rest', 'Book Carrier'],
      ['call', 'Call Price'],
      ['end', 'Failed'],
      ['end', 'Shipped'],
    ]);
    expect(step(route, 'Heavy?').conditions).toEqual([
      { to: 'Book Carrier', condition: 'tw.local.weight\t<=\t10', isDefault: false },
      { to: 'Call Price', condition: 'tw.local.weight\t>\t10', isDefault: false },
      { to: 'Failed', isDefault: true },
    ]);
    expect(route.variables).toEqual([
      { name: 'zone', isCollection: false, tracked: false, typeRef: 'itm.12.db884a3c-c533-44b7-bb2d-47bec8ad4022', typeName: 'String', defaultValue: '"north"' },
    ]);
  });

  it('joins a call with the callee: a literal without its quotes, an unmapped output, a parameter the callee lacks', () => {
    const call = step(route, 'Call Price');
    expect(call).toMatchObject({ calledName: 'Price Order', calledKind: 'Service flow' });
    expect(call.errorBoundaries).toEqual([{ id: 'route:timeout', name: 'Price Error', catchAll: true, to: 'Failed' }]);
    expect(call.inputMappings).toEqual([
      { parameterId: '2055.amount', parameter: 'amount', value: '10', mapped: true, literal: true },
      { parameterId: '2055.gone', parameter: 'gone', value: 'tw.local.weight * 2', mapped: true, literal: false },
    ]);
    expect(call.outputMappings).toEqual([{ parameterId: '2055.total', parameter: 'total', value: 'tw.local.price', mapped: true, literal: false }]);
    expect(ctx.warnings).toContain('Service "Route Shipment": "Call Price": the input mapping of parameter 2055.gone names no input of the called element.');
  });

  it('names the operation of a REST step and its business signature', () => {
    expect(step(route, 'Book Carrier')).toMatchObject({
      restOperation: { service: 'Carrier API', serviceId: '1.00000000-0000-4000-8000-000000000006', operation: 'book' },
      inputs: [{ id: 'carrier:in:weight', name: 'weight', isCollection: false, typeName: 'Decimal' }],
      outputs: [{ id: 'carrier:out:code', name: 'code', isCollection: false, typeName: 'String' }],
      inputMappings: [{ parameterId: 'carrier:in:weight', parameter: 'weight', value: 'tw.local.weight', mapped: true, literal: false }],
    });
    expect(step(route, 'Failed').eventType).toBe('Error NO_CARRIER');
  });

  it('reads the coach of a client-side human service and draws it as a user task', () => {
    const edit = ctx.internals(EDIT_SERVICE_ID)!;
    expect(edit.coaches).toEqual([
      {
        id: 'edit:form',
        name: 'Shipment Form',
        controls: [
          { id: 'Note1', label: 'Note', viewRef: '/64.00000000-0000-4000-8000-000000000008', binding: 'tw.local.note' },
          { id: 'Section1' },
          { id: 'okbutton', label: 'OK' },
        ],
      },
    ]);
    const diagram = readServiceDiagram(EDIT_SERVICE_ID, ctx)!;
    expect(diagram.source).toEqual({ kind: 'humanService', processType: '10' });
    expect(diagram.nodes.map((n) => [n.name, n.kind])).toEqual([
      ['Start', 'startEvent'],
      ['Prepare', 'scriptTask'],
      ['Shipment Form', 'userTask'],
      ['Done', 'endEvent'],
      // No flow reaches it: last.
      ['Stay', 'intermediateEvent'],
    ]);
  });
});
