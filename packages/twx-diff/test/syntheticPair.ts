// Two snapshots of twx-kit's synthetic export (twx-kit/testing, with the
// `extended` and `toolkits` objects), built in memory with jszip: the base
// is the synthetic export with a versionId on every object, the head the
// same with the edits below. Hand-written synthetic data only.
//
// Edits of the head (and the versionId each object gets):
//   Synthetic Order (BPD)   a new activity "Score" calling the new service
//                           "Score Order" (with two new flows); "Review Order"
//                           calls "Route Shipment" instead of "Price Order";
//                           "Rejected" deleted (with its flow and the
//                           gateway's default); "Done" renamed "Completed"
//                           (same id); "Approved?" gets another id (same
//                           name); "Start" moved (layout)
//   Score Order (new)       a service flow with a script task
//   Notify Customer         deleted
//   Price Order             "Compute Total" script changed
//   Route Shipment          the literal mapped to "Call Price"'s amount changed
//   Parcel (BO)             a field "insured" added
//   Shipping Settings (EPV) maxParcels default 10 → 12
//   Environment Variables   RETRIES default 3 → 5, CARRIER_URL's test value changed
//   Track Shipment (BPD)    "Count Parcels" moved: layout only
//   Apply Discount          a new versionId, nothing else
//   Synthetic Kit           snapshot 1.0 → 1.1 (another snapshot id and
//                           entry), its "Send Notice" step "Format" renamed
//                           "Format Text"
// Every other object keeps its versionId.

import JSZip from 'jszip';
import {
  BPD_ID,
  DISCOUNT_SERVICE_ID,
  ENV_SET_ID,
  KIT_ENTRY,
  KIT_SNAPSHOT_ID,
  NOTIFY_SERVICE_ID,
  PARCEL_BO_ID,
  PRICE_SERVICE_ID,
  ROUTE_SERVICE_ID,
  SEND_NOTICE_ID,
  SHIPPING_EPV_ID,
  syntheticKitBytes,
  syntheticTwxBytes,
  TRACK_BPD_ID,
} from 'twx-kit/testing';

export const SCORE_SERVICE_ID = '1.00000000-0000-4000-8000-0000000000e1';
export const KIT_SNAPSHOT_V2 = '2064.00000000-0000-4000-8000-0000000000a9';
export const KIT_ENTRY_V2 = `toolkits/${KIT_SNAPSHOT_V2}.zip`;
export { BPD_ID, DISCOUNT_SERVICE_ID, ENV_SET_ID, NOTIFY_SERVICE_ID, PARCEL_BO_ID, PRICE_SERVICE_ID, ROUTE_SERVICE_ID, SHIPPING_EPV_ID, TRACK_BPD_ID };

/** Objects the head gives a new versionId. */
const CHANGED = [BPD_ID, PRICE_SERVICE_ID, ROUTE_SERVICE_ID, PARCEL_BO_ID, SHIPPING_EPV_ID, ENV_SET_ID, TRACK_BPD_ID, DISCOUNT_SERVICE_ID];

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescapeXml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

function replaceOnce(text: string, from: string | RegExp, to: string): string {
  const out = text.replace(from, to);
  if (out === text) throw new Error(`syntheticPair: edit not applied (${String(from)})`);
  return out;
}

/** Edits the escaped BPMN2 model of a BPD object. */
function editBpmn2(objectXml: string, edit: (bpmn2: string) => string): string {
  const m = /<bpmn2Data>([\s\S]*?)<\/bpmn2Data>/.exec(objectXml);
  if (!m) throw new Error('syntheticPair: no bpmn2Data');
  return objectXml.replace(m[0], `<bpmn2Data>${escapeXml(edit(unescapeXml(m[1])))}</bpmn2Data>`);
}

/** Gives every object of package.xml a versionId: `v1`, or `v2` for those in `changed`. */
function withVersionIds(packageXml: string, changed: readonly string[]): string {
  return packageXml.replace(/<object id="([^"]+)"/g, (_all, id: string) => `<object id="${id}" versionId="${changed.includes(id) ? 'v2' : 'v1'}"`);
}

const SCORE_SERVICE = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${SCORE_SERVICE_ID}" name="Score Order">
    <processType>12</processType>
    <processParameter name="amount"><processParameterId>2055.score-amount</processParameterId><parameterType>1</parameterType><classId>12.536b2aa5-a30f-4eca-87fa-3a28066753ee</classId><isArrayOf>false</isArrayOf><seq>1</seq></processParameter>
    <bpmn2Model>
      <ns3:definitions xmlns:ns3="http://www.omg.org/spec/BPMN/20100524/MODEL">
        <ns3:process id="score">
          <ns3:ioSpecification><ns3:dataInput id="2055.score-amount" name="amount" itemSubjectRef="itm.12.536b2aa5-a30f-4eca-87fa-3a28066753ee"/></ns3:ioSpecification>
          <ns3:startEvent id="score:start" name="Start"/>
          <ns3:scriptTask id="score:compute" name="Compute Score" scriptFormat="text/x-javascript">
            <ns3:script>var score = tw.local.amount / 10;
if (score &gt; 5) {
	score = 5;
}</ns3:script>
          </ns3:scriptTask>
          <ns3:endEvent id="score:end" name="End"/>
          <ns3:sequenceFlow id="score:f1" sourceRef="score:start" targetRef="score:compute"/>
          <ns3:sequenceFlow id="score:f2" sourceRef="score:compute" targetRef="score:end"/>
        </ns3:process>
      </ns3:definitions>
    </bpmn2Model>
  </process>
</teamworks>`;

async function edit(zip: JSZip, entry: string, fn: (text: string) => string): Promise<void> {
  const file = zip.file(entry);
  if (!file) throw new Error(`syntheticPair: no ${entry}`);
  zip.file(entry, fn(await file.async('string')));
}

/** Synthetic Kit at snapshot 1.1: "Send Notice"'s step "Format" renamed. */
async function kitV2(): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(await syntheticKitBytes());
  await edit(zip, 'META-INF/package.xml', (x) => replaceOnce(x, `<snapshot id="${KIT_SNAPSHOT_ID}" name="1.0"/>`, `<snapshot id="${KIT_SNAPSHOT_V2}" name="1.1"/>`));
  await edit(zip, `objects/${SEND_NOTICE_ID}.xml`, (x) => replaceOnce(x, 'name="Format"', 'name="Format Text"'));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export interface SyntheticPair {
  base: Uint8Array;
  head: Uint8Array;
}

/** The base and the head (see the header). */
export async function syntheticPair(): Promise<SyntheticPair> {
  const original = await syntheticTwxBytes({ extended: true, toolkits: true });

  const baseZip = await JSZip.loadAsync(original);
  await edit(baseZip, 'META-INF/package.xml', (x) => withVersionIds(x, []));
  const base = await baseZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });

  const zip = await JSZip.loadAsync(original);
  await edit(zip, 'META-INF/package.xml', (x) => {
    let out = withVersionIds(x, CHANGED);
    out = replaceOnce(out, '\n  </objects>', `\n    <object id="${SCORE_SERVICE_ID}" versionId="v1" name="Score Order" type="process"/>\n  </objects>`);
    out = replaceOnce(out, new RegExp(`\\s*<object id="${NOTIFY_SERVICE_ID.replace(/\./g, '\\.')}"[^>]*/>`), '');
    out = replaceOnce(out, `<snapshot id="${KIT_SNAPSHOT_ID}" name="1.0"/>`, `<snapshot id="${KIT_SNAPSHOT_V2}" name="1.1"/>`);
    return out;
  });
  zip.file(`objects/${SCORE_SERVICE_ID}.xml`, SCORE_SERVICE);
  zip.remove(`objects/${NOTIFY_SERVICE_ID}.xml`);
  zip.remove(KIT_ENTRY);
  zip.file(KIT_ENTRY_V2, await kitV2());

  await edit(zip, `objects/${BPD_ID}.xml`, (xml) => {
    let out = editBpmn2(xml, (b) => {
      let m = b;
      // A new activity calling the new service, with two new flows.
      m = replaceOnce(m, '<bpmn:flowNodeRef>node:review</bpmn:flowNodeRef>', '<bpmn:flowNodeRef>node:review</bpmn:flowNodeRef><bpmn:flowNodeRef>node:score</bpmn:flowNodeRef>');
      m = replaceOnce(
        m,
        '    <bpmn:exclusiveGateway',
        `    <bpmn:callActivity id="node:score" name="Score" calledElement="${SCORE_SERVICE_ID}"><bpmn:extensionElements><nodeVisualInfo x="300" y="140" width="95" height="70"/><activityType>ServiceTask</activityType></bpmn:extensionElements>
      <bpmn:dataInputAssociation><bpmn:targetRef>2055.score-amount</bpmn:targetRef><bpmn:assignment><bpmn:from>tw.local.total</bpmn:from><bpmn:to>tw.inputs.amount</bpmn:to></bpmn:assignment></bpmn:dataInputAssociation>
    </bpmn:callActivity>
    <bpmn:sequenceFlow id="flow:score-in" sourceRef="node:review" targetRef="node:score"/>
    <bpmn:sequenceFlow id="flow:score-out" sourceRef="node:score" targetRef="node:gateway"/>
    <bpmn:exclusiveGateway`,
      );
      // Review Order calls another service.
      m = replaceOnce(m, `name="Review Order" calledElement="${PRICE_SERVICE_ID}"`, `name="Review Order" calledElement="${ROUTE_SERVICE_ID}"`);
      // Rejected deleted, with its flow and the gateway's default.
      m = replaceOnce(m, '<bpmn:flowNodeRef>node:rejected</bpmn:flowNodeRef>', '');
      m = replaceOnce(m, /\s*<bpmn:endEvent id="node:rejected"[^\n]*<\/bpmn:endEvent>/, '');
      m = replaceOnce(m, /\s*<bpmn:sequenceFlow id="flow:rejected"[^\n]*<\/bpmn:sequenceFlow>/, '');
      m = replaceOnce(m, ' default="flow:rejected"', '');
      // Done renamed, same id.
      m = replaceOnce(m, 'id="node:done" name="Done"', 'id="node:done" name="Completed"');
      // Approved? gets another id, same name.
      m = m.replaceAll('node:gateway', 'node:approval');
      // Start moved.
      m = replaceOnce(m, '<nodeVisualInfo x="60" y="80" width="24" height="24"/>', '<nodeVisualInfo x="90" y="80" width="24" height="24"/>');
      return m;
    });
    out = replaceOnce(out, /\s*<flowObject id="node:rejected">.*?<\/flowObject>/, '');
    out = out.replaceAll('node:gateway', 'node:approval');
    out = replaceOnce(out, '<flowObject id="node:start"><position><location x="60" y="80"/>', '<flowObject id="node:start"><position><location x="90" y="80"/>');
    return out;
  });
  await edit(zip, `objects/${PRICE_SERVICE_ID}.xml`, (x) =>
    replaceOnce(x, '<ns3:script>tw.local.total = tw.local.amount * 1.2;</ns3:script>', '<ns3:script>var rate = 1.25;\ntw.local.total = tw.local.amount * rate;</ns3:script>'),
  );
  await edit(zip, `objects/${ROUTE_SERVICE_ID}.xml`, (x) => replaceOnce(x, '<ns3:from>""10""</ns3:from>', '<ns3:from>""20""</ns3:from>'));
  await edit(zip, `objects/${PARCEL_BO_ID}.xml`, (x) =>
    replaceOnce(
      x,
      '    </definition>',
      '      <property><name>insured</name><classRef>/12.83ff975e-8dbc-42e5-b738-fa8bc08274a2</classRef><arrayProperty>false</arrayProperty><propertyRequired>false</propertyRequired><propertyHidden>false</propertyHidden></property>\n    </definition>',
    ),
  );
  await edit(zip, `objects/${SHIPPING_EPV_ID}.xml`, (x) => replaceOnce(x, '<defaultValue>10</defaultValue>', '<defaultValue>12</defaultValue>'));
  await edit(zip, `objects/${ENV_SET_ID}.xml`, (x) =>
    replaceOnce(replaceOnce(x, '<defaultValue>3</defaultValue>', '<defaultValue>5</defaultValue>'), 'https://example.com</value>', 'https://www.example.com</value>'),
  );
  await edit(zip, `objects/${TRACK_BPD_ID}.xml`, (x) => replaceOnce(x, '<location x="260" y="100"/>', '<location x="280" y="120"/>'));
  const head = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return { base, head };
}
