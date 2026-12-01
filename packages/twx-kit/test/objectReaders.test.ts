// The readers of business objects, EPVs, environment variable sets and UCAs
// on the synthetic export's `extended` objects (hand-written XML).

import JSZip from 'jszip';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  CARRIER_UCA_ID,
  CLERKS_ID,
  ENV_SET_ID,
  NIGHTLY_UCA_ID,
  PARCEL_BO_ID,
  ROUTE_SERVICE_ID,
  SHIPPING_EPV_ID,
  syntheticTwx,
  syntheticTwxBytes,
} from '../src/testing/syntheticTwx';
import { openTwx, type TwxFile } from '../src/twxFile';

const DECIMAL = '12.536b2aa5-a30f-4eca-87fa-3a28066753ee';
const STRING = '12.db884a3c-c533-44b7-bb2d-47bec8ad4022';

describe('object readers', () => {
  let twx: TwxFile;
  beforeAll(async () => {
    twx = await syntheticTwx({ extended: true });
  });

  it('reads a business object and its fields', async () => {
    expect(await twx.readObject(PARCEL_BO_ID)).toEqual({
      kind: 'businessObject',
      id: PARCEL_BO_ID,
      name: 'Parcel',
      documentation: '<p>A parcel.</p>',
      classType: '1',
      isShared: false,
      isShadow: false,
      fields: [
        { name: 'weight', type: { raw: `/${DECIMAL}`, id: DECIMAL }, isList: false, required: false, hidden: false },
        { name: 'labels', type: { raw: `/${STRING}`, id: STRING }, isList: true, required: true, hidden: false, documentation: 'Printed labels' },
        // A default is kept exactly as written.
        { name: 'note', type: { raw: `/${STRING}`, id: STRING }, isList: false, required: false, hidden: true, defaultValue: ' none ' },
      ],
    });
  });

  it('reads an EPV: variables in seq order, defaults as literal text', async () => {
    expect(await twx.readObject(SHIPPING_EPV_ID)).toEqual({
      kind: 'epv',
      id: SHIPPING_EPV_ID,
      name: 'Shipping Settings',
      documentation: '<p>Limits.</p>',
      variables: [
        { id: '2013.carrier', name: 'carrier', type: { raw: `/${STRING}`, id: STRING }, defaultValue: ' Fast Freight ', seq: 1 },
        { id: '2013.max', name: 'maxParcels', type: { raw: '/12.3fa0d7a0-828a-4d60-99cc-db5ed143fc2d', id: '12.3fa0d7a0-828a-4d60-99cc-db5ed143fc2d' }, defaultValue: '10', seq: 2 },
      ],
    });
  });

  it('reads an environment variable set with the values per environment type', async () => {
    expect(await twx.readObject(ENV_SET_ID)).toEqual({
      kind: 'environmentVariables',
      id: ENV_SET_ID,
      name: 'Environment Variables',
      variables: [
        {
          id: '2094.url',
          name: 'CARRIER_URL',
          defaultValue: '',
          typeId: '2106.0',
          environmentValues: [
            { environmentTypeId: '2093.0', value: 'https://dev.example.com' },
            { environmentTypeId: '2093.3', value: 'https://example.com' },
          ],
        },
        { id: '2094.retries', name: 'RETRIES', defaultValue: '3', typeId: '2106.0' },
      ],
    });
  });

  it('reads UCAs: schedType 2 is a message trigger, 1 a schedule with its codes as written', async () => {
    const service = { raw: `/${ROUTE_SERVICE_ID}`, id: ROUTE_SERVICE_ID };
    expect(await twx.readObject(CARRIER_UCA_ID)).toEqual({
      kind: 'uca',
      id: CARRIER_UCA_ID,
      name: 'On Carrier Update',
      enabled: true,
      trigger: { kind: 'message', eventName: 'carrier-update' },
      service,
      eventTypeRef: '2115.1',
      implementationType: 'Service',
      queue: 'Async Queue',
    });
    expect(await twx.readObject(NIGHTLY_UCA_ID)).toMatchObject({
      trigger: { kind: 'scheduled', frequency: '1', minutes: '30', hours: '02', days: '41', months: '01' },
      eventTypeRef: '2115.0',
    });
  });

  it('reads any other schedType as an unknown trigger', async () => {
    const zip = await JSZip.loadAsync(await syntheticTwxBytes({ extended: true }));
    const xml = await zip.file(`objects/${NIGHTLY_UCA_ID}.xml`)!.async('string');
    zip.file(`objects/${NIGHTLY_UCA_ID}.xml`, xml.replace('<schedType>1</schedType>', '<schedType>7</schedType>'));
    const other = await openTwx(await zip.generateAsync({ type: 'uint8array' }));
    expect(await other.readObject(NIGHTLY_UCA_ID)).toMatchObject({ trigger: { kind: 'unknown', schedType: '7' } });
  });

  it('reads other kinds as unknown objects, their XML only on request', async () => {
    expect(await twx.readObject(CLERKS_ID)).toEqual({ kind: 'unknown', id: CLERKS_ID, name: 'Clerks', objectKind: 'participant', element: 'participant' });
    const withRaw = await openTwx(await syntheticTwxBytes({ extended: true }), { keepRaw: true });
    const clerks = await withRaw.readObject(CLERKS_ID);
    expect(clerks?.kind === 'unknown' && clerks.raw?.name).toBe('participant');
  });
});
