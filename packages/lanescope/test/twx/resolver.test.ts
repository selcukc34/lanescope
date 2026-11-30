// TwxResolver: references, callee signatures and business objects. The
// archive and package.xml readers it builds on are tested in twx-kit.

import { describe, expect, it } from 'vitest';
import { readPackageXml } from 'twx-kit/package-xml';
import { localRef, TwxResolver } from '../../src/twx/resolver';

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
  const resolver = new TwxResolver(
    new Map([
      ['1.svc', service],
      ['12.bo', bo],
    ]),
    readPackageXml(PACKAGE),
  );

  it('normalises references', () => {
    expect(localRef('4a3c/12.x')).toBe('12.x');
    expect(localRef('/1.y')).toBe('1.y');
    expect(localRef('itm.12.z')).toBe('12.z');
  });

  it('resolves a service with its signature in seq order', () => {
    expect(resolver.callee('/1.svc')).toEqual({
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
    expect(resolver.callee('1.missing')).toBeUndefined();
  });

  it('maps business objects to data types', () => {
    expect(resolver.dataTypes()).toEqual([
      {
        name: 'Customer',
        documentation: 'A customer',
        fields: [{ name: 'age', type: 'Integer', required: true, list: false }],
      },
    ]);
  });
});
