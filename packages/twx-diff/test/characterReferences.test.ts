// Character references (twx-kit decodes BAW's &#xD; to a CR): two exports
// that write the same script with &#xD; have no changes; CR LF against LF
// line ends is not a script or condition change (the object's XML still
// differs, so its other content is reported changed, as for any byte that
// differs outside the compared fields).

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { ADDRESS_SERVICE_ID, syntheticTwxBytes } from 'twx-kit/testing';
import { diffTwx } from '../src/index';

/** The export with every written CR of Format Address dropped (LF line ends only). */
async function withoutCrs(bytes: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes);
  const name = `objects/${ADDRESS_SERVICE_ID}.xml`;
  const xml = await zip.file(name)!.async('string');
  const edited = xml.replace(/&#xD;\n|&#13;\n/g, '\n');
  expect(edited).not.toBe(xml);
  zip.file(name, edited);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

describe('character references', () => {
  it('the same export on both sides has no changes', async () => {
    const bytes = await syntheticTwxBytes({ characterReferences: true });
    const result = await diffTwx(bytes, bytes);
    expect(result.hasChanges).toBe(false);
  });

  it('CR LF against LF line ends is not a script or condition change', async () => {
    const base = await syntheticTwxBytes({ characterReferences: true });
    const result = await diffTwx(base, await withoutCrs(base));
    const address = result.apps[0].objects.find((o) => o.id === ADDRESS_SERVICE_ID);
    expect(address?.scripts).toEqual([]);
    expect(address?.changes).toEqual([{ field: 'Other content', note: 'changed (not compared in detail)' }]);
    expect(address?.status).toBe('changed');
    expect(address?.elements).toEqual([]);
  });
});
