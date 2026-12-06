// Exports for the identity and command line tests, built from the synthetic
// pair: another app, two exports of one app, a zip bomb and a DOCTYPE in
// package.xml. Written to a temporary folder by the tests that need files.

import JSZip from 'jszip';

async function editPackage(bytes: Uint8Array, edit: (xml: string) => string): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes);
  zip.file('META-INF/package.xml', edit(await zip.file('META-INF/package.xml')!.async('string')));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** The same export as another app (another project id, name and acronym). */
export function asOtherApp(bytes: Uint8Array, flags = 'isToolkit="false"'): Promise<Uint8Array> {
  return editPackage(bytes, (xml) =>
    xml.replace('<project id="2066.syn" name="Synthetic App" shortName="SYN" isToolkit="false"', `<project id="2066.other" name="Other App" shortName="OTH" ${flags}`),
  );
}

/** package.xml with a DOCTYPE (an entity declaration): twx-kit refuses to parse it. */
export function withDoctype(bytes: Uint8Array): Promise<Uint8Array> {
  return editPackage(bytes, (xml) => xml.replace('<p:package', '<!DOCTYPE p:package [<!ENTITY boom "boom">]>\n<p:package'));
}

/** An object file that inflates past twx-kit's 64 MB entry limit (a few hundred kilobytes compressed). */
export async function withZipBomb(bytes: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes);
  zip.file('objects/1.00000000-0000-4000-8000-0000000000ff.xml', new Uint8Array(65 * 1024 * 1024 + 1));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 9 } });
}
