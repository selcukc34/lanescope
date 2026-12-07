// Pairs of synthetic TWX exports for the comparison with twx-diff, built in
// memory from twx-kit's synthetic export (twx-kit/testing): hand-written
// synthetic data only. twx-diff's own pair (twx-diff/testing) is re-exported.
//
// subProcessPair(): the export with its sub-processes; the head
//   - changes the script of "Count Items" (in the sub-process "Check Stock"),
//   - renames the sub-process "Reserve Items" (inside Check Stock) "Reserve Stock",
//   - deletes its end event "Reserve End" and the flow to it.
// otherAppHead(): the synthetic export as another app (another project id).
// editedTwxPackage(): the synthetic export with edits of its entries, read as
// Lanescope reads it: a change of the export itself, which twx-diff sees (a
// change made to the converted model is not one).

import JSZip from 'jszip';
import { openTwx } from 'twx-kit/core';
import { BPD_ID, CHECK_STOCK_ID, syntheticTwxBytes, type SyntheticOptions } from 'twx-kit/testing';
import { syntheticPair } from 'twx-diff/testing';
import { twxToProcessPackage } from 'lanescope-core/twx';
import type { ProcessPackage } from 'lanescope-core/model';

export { BPD_ID, CHECK_STOCK_ID, syntheticPair };

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescapeXml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

function replaceOnce(text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`twxPairs: edit not applied (${from})`);
  return text.replace(from, to);
}

async function edit(zip: JSZip, entry: string, fn: (text: string) => string): Promise<void> {
  const file = zip.file(entry);
  if (!file) throw new Error(`twxPairs: no ${entry}`);
  zip.file(entry, fn(await file.async('string')));
}

/** Edits the BPMN2 model a BPD object holds (escaped once inside <bpmn2Data>). */
export function editBpmn2(objectXml: string, fn: (bpmn2: string) => string): string {
  const m = /<bpmn2Data>([\s\S]*?)<\/bpmn2Data>/.exec(objectXml);
  if (!m) throw new Error('twxPairs: no bpmn2Data');
  return objectXml.replace(m[0], `<bpmn2Data>${escapeXml(fn(unescapeXml(m[1])))}</bpmn2Data>`);
}

export interface Pair {
  base: Uint8Array;
  head: Uint8Array;
}

/** The pair with sub-processes (see the header). */
export async function subProcessPair(): Promise<Pair> {
  const base = await syntheticTwxBytes({ subProcess: true });
  const zip = await JSZip.loadAsync(base);
  await edit(zip, `objects/${BPD_ID}.xml`, (x) =>
    editBpmn2(x, (b) => {
      let out = replaceOnce(b, 'tw.local.count = 1;', 'tw.local.count = 2;');
      out = replaceOnce(out, 'name="Reserve Items"', 'name="Reserve Stock"');
      out = replaceOnce(out, '<bpmn:endEvent id="node:reserve-end" name="Reserve End"/>', '');
      return replaceOnce(out, '<bpmn:sequenceFlow id="flow:reserve" sourceRef="node:reserve-start" targetRef="node:reserve-end"/>', '');
    }),
  );
  return { base, head: await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }) };
}

/** The synthetic export as another app: twx-diff refuses to compare it with the synthetic export. */
export async function otherAppHead(): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(await syntheticTwxBytes());
  await edit(zip, 'META-INF/package.xml', (x) => replaceOnce(x, '<project id="2066.syn" name="Synthetic App" shortName="SYN"', '<project id="2066.other" name="Other App" shortName="OTH"'));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** An export converted as Lanescope reads it (twx-kit opens it, lanescope-core converts it). */
export async function packageOf(bytes: Uint8Array, name: string): Promise<ProcessPackage> {
  return twxToProcessPackage(await openTwx(bytes, { path: name }));
}

/** The BPD object of the synthetic export ("Synthetic Order"). */
export const BPD_ENTRY = `objects/${BPD_ID}.xml`;

/** The diagram object of the sub-process "Check Stock" (its lanes). */
export const CHECK_STOCK_ENTRY = `objects/25.${CHECK_STOCK_ID}.xml`;

/** The synthetic export with `edits` (entry → edit of its text) applied, read as Lanescope reads it. */
export async function editedTwxPackage(options: SyntheticOptions, edits: Record<string, (text: string) => string>, name = 'synthetic.twx'): Promise<ProcessPackage> {
  const zip = await JSZip.loadAsync(await syntheticTwxBytes(options));
  for (const [entry, fn] of Object.entries(edits)) await edit(zip, entry, fn);
  return packageOf(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }), name);
}

/** An edit that renames an element of the BPD's BPMN2 model (its name attribute, which must occur once). */
export const renameInBpd = (from: string, to: string) => (x: string) => editBpmn2(x, (b) => replaceOnce(b, `name="${from}"`, `name="${to}"`));
