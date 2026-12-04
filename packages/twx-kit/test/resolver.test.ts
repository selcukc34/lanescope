// TwxResolver: references, callee signatures, type and coach view names.

import { describe, expect, it } from 'vitest';
import { readPackageXml } from '../src/packageXml';
import { isGeneratedServiceName, localRef, parseRef, TwxResolver } from '../src/resolver';
import {
  ORPHAN_TASK_SERVICE_ID,
  PRICE_SERVICE_ID,
  RETURN_TASK_SERVICE_ID,
  RETURN_UCA_ID,
  RETURN_UCA_SERVICE_ID,
  RETURN_UCA_SERVICE_NAME,
  RETURNS_BPD_ID,
  syntheticTwx,
} from '../src/testing/syntheticTwx';

const PACKAGE = `<?xml version="1.0" encoding="UTF-8"?>
<p:package buildVersion="8.6.6" fixPack="23020" xmlns:p="http://lombardisoftware.com/schema/teamworks/7.0.0/package.xsd">
  <target>
    <project id="2066.a" name="My App" shortName="MA" isToolkit="false" isSystem="false"/>
    <branch id="2063.b" name="Main"/>
    <snapshot id="2064.c" name="1.0"/>
  </target>
  <dependencies>
    <dependency rank="0" id="2069.4a3cac48-f159-4406-bd35-a23dc495d265">
      <project id="2066.d" name="System Data" shortName="TWSYS" isToolkit="true" isSystem="true"/>
      <snapshot id="2064.e" name="8.6.0.0"/>
    </dependency>
  </dependencies>
  <objects>
    <object id="1.svc" name="Declared Service" type="process"/>
    <object id="12.bo" name="Customer" type="twClass"/>
  </objects>
</p:package>`;

describe('TwxResolver', () => {
  const service = `<teamworks><process id="1.svc" name="Validate">
    <processType>12</processType>
    <processParameter name="result"><processParameterId>2055.out</processParameterId><parameterType>2</parameterType>
      <isArrayOf>true</isArrayOf><classId>4a3c/12.db884a3c-c533-44b7-bb2d-47bec8ad4022</classId><seq>2</seq></processParameter>
    <processParameter name="customer"><processParameterId>2055.in</processParameterId><parameterType>1</parameterType>
      <isArrayOf>false</isArrayOf><classId>/12.bo</classId><seq>1</seq></processParameter>
  </process></teamworks>`;
  const bo = `<teamworks><twClass id="12.bo" name="Customer"><description>&lt;html&gt;&lt;body&gt;A customer&lt;/body&gt;&lt;/html&gt;</description>
    <definition><property><name>age</name><classRef>4a3c/12.3fa0d7a0-828a-4d60-99cc-db5ed143fc2d</classRef>
      <arrayProperty>false</arrayProperty><propertyRequired>true</propertyRequired></property></definition>
  </twClass></teamworks>`;
  const resolver = new TwxResolver({
    preloaded: new Map([
      ['1.svc', service],
      ['12.bo', bo],
    ]),
    package: readPackageXml(PACKAGE),
  });

  it('tells names BAW generated from the id from names a person gave', () => {
    const cshs = '1.4a2b6c8d-12ab-4def-8012-1a2b3c4d5e6f';
    expect(isGeneratedServiceName(cshs, cshs)).toBe(true);
    expect(isGeneratedServiceName(cshs, '4a2b6c8d-12ab-4def-8012-1a2b3c4d5e6f')).toBe(true);
    // An undercover agent's service: a shortened copy of the id.
    expect(isGeneratedServiceName('1.4a2b6c8d-12ab-4def-8012-1a2b3c4d5e6f', '2b6c8d-ab-4def-80-1a2b3c4d5e6f')).toBe(true);
    expect(isGeneratedServiceName(cshs, 'Approve Order')).toBe(false);
    expect(isGeneratedServiceName(cshs, 'Check 1a2b3c4d5e6f')).toBe(false);
    expect(isGeneratedServiceName(cshs, '1a2b3c4d5e6f')).toBe(false);
    expect(isGeneratedServiceName('1.svc', 'svc')).toBe(true);
    expect(isGeneratedServiceName('1.svc', 'Validate')).toBe(false);
    expect(isGeneratedServiceName(cshs, undefined)).toBe(false);
  });

  it('normalises references', () => {
    expect(localRef('4a3c/12.x')).toBe('12.x');
    expect(localRef('/1.y')).toBe('1.y');
    expect(localRef('itm.12.z')).toBe('12.z');
    expect(parseRef('4a3c/12.x')).toEqual({ raw: '4a3c/12.x', id: '12.x', toolkitPrefix: '4a3c' });
    expect(parseRef('/12.x')).toEqual({ raw: '/12.x', id: '12.x' });
    expect(parseRef('itm.12.x')).toEqual({ raw: 'itm.12.x', id: '12.x' });
  });

  it('resolves a service with its classic signature in seq order', () => {
    expect(resolver.callee('/1.svc')).toEqual({
      id: '1.svc',
      name: 'Validate',
      objectKind: 'service',
      processType: '12',
      generated: false,
      parameters: [
        { id: '2055.in', name: 'customer', direction: 'input', type: { raw: '/12.bo', id: '12.bo' }, isList: false, hasDefault: false, seq: 1 },
        {
          id: '2055.out',
          name: 'result',
          direction: 'output',
          type: { raw: '4a3c/12.db884a3c-c533-44b7-bb2d-47bec8ad4022', id: '12.db884a3c-c533-44b7-bb2d-47bec8ad4022', toolkitPrefix: '4a3c' },
          isList: true,
          hasDefault: false,
          seq: 2,
        },
      ],
    });
    expect(resolver.callee('1.missing')).toBeUndefined();
  });

  it('names types: business objects of the export, then System Data', () => {
    expect(resolver.typeName('/12.bo')).toBe('Customer');
    expect(resolver.typeName('4a3c/12.3fa0d7a0-828a-4d60-99cc-db5ed143fc2d')).toBe('Integer');
    expect(resolver.typeName('1.svc')).toBeUndefined();
    expect(resolver.objectName('1.svc')).toBe('Validate');
    expect(resolver.serviceIds()).toEqual(['1.svc']);
  });

  it('names coach views from the app, then from the packed toolkits, and reports what it cannot read', async () => {
    const toolkit = '<p:package xmlns:p="x"><objects><object id="64.kit" name="Kit View" type="coachView"/></objects></p:package>';
    const views = new TwxResolver({
      preloaded: new Map(),
      package: readPackageXml(PACKAGE),
      readObjectXml: async (id) => {
        if (id === '64.app') return '<teamworks><coachView id="64.app" name="App View"/></teamworks>';
        if (id === '64.broken') throw new Error('corrupt');
        return undefined;
      },
      readToolkitPackages: async () => ({ packages: [{ entry: 'toolkits/a.zip', xml: toolkit }, { entry: 'toolkits/b.zip', xml: '<p' }], issues: [] }),
    });
    expect(await views.coachViewName('/64.app')).toBe('App View');
    expect(await views.coachViewName('64.kit')).toBe('Kit View');
    expect(await views.coachViewName('64.broken')).toBeUndefined();
    expect(views.issues.map((i) => i.code)).toEqual(['toolkit-package-invalid', 'object-unreadable']);
  });
});

describe('generated services of the synthetic export', () => {
  it('marks the services BAW names after their id as generated; their UCA and callers are readable', async () => {
    const file = await syntheticTwx({ generated: true });
    expect(file.resolver.callee(RETURN_TASK_SERVICE_ID)).toMatchObject({ name: RETURN_TASK_SERVICE_ID, processType: '10', generated: true });
    expect(file.resolver.callee(ORPHAN_TASK_SERVICE_ID)).toMatchObject({ generated: true });
    expect(file.resolver.callee(RETURN_UCA_SERVICE_ID)).toMatchObject({ name: RETURN_UCA_SERVICE_NAME, processType: '9', generated: true });
    expect(file.resolver.callee(PRICE_SERVICE_ID)).toMatchObject({ name: 'Price Order', generated: false });
    const uca = await file.readObject(RETURN_UCA_ID);
    expect(uca).toMatchObject({ kind: 'uca', name: 'Return Arrived', service: { id: RETURN_UCA_SERVICE_ID } });
    const bpd = file.readObjectNow(RETURNS_BPD_ID);
    const calls = bpd?.kind === 'bpd' ? bpd.nodes.flatMap((n) => (n.kind === 'call' ? [[n.name, n.activityType, n.calledElement?.id]] : [])) : [];
    expect(calls).toEqual([
      ['Approve Return', 'InlineUserTask', RETURN_TASK_SERVICE_ID],
      ['Second Look', 'InlineUserTask', RETURN_TASK_SERVICE_ID],
    ]);
    // The default export has none of them.
    expect((await syntheticTwx()).resolver.serviceIds().some((id) => (file.resolver.callee(id)?.generated ?? false))).toBe(false);
  });
});
