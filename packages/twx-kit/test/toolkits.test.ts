// Packed toolkits: listed without reading them, indexed when an object is
// looked for in them, opened into a TwxFile of their own on demand, under
// the export's limits. References resolve in the export, then in the
// toolkits, by dependency prefix where they carry one.

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { TwxNode } from '../src/model';
import { openTwx, type TwxFile, type TwxLocation } from '../src/twxFile';
import { readTwxArchive } from '../src/twxReader';
import {
  BASE_ENTRY,
  BASE_PREFIX,
  BASE_SNAPSHOT_ID,
  DISCOUNT_SERVICE_ID,
  ESCALATE_BPD_ID,
  FORMAT_NOTICE_ID,
  KIT_ENTRY,
  KIT_PREFIX,
  KIT_SNAPSHOT_ID,
  LOST_SERVICE_ID,
  NOTIFY_SERVICE_ID,
  PRICE_SERVICE_ID,
  SEND_NOTICE_ID,
  syntheticBaseBytes,
  syntheticKitBytes,
  syntheticTwx,
  syntheticTwxBytes,
  WRITE_LOG_ID,
} from '../src/testing/syntheticTwx';

/** The synthetic export with toolkits, with entries replaced or added. */
async function withEntries(entries: Record<string, Uint8Array | string>): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(await syntheticTwxBytes({ toolkits: true }));
  for (const [name, data] of Object.entries(entries)) zip.file(name, data);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

const where = (loc: TwxLocation | undefined) => (loc === undefined ? undefined : loc.scope === 'app' ? `app:${loc.id}` : `${loc.toolkit.entry}:${loc.id}`);

const calls = (nodes: TwxNode[]) => nodes.flatMap((n) => (n.kind === 'call' && n.calledElement ? [n.calledElement.raw] : []));

async function kitOf(twx: TwxFile): Promise<TwxFile> {
  const kit = await twx.toolkits().find((t) => t.entry === KIT_ENTRY)!.open();
  expect(kit).toBeDefined();
  return kit!;
}

describe('packed toolkits', () => {
  it('an export that packs none has no toolkits, and references into toolkits resolve to nothing', async () => {
    const twx = await syntheticTwx();
    expect(twx.toolkits()).toEqual([]);
    expect(await twx.locate(`${KIT_PREFIX}/${SEND_NOTICE_ID}`)).toBeUndefined();
    expect(await twx.locate(SEND_NOTICE_ID)).toBeUndefined();
    expect(where(await twx.locate(PRICE_SERVICE_ID))).toBe(`app:${PRICE_SERVICE_ID}`);
    expect(twx.issues).toEqual([]);
  });

  it('lists the packed toolkits by entry name without reading them', async () => {
    const twx = await syntheticTwx({ toolkits: true });
    const [kit, base] = twx.toolkits();
    expect(twx.toolkits()).toHaveLength(2);
    expect(twx.toolkits()[1]).toBe(base); // the same instances every time
    expect(base.entry).toBe(BASE_ENTRY);
    expect(base.snapshotId).toBe(BASE_SNAPSHOT_ID);
    // The export depends on Synthetic Base only through Synthetic Kit.
    expect(base.dependency).toBeUndefined();
    expect(kit.entry).toBe(KIT_ENTRY);
    expect(kit.snapshotId).toBe(KIT_SNAPSHOT_ID);
    expect(kit.dependency).toMatchObject({ prefix: KIT_PREFIX, project: { name: 'Synthetic Kit', shortName: 'SYNKIT', isToolkit: true }, snapshot: { id: KIT_SNAPSHOT_ID, name: '1.0' } });
    expect([base.state, kit.state]).toEqual(['closed', 'closed']);
    expect(twx.archive.packedToolkits.every((t) => t.package === undefined)).toBe(true);

    // package() reads the index only; the toolkit is not opened.
    expect(await base.package()).toMatchObject({ project: { name: 'Synthetic Base', shortName: 'SYNBASE', isToolkit: true }, snapshot: { id: BASE_SNAPSHOT_ID } });
    expect(base.state).toBe('indexed');
    expect(twx.archive.packedToolkits[1].package?.project.name).toBe('Synthetic Base');
    expect(kit.state).toBe('closed');
  });

  it('does not touch the toolkits while the export is opened: a broken one fails alone, when it is read', async () => {
    const twx = await openTwx(await withEntries({ [KIT_ENTRY]: 'not a zip' }));
    expect(twx.issues).toEqual([]);
    expect(await twx.readObject(PRICE_SERVICE_ID)).toMatchObject({ name: 'Price Order' });
    const [kit, base] = twx.toolkits();
    expect(await kit.open()).toBeUndefined();
    expect(kit.state).toBe('failed');
    expect(await kit.readIndex()).toBeUndefined();
    const toolkitIssues = () => twx.issues.filter((i) => i.code.startsWith('toolkit'));
    expect(toolkitIssues()).toEqual([{ code: 'toolkit-unreadable', message: `The packed toolkit ${KIT_ENTRY} could not be read (not a valid zip archive).` }]);
    // The other toolkit and the export are read as before.
    expect((await (await base.open())?.readObject(WRITE_LOG_ID))?.name).toBe('Write Log');
    expect(where(await twx.locate(WRITE_LOG_ID))).toBe(`${BASE_ENTRY}:${WRITE_LOG_ID}`);
    // A reference with the broken kit's prefix finds nothing, and the kit is not tried again.
    expect(await twx.locate(`${KIT_PREFIX}/${SEND_NOTICE_ID}`)).toBeUndefined();
    expect(toolkitIssues()).toHaveLength(1); // reported once
  });

  it('opens a toolkit on demand and reads its services and BPDs with the same readers', async () => {
    const twx = await syntheticTwx({ toolkits: true });
    const kitToolkit = twx.toolkits()[0];
    const kit = await kitOf(twx);
    expect(kitToolkit.state).toBe('open');
    expect(await kitToolkit.open()).toBe(kit); // opened once
    expect(kit.toolkit).toBe(kitToolkit);
    expect(twx.toolkit).toBeUndefined();
    expect(kit.toolkits()).toEqual([]);
    expect(kit.archive.package?.project).toMatchObject({ name: 'Synthetic Kit', isToolkit: true });
    expect(kit.preloadedIds().sort()).toEqual([SEND_NOTICE_ID, FORMAT_NOTICE_ID, ESCALATE_BPD_ID].sort());

    const send = await kit.readObject(SEND_NOTICE_ID);
    expect(send).toMatchObject({ kind: 'service', name: 'Send Notice' });
    expect(calls(send?.kind === 'service' ? send.nodes : [])).toEqual([`/${FORMAT_NOTICE_ID}`]);
    const bpd = await kit.readObject(ESCALATE_BPD_ID);
    expect(bpd).toMatchObject({ kind: 'bpd', name: 'Escalate Order' });
    expect(calls(bpd?.kind === 'bpd' ? bpd.nodes : [])).toEqual([`/${SEND_NOTICE_ID}`]);
    expect(kit.resolver.callee(`/${SEND_NOTICE_ID}`)).toMatchObject({ name: 'Send Notice', objectKind: 'service' });
    expect((await kit.readAll()).map((o) => o.name).sort()).toEqual(['Escalate Order', 'Format Notice', 'Send Notice']);
    expect(kit.issues).toEqual([]);
    expect(twx.issues).toEqual([]);
  });

  it('resolves the calls of the export into its toolkits, with or without the prefix', async () => {
    const twx = await syntheticTwx({ toolkits: true });
    const notify = await twx.readObject(NOTIFY_SERVICE_ID);
    const refs = calls(notify?.kind === 'service' ? notify.nodes : []);
    expect(refs).toEqual([`${KIT_PREFIX}/${SEND_NOTICE_ID}`, `${KIT_PREFIX}/${LOST_SERVICE_ID}`]);

    const send = await twx.locate(refs[0]);
    expect(send).toMatchObject({ scope: 'toolkit', id: SEND_NOTICE_ID, name: 'Send Notice', kind: 'service', inArchive: true, key: `${KIT_ENTRY}#${SEND_NOTICE_ID}` });
    expect(send?.scope === 'toolkit' && send.toolkit).toBe(twx.toolkits()[0]);
    expect(await twx.locate(refs[1])).toBeUndefined();
    // Looking a reference up reads the toolkit's index; it does not open the toolkit.
    expect(twx.toolkits()[0].state).toBe('indexed');

    expect(where(await twx.locate(SEND_NOTICE_ID))).toBe(`${KIT_ENTRY}:${SEND_NOTICE_ID}`);
    expect(where(await twx.locate(`/${SEND_NOTICE_ID}`))).toBe(`${KIT_ENTRY}:${SEND_NOTICE_ID}`);
    expect(where(await twx.locate(`${KIT_PREFIX}/${ESCALATE_BPD_ID}`))).toBe(`${KIT_ENTRY}:${ESCALATE_BPD_ID}`);
    expect(where(await twx.locate(NOTIFY_SERVICE_ID))).toBe(`app:${NOTIFY_SERVICE_ID}`);
    expect(await twx.locate(`${KIT_PREFIX}/${NOTIFY_SERVICE_ID}`)).toBeUndefined(); // the prefix names the kit, which does not hold it
  });

  it('resolves the calls of a toolkit in that toolkit first, then in the other toolkits', async () => {
    const twx = await syntheticTwx({ toolkits: true });
    const kit = await kitOf(twx);
    // "Format Notice" calls Synthetic Base through the kit's own dependency prefix.
    const format = await kit.readObject(FORMAT_NOTICE_ID);
    const [log] = calls(format?.kind === 'service' ? format.nodes : []);
    expect(log).toBe(`${BASE_PREFIX}/${WRITE_LOG_ID}`);
    expect(where(await kit.locate(log))).toBe(`${BASE_ENTRY}:${WRITE_LOG_ID}`);
    // The export does not know that prefix: it looks the id up in its toolkits.
    expect(where(await twx.locate(log))).toBe(`${BASE_ENTRY}:${WRITE_LOG_ID}`);
    // A toolkit's reference without a prefix is its own object, before the others'.
    expect(where(await kit.locate(`/${SEND_NOTICE_ID}`))).toBe(`${KIT_ENTRY}:${SEND_NOTICE_ID}`);
    // ...and from Synthetic Base, Send Notice is in the other packed toolkit.
    const base = await twx.toolkits()[1].open();
    expect(where(await base!.locate(SEND_NOTICE_ID))).toBe(`${KIT_ENTRY}:${SEND_NOTICE_ID}`);
    // A toolkit never resolves into the export's own objects.
    expect(await kit.locate(NOTIFY_SERVICE_ID)).toBeUndefined();
  });

  it('keys objects by toolkit and id: the same id in the export and in a toolkit are two objects', async () => {
    const twx = await syntheticTwx({ toolkits: true });
    const kit = await kitOf(twx);
    expect(FORMAT_NOTICE_ID).toBe(DISCOUNT_SERVICE_ID);
    const inApp = await twx.locate(DISCOUNT_SERVICE_ID);
    const inKit = await kit.locate(`/${DISCOUNT_SERVICE_ID}`);
    expect(inApp).toMatchObject({ scope: 'app', key: DISCOUNT_SERVICE_ID, name: 'Apply Discount' });
    expect(inKit).toMatchObject({ scope: 'toolkit', key: `${KIT_ENTRY}#${DISCOUNT_SERVICE_ID}`, name: 'Format Notice' });
    expect(inApp?.key).not.toBe(inKit?.key);
    // With the kit's prefix, the export's reference names the kit's object, not its own.
    expect(await twx.locate(`${KIT_PREFIX}/${DISCOUNT_SERVICE_ID}`)).toMatchObject({ scope: 'toolkit', key: inKit?.key });
    expect((await twx.readObject(DISCOUNT_SERVICE_ID))?.name).toBe('Apply Discount');
    expect((await kit.readObject(DISCOUNT_SERVICE_ID))?.name).toBe('Format Notice');
  });

  it('does not read a toolkit packed inside a toolkit, and says so', async () => {
    const kitZip = await JSZip.loadAsync(await syntheticKitBytes());
    kitZip.file('toolkits/2064.deeper.zip', await syntheticBaseBytes());
    const twx = await openTwx(await withEntries({ [KIT_ENTRY]: await kitZip.generateAsync({ type: 'uint8array' }) }));
    const kit = await kitOf(twx);
    expect(kit.toolkits()).toEqual([]);
    expect(kit.archive.packedToolkits).toEqual([]);
    expect(kit.issues).toEqual([{ code: 'toolkit-nested', message: expect.stringContaining('1 toolkit archive(s) packed inside this toolkit are not read') }]);
    expect((await kit.readObject(SEND_NOTICE_ID))?.name).toBe('Send Notice');
    expect(twx.issues).toEqual([]);
  });

  it('reads the toolkits under what the export left of its limits', async () => {
    const big = `<teamworks><process id="1.big" name="Big">${' '.repeat(400_000)}</process></teamworks>`;
    const kitZip = await JSZip.loadAsync(await syntheticKitBytes());
    kitZip.file('objects/1.big.xml', big);
    const data = await withEntries({ [KIT_ENTRY]: await kitZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }) });

    // Bytes: the export opens and the base toolkit is read; the kit's content goes over the total.
    const twx = await openTwx(data, { limits: { maxTotalUncompressedBytes: 200_000 } });
    expect((await (await twx.toolkits()[1].open())?.readObject(WRITE_LOG_ID))?.name).toBe('Write Log');
    expect(await twx.toolkits()[0].open()).toBeUndefined();
    expect(twx.issues.filter((i) => i.code.startsWith('toolkit'))).toEqual([{ code: 'toolkit-unreadable', message: expect.stringMatching(/^The packed toolkit .* could not be read \(The export and its toolkits are larger than 200000 bytes when uncompressed\)\.$/) }]);
    expect((await twx.readObject(PRICE_SERVICE_ID))?.name).toBe('Price Order');

    // Entries: what the export holds and what each toolkit opened count together.
    const outer = Object.keys((await JSZip.loadAsync(data)).files).length;
    const baseEntries = Object.keys((await JSZip.loadAsync(await syntheticBaseBytes())).files).length;
    const counted = await openTwx(data, { limits: { maxEntries: outer + baseEntries } });
    expect(await counted.toolkits()[1].open()).toBeDefined();
    expect(await counted.toolkits()[0].open()).toBeUndefined();
    expect(counted.issues[0].message).toContain(`more than ${outer + baseEntries} entries together with the export`);
    // Toolkits read at the same time share what is left too.
    const parallel = await openTwx(data, { limits: { maxEntries: outer + baseEntries } });
    const opened = await Promise.all(parallel.toolkits().map((t) => t.open()));
    expect(opened.map((f) => f?.toolkit?.entry)).toEqual([undefined, BASE_ENTRY]);
  });

  it('shares the inflated toolkit between its package.xml, its index and its content', async () => {
    const content = await readTwxArchive(await syntheticTwxBytes({ toolkits: true }), 'synthetic.twx');
    expect(content.toolkitContent?.('toolkits/none.zip')).toBeUndefined();
    const { packages } = await content.readToolkitPackages();
    expect(packages.map((p) => p.entry)).toEqual([KIT_ENTRY, BASE_ENTRY]);
    const kit = content.toolkitContent!(KIT_ENTRY)!;
    const index = await kit.index();
    expect(index.preloaded.size).toBe(0);
    expect(index.archive.objects.map((o) => o.id)).toEqual([SEND_NOTICE_ID, FORMAT_NOTICE_ID, ESCALATE_BPD_ID]);
    expect(await kit.index()).toBe(index);
    const full = await kit.read();
    expect(full.preloaded.size).toBe(3);
    expect(await kit.read()).toBe(full);
  });
});
