// A second synthetic pair for the report, built in memory from twx-kit's
// synthetic export with its sub-processes (`subProcess`): hand-written
// synthetic data only. Edits of the head:
//   Synthetic Order   renamed to HOSTILE_NAME (markup and a script end tag in
//                     the name, to check the escaping of the page)
//   Count Items       (in the sub-process "Check Stock") its 20-line script
//                     changed on line 10, so the code diff folds both ends
//   Reserve Items     (the sub-process inside Check Stock) renamed
//                     "Reserve Stock"
// The base holds the same 20-line script, unchanged.

import JSZip from 'jszip';
import { BPD_ID, CHECK_STOCK_ID, syntheticTwxBytes } from 'twx-kit/testing';

export { BPD_ID, CHECK_STOCK_ID };

/** A name with markup, a script end tag and an HTML comment opener: the page must show it as text. */
export const HOSTILE_NAME = 'Order <img src=x onerror="alert(1)"> </script><script>alert(2)</script> <!--';

const COUNT_SCRIPT = Array.from({ length: 20 }, (_, i) => `var line${i + 1} = ${i + 1};`).join('\n');
const COUNT_SCRIPT_HEAD = COUNT_SCRIPT.replace('var line10 = 10;', 'var line10 = 100; // changed');

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function replaceOnce(text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`pairs: edit not applied (${from})`);
  return text.replace(from, to);
}

async function edit(zip: JSZip, entry: string, fn: (text: string) => string): Promise<void> {
  const file = zip.file(entry);
  if (!file) throw new Error(`pairs: no ${entry}`);
  zip.file(entry, fn(await file.async('string')));
}

/** The BPD object's text with the script of Count Items set (the BPMN2 model is escaped once inside the object). */
const withCountScript = (xml: string, script: string) => replaceOnce(xml, 'tw.local.count = 1;', escapeXml(script));

export interface Pair {
  base: Uint8Array;
  head: Uint8Array;
}

/** The pair described in the header. */
export async function subProcessPair(): Promise<Pair> {
  const original = await syntheticTwxBytes({ subProcess: true });
  const bpd = `objects/${BPD_ID}.xml`;

  const baseZip = await JSZip.loadAsync(original);
  await edit(baseZip, bpd, (x) => withCountScript(x, COUNT_SCRIPT));
  const base = await baseZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });

  const zip = await JSZip.loadAsync(original);
  await edit(zip, bpd, (x) => {
    let out = withCountScript(x, COUNT_SCRIPT_HEAD);
    // The BPD's name: an attribute of <bpd>, and of the process in the BPMN2 model (escaped twice there).
    out = replaceOnce(out, `<bpd id="${BPD_ID}" name="Synthetic Order">`, `<bpd id="${BPD_ID}" name="${escapeXml(HOSTILE_NAME)}">`);
    out = replaceOnce(out, 'name="Synthetic Order"&gt;', `name="${escapeXml(escapeXml(HOSTILE_NAME))}"&gt;`);
    out = replaceOnce(out, 'name="Reserve Items"&gt;', 'name="Reserve Stock"&gt;');
    return out;
  });
  await edit(zip, 'META-INF/package.xml', (x) => replaceOnce(x, `<object id="${BPD_ID}" name="Synthetic Order"`, `<object id="${BPD_ID}" name="${escapeXml(HOSTILE_NAME)}"`));
  const head = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return { base, head };
}
