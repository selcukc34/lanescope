// A small TWX export built in memory, so the TWX readers (and their
// consumers' tests, through the subpath twx-kit/testing) run without real
// exports: CI has none. The XML is written by hand in the shape the readers
// expect; it holds no content from a real export or an IBM toolkit.
//
//   BPD "Synthetic Order"   lanes Customer (height 200) and System (height 160)
//     Customer: Start -> Review Order (system task calling "Price Order")
//     System:   Review Order -> Approved? -> Done | Rejected
//   service flow "Price Order"   Start -> Compute Total (script)
//                                -> Call Discount (calls "Apply Discount")
//                                -> Has Total? -> Priced | Unpriced
//   service flow "Apply Discount"   Start -> End
//
// With `subProcess`, the BPD also holds, in the System lane:
//   sub-process "Check Stock" between Review Order and Approved?
//     Check Start -> Count Items (boundary timer "Timeout") -> Reserve Items -> Check End
//     sub-process "Reserve Items": Reserve Start -> Reserve End
//   event sub-process "On Error": Error Start -> Error End
// BAW keeps the diagram of a sub-process as an object of its own
// (25.<sub-process id>, with parentBpdId), with lanes of its own; Check Stock
// has one with two lanes (Warehouse: Check Start, Count Items; Shipping:
// Reserve Items, Check End), On Error one with All Users and an empty lane
// Escalation, Reserve Items none (its nodes have no lane and no positions).
//
// With `extended`, the export also holds objects no BPD calls, for the raw
// model readers:
//   service flow "Route Shipment"   Start -> Pick Zone (script, pre/post
//     scripts) -> Heavy? (conditions tested in classic seq order) ->
//     Call Price (mappings: a literal, an output, an unknown parameter; an
//     error boundary; a post script only the classic model holds) |
//     Book Carrier (an integration step) -> Shipped | Failed (error end).
//     Also: a child element and a container element the reader does not know,
//     classic parameters and variables with defaults, an EPV link.
//   client-side human service "Edit Shipment"   Start -> Prepare (client-side
//     script) -> Shipment Form (coach: controls, a button's boundary event)
//     -> Done; Stay (stay on page)
//   external service "Carrier API"   operation "book" with its business signature
//   BPD "Track Shipment"   user task settings, pre/post assignments (also
//     classic only), an activity condition, loops (also classic only), UCA
//     message events, a correlator input, an EPV link (see TRACK_BPMN2)
//   business object "Parcel", EPV "Shipping Settings", an environment
//     variable set, UCAs "On Carrier Update" (message) and "Nightly Check"
//     (scheduled), participant "Clerks" (a kind the model does not read)
//
// With `toolkits`, the export depends on toolkit "Synthetic Kit" (SYNKIT)
// and packs it with the toolkit it depends on, "Synthetic Base" (SYNBASE):
//   app service flow "Notify Customer"   Start -> Send (calls "<kit prefix>/Send
//     Notice") -> Lost (calls "<kit prefix>/…" that no toolkit holds) -> End
//   kit service flow "Send Notice"   Start -> Format (calls "/<id>": the kit's
//     own "Format Notice", whose id is the app's "Apply Discount" id) -> End
//   kit service flow "Format Notice"   Start -> Log (calls "<base prefix>/Write Log") -> End
//   kit BPD "Escalate Order"   lane Kit Users: Start -> Notify (calls "/Send Notice") -> End
//   base service flow "Write Log"   Start -> End
//
// With `scripting`, the export also holds the objects tw-mock runs scripts
// on: a service flow, a BPD, a business object, an EPV, an environment
// variable set and two services with the same name (see "Scripting objects");
// with `toolkits` too, Synthetic Kit also holds a business object "Notice",
// an EPV "KitSettings", an environment variable KIT_URL and a service flow
// "Format Label" whose script is not ES5.
//
// With `characterReferences`, the export also holds service flow "Format
// Address", written as BAW writes text with CRs: each CR of its script,
// condition and documentation is a character reference (&#xD; or &#13;),
// and its script holds the text "&#13;" and "&amp;" written once escaped
// (see "Character reference objects").
//
// With `scenarios`, the export also holds service flow "Quote Order", whose
// scripts throw a BPM error, call a service by name and read the time (see
// "Scenario objects").
//
// With `usability`, the export also holds service flow "Send Digest", with an
// empty script task and a script that uses listLength on a JavaScript array
// (see "Usability objects").
//
// With `dataFlow`, the export also holds service flow "Data Flow Order", whose
// scripts and nested call pass a value on, and its callee "Book Round"
// (see "Data flow objects"); `dataFlow: 'changed'` is the same export with
// its first script computing another value, `dataFlow: 'text'` with it
// writing text instead of a number.
//
// With `generated`, the export also holds objects BAW generates and names
// after their own id (package.xml and the object XML name them so):
//   BPD "Handle Returns"   Start -> Approve Return -> Second Look -> End;
//     both activities are inline user tasks with the same generated
//     client-side human service (name = its id)
//   a generated client-side human service nothing calls (name = its id)
//   UCA "Return Arrived" with the service BAW made for it (undercover agent
//     service, processType 9), named with a shortened copy of its id

import JSZip from 'jszip';
import { readTwxArchive, type TwxArchiveContent } from '../twxReader';
import { openTwx, type TwxFile } from '../twxFile';

export const SYNTHETIC_FILE = 'synthetic.twx';
export const BPD_ID = '25.00000000-0000-4000-8000-000000000001';
export const PRICE_SERVICE_ID = '1.00000000-0000-4000-8000-000000000002';
export const DISCOUNT_SERVICE_ID = '1.00000000-0000-4000-8000-000000000003';
/** System Data Decimal, which the export does not pack. */
const DECIMAL = '12.536b2aa5-a30f-4eca-87fa-3a28066753ee';

/** Escapes text content (BAW leaves quotes as they are in element text). */
const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const PACKAGE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<p:package buildVersion="8.6.6" fixPack="0" xmlns:p="http://example.com/synthetic/package">
  <target>
    <project id="2066.syn" name="Synthetic App" shortName="SYN" isToolkit="false" isSystem="false"/>
    <branch id="2063.syn" name="Main"/>
    <snapshot id="2064.syn" name="1.0"/>
  </target>
  <dependencies/>
  <objects>
    <object id="${BPD_ID}" name="Synthetic Order" type="bpd"/>
    <object id="${PRICE_SERVICE_ID}" name="Price Order" type="process"/>
    <object id="${DISCOUNT_SERVICE_ID}" name="Apply Discount" type="process"/>
  </objects>
</p:package>`;

const vis = (x: number, y: number, width: number, height: number) =>
  `<extensionElements><nodeVisualInfo x="${x}" y="${y}" width="${width}" height="${height}"/></extensionElements>`;
const ports = (source: string, target: string) =>
  `<extensionElements><linkVisualInfo><sourcePortLocation>${source}</sourcePortLocation><targetPortLocation>${target}</targetPortLocation></linkVisualInfo></extensionElements>`;

/** The BPMN2 model of the BPD; positions are relative to the lane. */
const BPD_BPMN2 = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs">
  <bpmn:process id="${BPD_ID}" name="Synthetic Order">
    <bpmn:documentation>Reviews an order and approves or rejects it.</bpmn:documentation>
    <bpmn:laneSet id="laneSet">
      <bpmn:lane id="lane:customer" name="Customer">
        <bpmn:flowNodeRef>node:start</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>node:review</bpmn:flowNodeRef>
        ${vis(0, 0, 900, 200)}
      </bpmn:lane>
      <bpmn:lane id="lane:system" name="System">
        <bpmn:flowNodeRef>node:gateway</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>node:done</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>node:rejected</bpmn:flowNodeRef>
        ${vis(0, 200, 900, 160)}
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="node:start" name="Start">${vis(60, 80, 24, 24)}</bpmn:startEvent>
    <bpmn:callActivity id="node:review" name="Review Order" calledElement="${PRICE_SERVICE_ID}">
      <bpmn:extensionElements>
        <nodeVisualInfo x="180" y="60" width="95" height="70"/>
        <activityType>ServiceTask</activityType>
      </bpmn:extensionElements>
    </bpmn:callActivity>
    <bpmn:exclusiveGateway id="node:gateway" name="Approved?" default="flow:rejected">${vis(400, 60, 32, 32)}</bpmn:exclusiveGateway>
    <bpmn:endEvent id="node:done" name="Done">${vis(560, 20, 24, 24)}</bpmn:endEvent>
    <bpmn:endEvent id="node:rejected" name="Rejected">${vis(560, 100, 24, 24)}</bpmn:endEvent>
    <bpmn:sequenceFlow id="flow:start" sourceRef="node:start" targetRef="node:review">${ports('rightCenter', 'leftCenter')}</bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="flow:review" sourceRef="node:review" targetRef="node:gateway">${ports('bottomCenter', 'topCenter')}</bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="flow:done" name="yes" sourceRef="node:gateway" targetRef="node:done">
      ${ports('rightCenter', 'leftCenter')}
      <bpmn:conditionExpression>tw.local.approved == true</bpmn:conditionExpression>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="flow:rejected" name="no" sourceRef="node:gateway" targetRef="node:rejected">${ports('bottomCenter', 'leftCenter')}</bpmn:sequenceFlow>
  </bpmn:process>
</bpmn:definitions>`;

const flowObject = (id: string, x: number, y: number) =>
  `<flowObject id="${id}"><position><location x="${x}" y="${y}"/></position></flowObject>`;

/** The BPD object: the escaped BPMN2 model and the classic model (lanes, heights, positions). */
const BPD_OBJECT = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <bpd id="${BPD_ID}" name="Synthetic Order">
    <bpmn2Data>${escapeXml(BPD_BPMN2)}</bpmn2Data>
    <BusinessProcessDiagram id="diagram">
      <pool id="pool">
        <name>Pool</name>
        <dimension><size w="900" h="360"/></dimension>
        <lane id="lane:customer">
          <name>Customer</name>
          <height>200</height>
          ${flowObject('node:start', 60, 80)}
          ${flowObject('node:review', 180, 60)}
        </lane>
        <lane id="lane:system">
          <name>System</name>
          <height>160</height>
          ${flowObject('node:gateway', 400, 60)}
          ${flowObject('node:done', 560, 20)}
          ${flowObject('node:rejected', 560, 100)}
        </lane>
      </pool>
    </BusinessProcessDiagram>
  </bpd>
</teamworks>`;

const parameter = (id: string, name: string, type: 1 | 2, seq: number) =>
  `<processParameter name="${name}"><processParameterId>${id}</processParameterId><parameterType>${type}</parameterType><classId>${DECIMAL}</classId><isArrayOf>false</isArrayOf><seq>${seq}</seq></processParameter>`;

/** A service flow with a script, a call and a gateway; positions are absolute. */
const PRICE_SERVICE = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${PRICE_SERVICE_ID}" name="Price Order">
    <processType>12</processType>
    ${parameter('2055.amount', 'amount', 1, 1)}
    ${parameter('2055.total', 'total', 2, 2)}
    <bpmn2Model>
      <ns3:definitions xmlns:ns3="http://www.omg.org/spec/BPMN/20100524/MODEL">
        <ns3:process id="price">
          <ns3:dataObject id="var:discount" name="discount" itemSubjectRef="${DECIMAL}"/>
          <ns3:startEvent id="svc:start" name="Start">${vis(40, 100, 24, 24)}</ns3:startEvent>
          <ns3:scriptTask id="svc:script" name="Compute Total" scriptFormat="text/x-javascript">
            ${vis(120, 80, 95, 70)}
            <ns3:script>tw.local.total = tw.local.amount * 1.2;</ns3:script>
          </ns3:scriptTask>
          <ns3:callActivity id="svc:call" name="Call Discount" calledElement="${DISCOUNT_SERVICE_ID}">
            <ns3:extensionElements>
              <nodeVisualInfo x="270" y="80" width="95" height="70"/>
              <activityType>CalledProcess</activityType>
            </ns3:extensionElements>
          </ns3:callActivity>
          <ns3:exclusiveGateway id="svc:gateway" name="Has Total?" default="svc:flow:unpriced">${vis(420, 99, 32, 32)}</ns3:exclusiveGateway>
          <ns3:endEvent id="svc:priced" name="Priced">${vis(520, 50, 24, 24)}</ns3:endEvent>
          <ns3:endEvent id="svc:unpriced" name="Unpriced">${vis(520, 150, 24, 24)}</ns3:endEvent>
          <ns3:sequenceFlow id="svc:flow:start" sourceRef="svc:start" targetRef="svc:script"/>
          <ns3:sequenceFlow id="svc:flow:script" sourceRef="svc:script" targetRef="svc:call"/>
          <ns3:sequenceFlow id="svc:flow:call" sourceRef="svc:call" targetRef="svc:gateway"/>
          <ns3:sequenceFlow id="svc:flow:priced" sourceRef="svc:gateway" targetRef="svc:priced">
            <ns3:conditionExpression>tw.local.total\t&gt;\t0</ns3:conditionExpression>
          </ns3:sequenceFlow>
          <ns3:sequenceFlow id="svc:flow:unpriced" sourceRef="svc:gateway" targetRef="svc:unpriced"/>
        </ns3:process>
      </ns3:definitions>
    </bpmn2Model>
  </process>
</teamworks>`;

/** The service that "Call Discount" calls: positions from the classic model only. */
const DISCOUNT_SERVICE = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${DISCOUNT_SERVICE_ID}" name="Apply Discount">
    <processType>12</processType>
    <startPoint><layoutData x="40" y="60"/></startPoint>
    <item><processItemId>2025.disc:end</processItemId><layoutData x="200" y="60"/></item>
    <bpmn2Model>
      <definitions>
        <process id="discount">
          <startEvent id="disc:start" name="Start"/>
          <endEvent id="disc:end" name="End"/>
          <sequenceFlow id="disc:flow" sourceRef="disc:start" targetRef="disc:end"/>
        </process>
      </definitions>
    </bpmn2Model>
  </process>
</teamworks>`;

/** Ids of the sub-processes of the `subProcess` variant (UUIDs, as BAW writes them). */
export const CHECK_STOCK_ID = '00000000-0000-4000-8000-0000000000c1';
export const ON_ERROR_ID = '00000000-0000-4000-8000-0000000000c2';

const SUB_PROCESSES_BPMN2 = `
    <bpmn:subProcess id="${CHECK_STOCK_ID}" name="Check Stock">
      ${vis(480, 50, 95, 70)}
      <bpmn:startEvent id="node:check-start" name="Check Start">${vis(25, 80, 24, 24)}</bpmn:startEvent>
      <bpmn:scriptTask id="node:count" name="Count Items">
        ${vis(150, 57, 95, 70)}
        <bpmn:script>tw.local.count = 1;</bpmn:script>
      </bpmn:scriptTask>
      <bpmn:boundaryEvent id="node:timeout" name="Timeout" attachedToRef="node:count">${vis(200, 110, 24, 24)}</bpmn:boundaryEvent>
      <bpmn:subProcess id="node:reserve" name="Reserve Items">
        ${vis(320, 57, 95, 70)}
        <bpmn:startEvent id="node:reserve-start" name="Reserve Start"/>
        <bpmn:endEvent id="node:reserve-end" name="Reserve End"/>
        <bpmn:sequenceFlow id="flow:reserve" sourceRef="node:reserve-start" targetRef="node:reserve-end"/>
      </bpmn:subProcess>
      <bpmn:endEvent id="node:check-end" name="Check End">${vis(500, 80, 24, 24)}</bpmn:endEvent>
      <bpmn:sequenceFlow id="flow:check-1" sourceRef="node:check-start" targetRef="node:count"/>
      <bpmn:sequenceFlow id="flow:check-2" sourceRef="node:count" targetRef="node:reserve"/>
      <bpmn:sequenceFlow id="flow:check-3" sourceRef="node:reserve" targetRef="node:check-end"/>
    </bpmn:subProcess>
    <bpmn:sequenceFlow id="flow:check" sourceRef="${CHECK_STOCK_ID}" targetRef="node:gateway"/>
    <bpmn:subProcess id="${ON_ERROR_ID}" name="On Error" triggeredByEvent="true">
      ${vis(700, 20, 95, 70)}
      <bpmn:startEvent id="node:error-start" name="Error Start">${vis(25, 80, 24, 24)}</bpmn:startEvent>
      <bpmn:endEvent id="node:error-end" name="Error End">${vis(300, 80, 24, 24)}</bpmn:endEvent>
      <bpmn:sequenceFlow id="flow:error" sourceRef="node:error-start" targetRef="node:error-end"/>
    </bpmn:subProcess>`;

/** A lane of a sub-process diagram object; locations are relative to the lane. */
interface SubLane {
  id: string;
  name: string;
  height: number;
  flowObjects: string;
}

/** The diagram object BAW keeps for a sub-process: one pool, its lanes, the nodes directly inside. */
const subProcessObject = (id: string, name: string, lanes: SubLane[]) => `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <bpd id="25.${id}" name="Synthetic Order_${name}">
    <bpmn2Data isNull="true"/>
    <parentBpdId>${BPD_ID}</parentBpdId>
    <BusinessProcessDiagram id="diagram-${id}">
      <pool id="pool-${id}">
        <name>Pool</name>
        <dimension><size w="3000" h="${lanes.reduce((h, l) => h + l.height, 0)}"/></dimension>
        ${lanes
          .map(
            (l) => `<lane id="${l.id}">
          <name>${l.name}</name>
          <height>${l.height}</height>
          ${l.flowObjects}
        </lane>`,
          )
          .join('\n        ')}
      </pool>
    </BusinessProcessDiagram>
  </bpd>
</teamworks>`;

/** Lane ids of the sub-process diagrams. */
export const SUB_LANE_IDS = {
  warehouse: 'sublane:warehouse',
  shipping: 'sublane:shipping',
  allUsers: 'sublane:all-users',
  escalation: 'sublane:escalation',
} as const;

const CHECK_STOCK_OBJECT = subProcessObject(CHECK_STOCK_ID, 'Check Stock', [
  {
    id: SUB_LANE_IDS.warehouse,
    name: 'Warehouse',
    height: 150,
    flowObjects: `${flowObject('node:check-start', 25, 80)}
          <flowObject id="node:count"><position><location x="150" y="57"/></position><attachedEvent id="node:timeout"/></flowObject>`,
  },
  {
    id: SUB_LANE_IDS.shipping,
    name: 'Shipping',
    height: 120,
    flowObjects: `${flowObject('node:reserve', 320, 25)}
          ${flowObject('node:check-end', 500, 48)}`,
  },
]);

const ON_ERROR_OBJECT = subProcessObject(ON_ERROR_ID, 'On Error', [
  {
    id: SUB_LANE_IDS.allUsers,
    name: 'All Users',
    height: 200,
    flowObjects: `${flowObject('node:error-start', 25, 80)}
          ${flowObject('node:error-end', 300, 80)}`,
  },
  { id: SUB_LANE_IDS.escalation, name: 'Escalation', height: 100, flowObjects: '' },
]);

/** The BPD with the sub-processes: Check Stock goes between Review Order and Approved?. */
function withSubProcesses(bpdObject: string): string {
  const bpmn2 = BPD_BPMN2.replace('sourceRef="node:review" targetRef="node:gateway"', `sourceRef="node:review" targetRef="${CHECK_STOCK_ID}"`)
    .replace('<bpmn:flowNodeRef>node:gateway</bpmn:flowNodeRef>', `<bpmn:flowNodeRef>${CHECK_STOCK_ID}</bpmn:flowNodeRef><bpmn:flowNodeRef>${ON_ERROR_ID}</bpmn:flowNodeRef><bpmn:flowNodeRef>node:gateway</bpmn:flowNodeRef>`)
    .replace('  </bpmn:process>', `${SUB_PROCESSES_BPMN2}\n  </bpmn:process>`);
  return bpdObject
    .replace(escapeXml(BPD_BPMN2), escapeXml(bpmn2))
    .replace(`${flowObject('node:gateway', 400, 60)}`, `${flowObject(CHECK_STOCK_ID, 480, 50)}${flowObject(ON_ERROR_ID, 700, 20)}${flowObject('node:gateway', 400, 60)}`);
}

// ---------------------------------------------------------------------------
// The `extended` objects

export const ROUTE_SERVICE_ID = '1.00000000-0000-4000-8000-000000000004';
export const EDIT_SERVICE_ID = '1.00000000-0000-4000-8000-000000000005';
export const CARRIER_SERVICE_ID = '1.00000000-0000-4000-8000-000000000006';
/** The EPV "Route Shipment" links to (not in the export). */
export const ROUTE_EPV_ID = '21.00000000-0000-4000-8000-000000000007';
/** A coach view of a toolkit (not in the export). */
const TEXT_VIEW = '/64.00000000-0000-4000-8000-000000000008';
/** System Data String. */
const STRING = '12.db884a3c-c533-44b7-bb2d-47bec8ad4022';

const EXTENDED_OBJECTS = `
    <object id="${ROUTE_SERVICE_ID}" name="Route Shipment" type="process"/>
    <object id="${EDIT_SERVICE_ID}" name="Edit Shipment" type="process"/>
    <object id="${CARRIER_SERVICE_ID}" name="Carrier API" type="process"/>`;

const classicParameter = (id: string, name: string, type: 1 | 2, seq: number, def?: string) =>
  `<processParameter name="${name}"><processParameterId>${id}</processParameterId><parameterType>${type}</parameterType><classId>${DECIMAL}</classId><isArrayOf>false</isArrayOf><seq>${seq}</seq>` +
  (def === undefined ? '<hasDefault>false</hasDefault>' : `<hasDefault>true</hasDefault><defaultValue>${def}</defaultValue>`) +
  '</processParameter>';

/** A service flow with every step form the service reader knows, and a few it does not. */
const ROUTE_SERVICE = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${ROUTE_SERVICE_ID}" name="Route Shipment">
    <processType>12</processType>
    <description>&lt;p&gt;Chooses a carrier.&lt;/p&gt;</description>
    ${classicParameter('2055.weight', 'weight', 1, 2, '0')}
    ${classicParameter('2055.express', 'express', 1, 1)}
    ${classicParameter('2055.carrier', 'carrier', 2, 3)}
    <processVariable name="zone"><processVariableId>2056.zone</processVariableId><hasDefault>true</hasDefault><defaultValue>"north"</defaultValue><isTransient>true</isTransient></processVariable>
    <EPV_PROCESS_LINK><epvId>/${ROUTE_EPV_ID}</epvId></EPV_PROCESS_LINK>
    <startPoint><layoutData x="10" y="90"/></startPoint>
    <item><processItemId>2025.route:pick</processItemId><layoutData x="100" y="70"/></item>
    <item>
      <processItemId>2025.route:call</processItemId>
      <processPrePosts><location>2</location><script>tw.local.priced = true;</script></processPrePosts>
    </item>
    <item>
      <processItemId>2025.route:heavy</processItemId>
      <TWComponent>
        <SwitchCondition><seq>2</seq><endStateId>guid:light</endStateId><condition>tw.local.weight &lt;= 10</condition></SwitchCondition>
        <SwitchCondition><seq>1</seq><endStateId>guid:heavy</endStateId><condition>tw.local.weight &gt; 10</condition></SwitchCondition>
      </TWComponent>
    </item>
    <link><processLinkId>2027.route:flow:heavy</processLinkId><endStateId>guid:heavy</endStateId></link>
    <link><processLinkId>2027.route:flow:light</processLinkId><endStateId>guid:light</endStateId></link>
    <bpmn2Model>
      <ns3:definitions xmlns:ns3="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:ext="http://example.com/synthetic/ext">
        <ns3:process id="route">
          <ns3:documentation>&lt;p&gt;Routes a shipment.&lt;/p&gt;</ns3:documentation>
          <ns3:ioSpecification>
            <ns3:dataInput id="2055.express" name="express" itemSubjectRef="itm.${STRING}"/>
            <ns3:dataInput id="2055.weight" name="weight" itemSubjectRef="itm.${DECIMAL}"/>
            <ns3:dataOutput id="2055.carrier" name="carrier" itemSubjectRef="itm.${STRING}"/>
          </ns3:ioSpecification>
          <ns3:dataObject id="2056.zone" name="zone" itemSubjectRef="itm.${STRING}">
            <ns3:extensionElements><ext:defaultValue useDefault="true">"north"</ext:defaultValue></ns3:extensionElements>
          </ns3:dataObject>
          <ns3:property id="route:property" name="future"/>
          <ns3:startEvent id="route:start" name="Start"/>
          <ns3:scriptTask id="route:pick" name="Pick Zone" scriptFormat="text/x-javascript">
            <ns3:extensionElements>
              <ext:preAssignmentScript>tw.local.zone = null;</ext:preAssignmentScript>
              <ext:postAssignmentScript>log.info(tw.local.zone);</ext:postAssignmentScript>
              <ext:futureSetting>on</ext:futureSetting>
            </ns3:extensionElements>
            <ns3:script>if (tw.local.weight &gt; 10) {\r\n\ttw.local.zone = "south";\r\n}</ns3:script>
          </ns3:scriptTask>
          <ns3:exclusiveGateway id="route:heavy" name="Heavy?" default="route:flow:other"/>
          <ns3:callActivity id="route:call" name="Call Price" calledElement="${PRICE_SERVICE_ID}">
            <ns3:extensionElements><ext:activityType>CalledProcess</ext:activityType></ns3:extensionElements>
            <ns3:dataInputAssociation>
              <ns3:targetRef>2055.amount</ns3:targetRef>
              <ns3:assignment>
                <ns3:from>""10""</ns3:from>
                <ns3:to>tw.inputs.amount</ns3:to>
                <ns3:extensionElements><ext:mappingMode>literal</ext:mappingMode></ns3:extensionElements>
              </ns3:assignment>
            </ns3:dataInputAssociation>
            <ns3:dataInputAssociation>
              <ns3:targetRef>2055.gone</ns3:targetRef>
              <ns3:assignment><ns3:from>tw.local.weight * 2</ns3:from><ns3:to>tw.inputs.gone</ns3:to></ns3:assignment>
            </ns3:dataInputAssociation>
            <ns3:dataOutputAssociation>
              <ns3:sourceRef>2055.total</ns3:sourceRef>
              <ns3:assignment><ns3:from>tw.outputs.total</ns3:from><ns3:to evaluatesToTypeRef="${DECIMAL}">tw.local.price</ns3:to></ns3:assignment>
            </ns3:dataOutputAssociation>
          </ns3:callActivity>
          <ns3:boundaryEvent id="route:timeout" name="Price Error" attachedToRef="route:call" cancelActivity="true">
            <ns3:errorEventDefinition><ns3:extensionElements><ext:errorEventSettings><ext:catchAll>true</ext:catchAll></ext:errorEventSettings></ns3:extensionElements></ns3:errorEventDefinition>
          </ns3:boundaryEvent>
          <ns3:serviceTask id="route:book" name="Book Carrier" operationRef="carrier:op:book">
            <ns3:extensionElements>
              <ext:externalServiceRefPO>/${CARRIER_SERVICE_ID}</ext:externalServiceRefPO>
              <ext:externalServiceRef>carrier:service</ext:externalServiceRef>
            </ns3:extensionElements>
            <ns3:dataInputAssociation>
              <ns3:targetRef>carrier:in:weight</ns3:targetRef>
              <ns3:assignment><ns3:from>tw.local.weight</ns3:from><ns3:to>tw.inputs.weight</ns3:to></ns3:assignment>
            </ns3:dataInputAssociation>
          </ns3:serviceTask>
          <ns3:endEvent id="route:shipped" name="Shipped">
            <ns3:extensionElements><ext:endStateId>guid:shipped</ext:endStateId></ns3:extensionElements>
          </ns3:endEvent>
          <ns3:endEvent id="route:failed" name="Failed">
            <ns3:errorEventDefinition><ns3:extensionElements><ext:errorEventSettings><ext:errorCode>NO_CARRIER</ext:errorCode></ext:errorEventSettings></ns3:extensionElements></ns3:errorEventDefinition>
          </ns3:endEvent>
          <ns3:sequenceFlow id="route:flow:start" sourceRef="route:start" targetRef="route:pick"/>
          <ns3:sequenceFlow id="route:flow:pick" sourceRef="route:pick" targetRef="route:heavy"/>
          <ns3:sequenceFlow id="route:flow:light" name="light" sourceRef="route:heavy" targetRef="route:book">
            <ns3:conditionExpression type="text/x-javascript">tw.local.weight\t&lt;=\t10</ns3:conditionExpression>
          </ns3:sequenceFlow>
          <ns3:sequenceFlow id="route:flow:heavy" name="heavy" sourceRef="route:heavy" targetRef="route:call">
            <ns3:conditionExpression>tw.local.weight\t&gt;\t10</ns3:conditionExpression>
          </ns3:sequenceFlow>
          <ns3:sequenceFlow id="route:flow:other" sourceRef="route:heavy" targetRef="route:failed"/>
          <ns3:sequenceFlow id="route:flow:call" sourceRef="route:call" targetRef="route:shipped"/>
          <ns3:sequenceFlow id="route:flow:error" sourceRef="route:timeout" targetRef="route:failed"/>
          <ns3:sequenceFlow id="route:flow:book" sourceRef="route:book" targetRef="route:shipped"/>
        </ns3:process>
      </ns3:definitions>
    </bpmn2Model>
  </process>
</teamworks>`;

/** A client-side human service with a coach. */
const EDIT_SERVICE = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${EDIT_SERVICE_ID}" name="Edit Shipment">
    <processType>10</processType>
    <coachflow>
      <ns3:definitions xmlns:ns3="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:ext="http://example.com/synthetic/ext">
        <ns3:globalUserTask id="edit" name="Edit Shipment">
          <ns3:extensionElements>
            <ext:isShadow>false</ext:isShadow>
            <ext:userTaskImplementation id="edit:impl">
              <ns3:startEvent id="edit:start" name="Start"/>
              <ns3:scriptTask id="edit:prepare" name="Prepare" scriptFormat="text/x-javascript">
                <ns3:script>tw.local.note = "";</ns3:script>
              </ns3:scriptTask>
              <ext:formTask id="edit:form" name="Shipment Form">
                <ext:extensionElements><ext:validationStayOnPagePaths>okbutton</ext:validationStayOnPagePaths></ext:extensionElements>
                <ext:formDefinition>
                  <ext:coachDefinition>
                    <ext:layout>
                      <ext:layoutItem>
                        <ext:layoutItemId>Note1</ext:layoutItemId>
                        <ext:configData><ext:optionName>@label</ext:optionName><ext:value>Note</ext:value></ext:configData>
                        <ext:viewUUID>${TEXT_VIEW}</ext:viewUUID>
                        <ext:binding>tw.local.note</ext:binding>
                      </ext:layoutItem>
                      <ext:layoutItem>
                        <ext:layoutItemId>Section1</ext:layoutItemId>
                        <ext:contributions>
                          <ext:layoutItemId>okbutton</ext:layoutItemId>
                          <ext:configData><ext:optionName>@label</ext:optionName><ext:value>OK</ext:value></ext:configData>
                        </ext:contributions>
                      </ext:layoutItem>
                    </ext:layout>
                  </ext:coachDefinition>
                </ext:formDefinition>
              </ext:formTask>
              <ns3:intermediateThrowEvent id="edit:stay" name="Stay"><ext:stayOnPageEventDefinition/></ns3:intermediateThrowEvent>
              <ns3:endEvent id="edit:end" name="Done">
                <ns3:extensionElements><ext:navigationInstructions><ext:targetType>Default</ext:targetType></ext:navigationInstructions></ns3:extensionElements>
              </ns3:endEvent>
              <ns3:sequenceFlow id="edit:flow:start" sourceRef="edit:start" targetRef="edit:prepare"/>
              <ns3:sequenceFlow id="edit:flow:prepare" sourceRef="edit:prepare" targetRef="edit:form"/>
              <ns3:sequenceFlow id="edit:flow:ok" name="OK" sourceRef="edit:form" targetRef="edit:end">
                <ns3:extensionElements>
                  <ext:coachEventBinding id="binding:ok"><ext:coachEventPath>okbutton</ext:coachEventPath></ext:coachEventBinding>
                </ns3:extensionElements>
              </ns3:sequenceFlow>
            </ext:userTaskImplementation>
          </ns3:extensionElements>
          <ns3:ioSpecification>
            <ns3:dataOutput id="2055.note" name="note" itemSubjectRef="itm.${STRING}"/>
          </ns3:ioSpecification>
        </ns3:globalUserTask>
      </ns3:definitions>
    </coachflow>
  </process>
</teamworks>`;

/** An external service with one operation. */
const CARRIER_SERVICE = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${CARRIER_SERVICE_ID}" name="Carrier API">
    <processType>11</processType>
    <definitions>
      <interface id="carrier:service" name="Carrier API">
        <operation id="book" name="book">
          <extensionElements>
            <businessSignature>
              <input id="carrier:in:weight"><name>weight</name><isCollection>false</isCollection><typeRefPO>/${DECIMAL}</typeRefPO></input>
              <output id="carrier:out:code"><name>code</name><isCollection>false</isCollection><typeRefPO>/${STRING}</typeRefPO></output>
            </businessSignature>
          </extensionElements>
        </operation>
      </interface>
    </definitions>
  </process>
</teamworks>`;

export const TRACK_BPD_ID = '25.00000000-0000-4000-8000-000000000009';
export const PARCEL_BO_ID = '12.00000000-0000-4000-8000-00000000000a';
export const SHIPPING_EPV_ID = '21.00000000-0000-4000-8000-00000000000b';
export const ENV_SET_ID = '62.00000000-0000-4000-8000-00000000000c';
export const CARRIER_UCA_ID = '4.00000000-0000-4000-8000-00000000000d';
export const NIGHTLY_UCA_ID = '4.00000000-0000-4000-8000-00000000000e';
export const CLERKS_ID = '24.00000000-0000-4000-8000-00000000000f';

const EXTENDED_DATA_OBJECTS = `
    <object id="${TRACK_BPD_ID}" name="Track Shipment" type="bpd"/>
    <object id="${PARCEL_BO_ID}" name="Parcel" type="twClass"/>
    <object id="${SHIPPING_EPV_ID}" name="Shipping Settings" type="epv"/>
    <object id="${ENV_SET_ID}" name="Environment Variables" type="environmentVariableSet"/>
    <object id="${CARRIER_UCA_ID}" name="On Carrier Update" type="underCoverAgent"/>
    <object id="${NIGHTLY_UCA_ID}" name="Nightly Check" type="underCoverAgent"/>
    <object id="${CLERKS_ID}" name="Clerks" type="participant"/>`;

/** Ids inside "Track Shipment". */
export const TRACK_IDS = {
  clerkLane: 'track:lane:clerk',
  systemLane: 'track:lane:system',
  start: 'track:start',
  approve: 'track:approve',
  approveTimer: 'track:approve-timer',
  count: 'track:count',
  rate: 'track:rate',
  rateError: 'track:rate-error',
  notify: 'track:notify',
  wait: 'track:wait',
  tell: 'track:tell',
  end: 'track:end',
  order: '2007.track-order',
} as const;
const T = TRACK_IDS;

const flow = (id: string, source: string, target: string) => `<bpmn:sequenceFlow id="${id}" sourceRef="${source}" targetRef="${target}"/>`;
const assignmentXml = (tag: string, target: string, value: string) =>
  `<ext:${tag}><bpmn:from xsi:type="bpmn:tFormalExpression">${escapeXml(target)}</bpmn:from><bpmn:to xsi:type="bpmn:tFormalExpression">${escapeXml(value)}</bpmn:to></ext:${tag}>`;

/**
 * "Track Shipment": a BPD with the forms the BPD reader reads beyond the
 * diagram. Clerk lane (classic) and an empty System lane (BPMN2 laneSet
 * only). Start -> Approve Shipment (inline user task: settings, two
 * pre-assignments and a post-assignment, an enabled activity condition, a
 * non-interrupting repeating boundary timer) -> Count Parcels (script, a
 * standard loop in both models) -> Rate Parcels (calls "Route Shipment": a
 * multi-instance loop, pre-assignments only the classic model holds, an
 * error boundary) -> Notify (a multi-instance loop only the classic model
 * holds) -> Wait For Carrier (UCA message catch: correlation, an output
 * mapping) -> Tell Carrier (UCA message throw: an input mapping) -> End.
 */
const TRACK_BPMN2 = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:ext="http://example.com/synthetic/ext" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" id="track-defs">
  <bpmn:process id="${TRACK_BPD_ID}" name="Track Shipment">
    <bpmn:documentation>&lt;p&gt;Tracks a shipment.&lt;/p&gt;</bpmn:documentation>
    <bpmn:extensionElements><ext:bpdExtension instanceName="&quot;Track&quot;"/></bpmn:extensionElements>
    <bpmn:ioSpecification>
      <bpmn:extensionElements><ext:epvProcessLinks><ext:epvProcessLinkRef epvId="${SHIPPING_EPV_ID}"/></ext:epvProcessLinks></bpmn:extensionElements>
      <bpmn:dataInput id="${T.order}" name="orderId" itemSubjectRef="itm.${STRING}"/>
    </bpmn:ioSpecification>
    <bpmn:laneSet id="track:lanes">
      <bpmn:lane id="${T.clerkLane}" name="Clerk">
        <bpmn:flowNodeRef>${T.start}</bpmn:flowNodeRef>
        ${vis(0, 0, 1200, 300)}
      </bpmn:lane>
      <bpmn:lane id="${T.systemLane}" name="System">${vis(0, 300, 1200, 100)}</bpmn:lane>
    </bpmn:laneSet>
    <bpmn:dataObject id="track:var:status" name="status" itemSubjectRef="itm.${STRING}"/>
    <bpmn:dataObject id="track:var:parcels" name="parcels" itemSubjectRef="itm.${PARCEL_BO_ID}" isCollection="true"/>
    <bpmn:startEvent id="${T.start}" name="Start">
      <bpmn:extensionElements><ext:default>track:f1</ext:default></bpmn:extensionElements>
    </bpmn:startEvent>
    <bpmn:callActivity id="${T.approve}" name="Approve Shipment" calledElement="${EDIT_SERVICE_ID}">
      <bpmn:extensionElements>
        <ext:activityType>InlineUserTask</ext:activityType>
        <ext:activityExtension conditional="true" transactionalBehavior="NotSet"><ext:conditionScript>tw.local.status != "done"</ext:conditionScript></ext:activityExtension>
        <ext:userTaskSettings>
          <ext:activityPriority type="Priority"><ext:priority>High</ext:priority></ext:activityPriority>
          <ext:activityDueDate type="TimeCalculation"><ext:dueDate unit="Hours" timeOfDay="09:00">2</ext:dueDate></ext:activityDueDate>
          <ext:activityAssignmentType>Lane</ext:activityAssignmentType>
          <ext:subject>Approve &lt;#= tw.local.status #&gt;</ext:subject>
        </ext:userTaskSettings>
        ${assignmentXml('preAssignment', 'tw.local.status', '"open"')}
        ${assignmentXml('preAssignment', 'tw.local.count', '0')}
        ${assignmentXml('postAssignment', 'tw.local.status', '"approved"')}
      </bpmn:extensionElements>
      <ext:activityPerformer distribution="None" name="Lane"/>
    </bpmn:callActivity>
    <bpmn:boundaryEvent id="${T.approveTimer}" name="Remind" attachedToRef="${T.approve}" cancelActivity="false" parallelMultiple="true">
      <bpmn:timerEventDefinition>
        <bpmn:extensionElements><ext:timerEventSettings><ext:dateType>Now</ext:dateType><ext:relativeDirection>AfterStart</ext:relativeDirection><ext:relativeTime>30</ext:relativeTime><ext:relativeTimeResolution>Minutes</ext:relativeTimeResolution></ext:timerEventSettings></bpmn:extensionElements>
      </bpmn:timerEventDefinition>
    </bpmn:boundaryEvent>
    <bpmn:scriptTask id="${T.count}" name="Count Parcels" scriptFormat="text/x-javascript">
      <bpmn:extensionElements>
        <ext:loopSettings xsi:type="ext:tStandardLoopSettings" loopCondition="tw.local.count &lt; 3" loopMaximum="5"/>
      </bpmn:extensionElements>
      <bpmn:script>tw.local.count++;</bpmn:script>
    </bpmn:scriptTask>
    <bpmn:callActivity id="${T.rate}" name="Rate Parcels" calledElement="${ROUTE_SERVICE_ID}">
      <bpmn:extensionElements>
        <ext:activityType>CalledProcess</ext:activityType>
        <ext:loopSettings xsi:type="ext:tMultiInstanceLoopSettings" sequential="false" startQuantity="tw.local.parcels.listLength" miFlowCondition="Complex" loopCondition="tw.local.status == &quot;rated&quot;" cancelRemainingInstances="true"/>
      </bpmn:extensionElements>
    </bpmn:callActivity>
    <bpmn:boundaryEvent id="${T.rateError}" name="Rating Failed" attachedToRef="${T.rate}" cancelActivity="true">
      <bpmn:errorEventDefinition><bpmn:extensionElements><ext:errorEventSettings><ext:catchAll>true</ext:catchAll></ext:errorEventSettings></bpmn:extensionElements></bpmn:errorEventDefinition>
    </bpmn:boundaryEvent>
    <bpmn:callActivity id="${T.notify}" name="Notify" calledElement="${DISCOUNT_SERVICE_ID}">
      <bpmn:extensionElements><ext:activityType>ServiceTask</ext:activityType></bpmn:extensionElements>
    </bpmn:callActivity>
    <bpmn:intermediateCatchEvent id="${T.wait}" name="Wait For Carrier">
      <bpmn:extensionElements>
        <ext:default>track:f7</ext:default>
        <ext:correlationParameterId>2055.carrier-order</ext:correlationParameterId>
      </bpmn:extensionElements>
      <bpmn:dataOutputAssociation>
        <bpmn:sourceRef>2055.carrier-status</bpmn:sourceRef>
        <bpmn:assignment><bpmn:to evaluatesToTypeRef="itm.${STRING}">tw.local.status</bpmn:to></bpmn:assignment>
      </bpmn:dataOutputAssociation>
      <ext:ucaMessageEventDefinition id="track:wait:def">
        <ext:attachedUCA>${CARRIER_UCA_ID}</ext:attachedUCA>
        <bpmn:script>log.info("carrier update");</bpmn:script>
        <ext:consumeMessage>true</ext:consumeMessage>
        <ext:durableSubscription>false</ext:durableSubscription>
        <ext:triggerTargetInSnapshotCtx>false</ext:triggerTargetInSnapshotCtx>
        <ext:bpdEventId>track:wait:event</ext:bpdEventId>
      </ext:ucaMessageEventDefinition>
    </bpmn:intermediateCatchEvent>
    <bpmn:intermediateThrowEvent id="${T.tell}" name="Tell Carrier">
      <bpmn:dataInputAssociation>
        <bpmn:targetRef>2055.carrier-order</bpmn:targetRef>
        <bpmn:assignment><bpmn:from evaluatesToTypeRef="itm.${STRING}">tw.local.orderId</bpmn:from></bpmn:assignment>
      </bpmn:dataInputAssociation>
      <ext:ucaMessageEventDefinition id="track:tell:def"><ext:attachedUCA>${CARRIER_UCA_ID}</ext:attachedUCA><bpmn:script/></ext:ucaMessageEventDefinition>
    </bpmn:intermediateThrowEvent>
    <bpmn:endEvent id="${T.end}" name="End"/>
    ${flow('track:f1', T.start, T.approve)}
    ${flow('track:f2', T.approve, T.count)}
    ${flow('track:f3', T.approveTimer, T.approve)}
    ${flow('track:f4', T.count, T.rate)}
    ${flow('track:f5', T.rate, T.notify)}
    ${flow('track:f6', T.notify, T.wait)}
    ${flow('track:f7', T.wait, T.tell)}
    ${flow('track:f8', T.tell, T.end)}
    ${flow('track:f9', T.rateError, T.end)}
  </bpmn:process>
</bpmn:definitions>`;

const classicFlowObject = (id: string, x: number, inner = '') =>
  `<flowObject id="${id}"><position><location x="${x}" y="100"/></position>${inner}</flowObject>`;

const TRACK_OBJECT = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <bpd id="${TRACK_BPD_ID}" name="Track Shipment">
    <description>&lt;p&gt;Classic description.&lt;/p&gt;</description>
    <bpmn2Data>${escapeXml(TRACK_BPMN2)}</bpmn2Data>
    <bpdParameter name="orderId"><bpdParameterId>${T.order}</bpdParameterId><parameterType>1</parameterType><classId>${STRING}</classId><isArrayOf>false</isArrayOf><seq>1</seq><hasDefault>false</hasDefault></bpdParameter>
    <BusinessProcessDiagram id="track-diagram">
      <pool id="track-pool">
        <name>Pool</name>
        <dimension><size w="1200" h="400"/></dimension>
        <lane id="${T.clerkLane}">
          <name>Clerk</name>
          <height>300</height>
          ${classicFlowObject(T.start, 20)}
          ${classicFlowObject(T.approve, 120, `<attachedEvent id="${T.approveTimer}"/>`)}
          ${classicFlowObject(T.count, 260, '<component><loopType>1</loopType><loopMaximum>5</loopMaximum><loopCondition>tw.local.count &lt; 3</loopCondition></component>')}
          ${classicFlowObject(
            T.rate,
            400,
            `<attachedEvent id="${T.rateError}"/><assignment><assignTime>1</assignTime><to>"rating"</to><from>tw.local.status</from></assignment>`,
          )}
          ${classicFlowObject(
            T.notify,
            540,
            '<component><loopType>2</loopType><loopMaximum>1</loopMaximum><startQuantity>4</startQuantity><MIOrdering>0</MIOrdering><MIFlowCondition>0</MIFlowCondition><MIComplexCondition></MIComplexCondition><cancelRemainingInstances>false</cancelRemainingInstances></component>',
          )}
          ${classicFlowObject(T.wait, 680)}
          ${classicFlowObject(T.tell, 820)}
          ${classicFlowObject(T.end, 960)}
        </lane>
        <inputParameter id="track-order"><bpdParameterId>${T.order}</bpdParameterId><isProcessInstanceCorrelator>true</isProcessInstanceCorrelator></inputParameter>
        <privateVariable id="track:var:status"><name>status</name><hasDefault>true</hasDefault><defaultValue>"new"</defaultValue></privateVariable>
        <trackedField><name>status</name></trackedField>
        <epv id="track-epv"><epvId>/${SHIPPING_EPV_ID}</epvId></epv>
      </pool>
    </BusinessProcessDiagram>
  </bpd>
</teamworks>`;

/** A business object: a plain field, a required list field, a hidden field with a default. */
const PARCEL_OBJECT = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <twClass id="${PARCEL_BO_ID}" name="Parcel">
    <type>1</type>
    <shared>false</shared>
    <isShadow>false</isShadow>
    <description>&lt;p&gt;A parcel.&lt;/p&gt;</description>
    <definition>
      <property><name>weight</name><description isNull="true"/><classRef>/${DECIMAL}</classRef><arrayProperty>false</arrayProperty><propertyDefault isNull="true"/><propertyRequired>false</propertyRequired><propertyHidden>false</propertyHidden></property>
      <property><name>labels</name><description>Printed labels</description><classRef>/${STRING}</classRef><arrayProperty>true</arrayProperty><propertyRequired>true</propertyRequired><propertyHidden>false</propertyHidden></property>
      <property><name>note</name><classRef>/${STRING}</classRef><arrayProperty>false</arrayProperty><propertyDefault> none </propertyDefault><propertyRequired>false</propertyRequired><propertyHidden>true</propertyHidden></property>
    </definition>
  </twClass>
</teamworks>`;

/** An EPV with two variables written out of seq order; a default with spaces (literal text). */
const SHIPPING_EPV_OBJECT = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <epv id="${SHIPPING_EPV_ID}" name="Shipping Settings">
    <description>&lt;p&gt;Limits.&lt;/p&gt;</description>
    <EPV_VAR><epvVarId>2013.max</epvVarId><name>maxParcels</name><varName>maxParcels</varName><variableTypeRef>/12.3fa0d7a0-828a-4d60-99cc-db5ed143fc2d</variableTypeRef><defaultValue>10</defaultValue><seq>2</seq></EPV_VAR>
    <EPV_VAR><epvVarId>2013.carrier</epvVarId><name>carrier</name><varName>carrier</varName><variableTypeRef>/${STRING}</variableTypeRef><defaultValue> Fast Freight </defaultValue><seq>1</seq></EPV_VAR>
  </epv>
</teamworks>`;

/** An environment variable with a value per environment type, and one with only a default. */
const ENV_OBJECT = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <environmentVariableSet id="${ENV_SET_ID}" name="Environment Variables">
    <envVar name="CARRIER_URL">
      <envVarId>2094.url</envVarId><envVarTypeId>2106.0</envVarTypeId><defaultValue></defaultValue><description isNull="true"/>
      <envVarDefault><envTypeId>2093.0</envTypeId><value>https://dev.example.com</value></envVarDefault>
      <envVarDefault><envTypeId>2093.3</envTypeId><value>https://example.com</value></envVarDefault>
    </envVar>
    <envVar name="RETRIES">
      <envVarId>2094.retries</envVarId><envVarTypeId>2106.0</envVarTypeId><defaultValue>3</defaultValue>
    </envVar>
  </environmentVariableSet>
</teamworks>`;

const ucaObject = (id: string, name: string, fields: string) => `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <underCoverAgent id="${id}" name="${name}">
    <processRef>/${ROUTE_SERVICE_ID}</processRef>
    ${fields}
    <implementationType>Service</implementationType>
    <isEnabled>true</isEnabled>
    <queue>Async Queue</queue>
  </underCoverAgent>
</teamworks>`;

/** An On Event UCA (schedType 2) and a Time Elapsed one (schedType 1). */
const CARRIER_UCA_OBJECT = ucaObject(
  CARRIER_UCA_ID,
  'On Carrier Update',
  '<monthList isNull="true"/><freqType isNull="true"/><dayList isNull="true"/><hourList isNull="true"/><minuteList isNull="true"/><ucaEventTypeRef>2115.1</ucaEventTypeRef><schedType>2</schedType><schedEventName>carrier-update</schedEventName>',
);
const NIGHTLY_UCA_OBJECT = ucaObject(
  NIGHTLY_UCA_ID,
  'Nightly Check',
  '<monthList>01</monthList><freqType>1</freqType><dayList>41</dayList><hourList>02</hourList><minuteList>30</minuteList><ucaEventTypeRef>2115.0</ucaEventTypeRef><schedType>1</schedType><schedEventName isNull="true"/>',
);

/** A participant: a kind the model does not read. */
const CLERKS_OBJECT = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <participant id="${CLERKS_ID}" name="Clerks"><description isNull="true"/></participant>
</teamworks>`;

/** Id of the BPD in the variant with other ids. */
export const OTHER_BPD_ID = '25.00000000-0000-4000-8000-0000000000b2';

export interface SyntheticOptions {
  /**
   * The same BPD with every BPD, node, flow and lane id changed, as BAW may
   * give it in another export: the comparison must pair it by names.
   */
  otherIds?: boolean;
  /** The BPD with a sub-process (with a nested one) and an event sub-process, and their diagram objects. */
  subProcess?: boolean;
  /** Also the services no BPD calls, for the raw model readers (see the header). */
  extended?: boolean;
  /** Also two packed toolkits and an app service calling into them (see the header). */
  toolkits?: boolean;
  /** Also the generated objects of the header: inline user task services and a UCA's service. */
  generated?: boolean;
  /** Also the objects tw-mock runs scripts on (see "Scripting objects" below). */
  scripting?: boolean;
  /** Also a service flow whose CRs are written as character references (see "Character reference objects" below). */
  characterReferences?: boolean;
  /** Also the service flow tw-mock's YAML tests run (see "Scenario objects" below). */
  scenarios?: boolean;
  /** Also a service flow with an empty script and a list method on a JavaScript array (see "Usability objects" below). */
  usability?: boolean;
  /** Also a service flow whose scripts and nested call pass a value on, and its callee (see "Data flow objects" below); 'changed': its first script computes differently. */
  dataFlow?: boolean | 'changed' | 'text';
}

// ---------------------------------------------------------------------------
// Scripting objects (`scripting`), for tw-mock: scripts that read and write
// variables, EPVs, environment variables, business objects and lists, pre-
// and post-assignments, and gateways whose conditions overlap.
//
//   service flow "Ship Order"   inputs weight, rush (default false), region
//     (default "EU"), items (list); outputs cost, tags (list); private
//     count (default from tw), notes (list), label, region (default "US":
//     the name of an input), parcel (Package).
//     Prepare (script with pre/post scripts), two steps named "Log Step",
//     Fail (a script that throws on line 2), Modern Step (ES2015: const,
//     an arrow function, a template literal), gateways Route? (conditions
//     tested in classic seq order, which is not document order, and a
//     default), Check Count? (a non-default flow without a condition) and
//     Strict? (no default), Modern? (an optional chaining condition)
//   business object "Package"   fields with and without a default, a list field
//   EPV "ShippingRules"   Decimal, Integer, Boolean, String and Date variables
//   environment variable set "Shipping Environment"   SHIP_URL (a value per
//     environment type), MAX_TRIES (a default only)
//   BPD "Dispatch Order"   Pack (script task with two pre- and two
//     post-assignments), Which Carrier? (two conditions that can both
//     hold, a default), Any Lines? (one condition, no default)
//   two service flows named "Helper"

export const SHIP_SERVICE_ID = '1.00000000-0000-4000-8000-000000000040';
export const PACKAGE_BO_ID = '12.00000000-0000-4000-8000-000000000041';
export const RULES_EPV_ID = '21.00000000-0000-4000-8000-000000000042';
export const SHIP_ENV_ID = '62.00000000-0000-4000-8000-000000000043';
export const DISPATCH_BPD_ID = '25.00000000-0000-4000-8000-000000000044';
export const HELPER_A_ID = '1.00000000-0000-4000-8000-000000000045';
export const HELPER_B_ID = '1.00000000-0000-4000-8000-000000000046';
const BOOLEAN = '12.83ff975e-8dbc-42e5-b738-fa8bc08274a2';
const INTEGER = '12.3fa0d7a0-828a-4d60-99cc-db5ed143fc2d';
const DATE = '12.68474ab0-d56f-47ee-b7e9-510b45a2a8be';

const SCRIPTING_OBJECTS = `
    <object id="${SHIP_SERVICE_ID}" name="Ship Order" type="process"/>
    <object id="${PACKAGE_BO_ID}" name="Package" type="twClass"/>
    <object id="${RULES_EPV_ID}" name="ShippingRules" type="epv"/>
    <object id="${SHIP_ENV_ID}" name="Shipping Environment" type="environmentVariableSet"/>
    <object id="${DISPATCH_BPD_ID}" name="Dispatch Order" type="bpd"/>
    <object id="${HELPER_A_ID}" name="Helper" type="process"/>
    <object id="${HELPER_B_ID}" name="Helper" type="process"/>`;

/** A classic parameter of any type, with or without a default. */
const shipParameter = (name: string, direction: 1 | 2, classId: string, isList: boolean, seq: number, def?: string) =>
  `<processParameter name="${name}"><processParameterId>2055.ship-${name}</processParameterId><parameterType>${direction}</parameterType><classId>${classId}</classId><isArrayOf>${isList}</isArrayOf><seq>${seq}</seq>` +
  (def === undefined ? '<hasDefault>false</hasDefault>' : `<hasDefault>true</hasDefault><defaultValue>${escapeXml(def)}</defaultValue>`) +
  '</processParameter>';
const shipVariable = (id: string, def?: string) =>
  `<processVariable><processVariableId>${id}</processVariableId>` +
  (def === undefined ? '<hasDefault>false</hasDefault>' : `<hasDefault>true</hasDefault><defaultValue>${escapeXml(def)}</defaultValue>`) +
  '<isTransient>false</isTransient></processVariable>';
const shipIo = (tag: 'dataInput' | 'dataOutput', name: string, type: string, isList = false) =>
  `<ns3:${tag} id="2055.ship-${name}" name="${name}" itemSubjectRef="itm.${type}"${isList ? ' isCollection="true"' : ''}/>`;
const shipData = (id: string, name: string, type: string, isList = false) =>
  `<ns3:dataObject id="${id}" name="${name}" itemSubjectRef="itm.${type}"${isList ? ' isCollection="true"' : ''}/>`;
/** A classic Switch item: the test order (seq) of a gateway's conditions, joined to the flows through endStateId. */
const switchItem = (gatewayId: string, conditions: Array<[seq: number, flowId: string, condition: string]>) =>
  `<item><processItemId>2025.${gatewayId}</processItemId><TWComponent>${conditions
    .map(([seq, flowId, condition]) => `<SwitchCondition><seq>${seq}</seq><endStateId>guid:${flowId}</endStateId><condition>${escapeXml(condition)}</condition></SwitchCondition>`)
    .join('')}</TWComponent></item>` + conditions.map(([, flowId]) => `<link><processLinkId>2027.${flowId}</processLinkId><endStateId>guid:${flowId}</endStateId></link>`).join('');
const shipScript = (id: string, name: string, script: string, extensions = '') =>
  `<ns3:scriptTask id="${id}" name="${name}" scriptFormat="text/x-javascript">${extensions}<ns3:script>${escapeXml(script)}</ns3:script></ns3:scriptTask>`;
const condFlow = (id: string, source: string, target: string, condition?: string) =>
  `<ns3:sequenceFlow id="${id}" sourceRef="${source}" targetRef="${target}">${condition === undefined ? '' : `<ns3:conditionExpression>${escapeXml(condition)}</ns3:conditionExpression>`}</ns3:sequenceFlow>`;

const PREPARE_SCRIPT = [
  'tw.local.cost = tw.local.weight * tw.epv.ShippingRules.ratePerKg * tw.local.count;',
  'tw.local.parcel = new tw.object.Package();',
  'tw.local.parcel.weight = tw.local.weight;',
  'tw.local.tags = new tw.object.listOf.String();',
  'tw.local.tags.insertIntoList(0, tw.local.region);',
  'tw.local.label = tw.env.SHIP_URL + "/" + tw.system.process.instanceId;',
  'log.debug("cost " + tw.local.cost);',
].join('\n');

/** A script BAW's Rhino engine (strict ES5) does not take: const, an arrow function, a template literal. */
const MODERN_SCRIPT = ['const rate = tw.epv.ShippingRules.ratePerKg;', 'tw.local.cost = ((w) => w * rate)(tw.local.weight);', 'tw.local.label = `cost ${tw.local.cost}`;'].join('\n');

const SHIP_SERVICE = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${SHIP_SERVICE_ID}" name="Ship Order">
    <processType>12</processType>
    ${shipParameter('weight', 1, DECIMAL, false, 1)}
    ${shipParameter('rush', 1, BOOLEAN, false, 2, 'false')}
    ${shipParameter('region', 1, STRING, false, 3, '"EU"')}
    ${shipParameter('items', 1, STRING, true, 4)}
    ${shipParameter('cost', 2, DECIMAL, false, 5)}
    ${shipParameter('tags', 2, STRING, true, 6)}
    ${shipVariable('2056.ship-count', 'tw.local.rush ? 2 : 1')}
    ${shipVariable('2056.ship-notes')}
    ${shipVariable('2056.ship-label')}
    ${shipVariable('2056.ship-region', '"US"')}
    ${shipVariable('2056.ship-parcel')}
    ${switchItem('ship:route', [
      [2, 'ship:flow:heavy', 'tw.local.cost > 100'],
      [1, 'ship:flow:rush', 'tw.local.rush'],
    ])}
    ${switchItem('ship:check', [[1, 'ship:flow:many', 'tw.local.count > 5']])}
    ${switchItem('ship:modern-gw', [[1, 'ship:flow:modern-yes', 'tw.local.label?.length > 0']])}
    ${switchItem('ship:strict', [
      [1, 'ship:flow:strict-rush', 'tw.local.rush'],
      [2, 'ship:flow:strict-heavy', 'tw.local.cost > 100'],
    ])}
    <bpmn2Model>
      <ns3:definitions xmlns:ns3="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:ext="http://example.com/synthetic/ext">
        <ns3:process id="ship">
          <ns3:ioSpecification>
            ${shipIo('dataInput', 'weight', DECIMAL)}
            ${shipIo('dataInput', 'rush', BOOLEAN)}
            ${shipIo('dataInput', 'region', STRING)}
            ${shipIo('dataInput', 'items', STRING, true)}
            ${shipIo('dataOutput', 'cost', DECIMAL)}
            ${shipIo('dataOutput', 'tags', STRING, true)}
          </ns3:ioSpecification>
          ${shipData('2056.ship-count', 'count', INTEGER)}
          ${shipData('2056.ship-notes', 'notes', STRING, true)}
          ${shipData('2056.ship-label', 'label', STRING)}
          ${shipData('2056.ship-region', 'region', STRING)}
          ${shipData('2056.ship-parcel', 'parcel', PACKAGE_BO_ID)}
          <ns3:startEvent id="ship:start" name="Start"/>
          ${shipScript(
            'ship:prepare',
            'Prepare',
            PREPARE_SCRIPT,
            '<ns3:extensionElements><ext:preAssignmentScript>tw.local.count = tw.local.count + 1;</ext:preAssignmentScript><ext:postAssignmentScript>log.info("prepared " + tw.local.count);</ext:postAssignmentScript></ns3:extensionElements>',
          )}
          ${shipScript('ship:log-1', 'Log Step', 'log.info("one");')}
          ${shipScript('ship:log-2', 'Log Step', 'log.info("two");')}
          ${shipScript('ship:fail', 'Fail', 'var weight = tw.local.weight;\nmissingHelper(weight);')}
          ${shipScript('ship:modern', 'Modern Step', MODERN_SCRIPT)}
          <ns3:exclusiveGateway id="ship:modern-gw" name="Modern?" default="ship:flow:modern-no"/>
          <ns3:exclusiveGateway id="ship:route" name="Route?" default="ship:flow:standard"/>
          <ns3:exclusiveGateway id="ship:check" name="Check Count?" default="ship:flow:none"/>
          <ns3:exclusiveGateway id="ship:strict" name="Strict?"/>
          <ns3:endEvent id="ship:heavy" name="Heavy"/>
          <ns3:endEvent id="ship:rush" name="Rush"/>
          <ns3:endEvent id="ship:standard" name="Standard"/>
          <ns3:endEvent id="ship:many" name="Many"/>
          <ns3:endEvent id="ship:few" name="Few"/>
          <ns3:endEvent id="ship:none" name="None"/>
          ${condFlow('ship:flow:start', 'ship:start', 'ship:prepare')}
          ${condFlow('ship:flow:prepare', 'ship:prepare', 'ship:route')}
          ${condFlow('ship:flow:heavy', 'ship:route', 'ship:heavy', 'tw.local.cost > 100')}
          ${condFlow('ship:flow:rush', 'ship:route', 'ship:rush', 'tw.local.rush')}
          ${condFlow('ship:flow:standard', 'ship:route', 'ship:standard')}
          ${condFlow('ship:flow:many', 'ship:check', 'ship:many', 'tw.local.count > 5')}
          ${condFlow('ship:flow:few', 'ship:check', 'ship:few')}
          ${condFlow('ship:flow:none', 'ship:check', 'ship:none')}
          ${condFlow('ship:flow:strict-rush', 'ship:strict', 'ship:rush', 'tw.local.rush')}
          ${condFlow('ship:flow:strict-heavy', 'ship:strict', 'ship:heavy', 'tw.local.cost > 100')}
          ${condFlow('ship:flow:modern-yes', 'ship:modern-gw', 'ship:heavy', 'tw.local.label?.length > 0')}
          ${condFlow('ship:flow:modern-no', 'ship:modern-gw', 'ship:standard')}
        </ns3:process>
      </ns3:definitions>
    </bpmn2Model>
  </process>
</teamworks>`;

const boField = (name: string, classId: string, isList: boolean, def?: string) =>
  `<property><name>${name}</name><classRef>/${classId}</classRef><arrayProperty>${isList}</arrayProperty>` +
  (def === undefined ? '<propertyDefault isNull="true"/>' : `<propertyDefault>${def}</propertyDefault>`) +
  '<propertyRequired>false</propertyRequired><propertyHidden>false</propertyHidden></property>';

const PACKAGE_OBJECT = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <twClass id="${PACKAGE_BO_ID}" name="Package">
    <type>1</type>
    <definition>
      ${boField('weight', DECIMAL, false)}
      ${boField('contents', STRING, true)}
      ${boField('status', STRING, false, 'ready')}
      ${boField('pieces', INTEGER, false, '3')}
      ${boField('shippedAt', DATE, false)}
    </definition>
  </twClass>
</teamworks>`;

const epvVar = (name: string, type: string, def: string, seq: number) =>
  `<EPV_VAR><epvVarId>2013.rules-${name}</epvVarId><name>${name}</name><varName>${name}</varName><variableTypeRef>/${type}</variableTypeRef><defaultValue>${def}</defaultValue><seq>${seq}</seq></EPV_VAR>`;

const RULES_EPV_OBJECT = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <epv id="${RULES_EPV_ID}" name="ShippingRules">
    ${epvVar('ratePerKg', DECIMAL, '2.5', 1)}
    ${epvVar('maxItems', INTEGER, '3', 2)}
    ${epvVar('express', BOOLEAN, 'true', 3)}
    ${epvVar('carrier', STRING, ' Quick Parcel ', 4)}
    ${epvVar('startDate', DATE, '2024-01-01', 5)}
  </epv>
</teamworks>`;

const SHIP_ENV_OBJECT = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <environmentVariableSet id="${SHIP_ENV_ID}" name="Shipping Environment">
    <envVar name="SHIP_URL">
      <envVarId>2094.ship-url</envVarId><envVarTypeId>2106.0</envVarTypeId><defaultValue></defaultValue>
      <envVarDefault><envTypeId>2093.0</envTypeId><value>https://dev.example.test</value></envVarDefault>
      <envVarDefault><envTypeId>2093.1</envTypeId><value>https://test.example.test</value></envVarDefault>
      <envVarDefault><envTypeId>2093.3</envTypeId><value>https://example.test</value></envVarDefault>
    </envVar>
    <envVar name="MAX_TRIES">
      <envVarId>2094.ship-tries</envVarId><envVarTypeId>2106.0</envVarTypeId><defaultValue>4</defaultValue>
    </envVar>
  </environmentVariableSet>
</teamworks>`;

const DISPATCH_BPMN2 = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:ext="http://example.com/synthetic/ext" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" id="disp:defs">
  <bpmn:process id="${DISPATCH_BPD_ID}" name="Dispatch Order">
    <bpmn:ioSpecification>
      <bpmn:dataInput id="2007.disp-order" name="orderId" itemSubjectRef="itm.${STRING}"/>
    </bpmn:ioSpecification>
    <bpmn:laneSet id="disp:lanes">
      <bpmn:lane id="disp:lane" name="System"><bpmn:flowNodeRef>disp:start</bpmn:flowNodeRef></bpmn:lane>
    </bpmn:laneSet>
    <bpmn:dataObject id="disp:var:status" name="status" itemSubjectRef="itm.${STRING}"/>
    <bpmn:dataObject id="disp:var:count" name="count" itemSubjectRef="itm.${INTEGER}"/>
    <bpmn:dataObject id="disp:var:lines" name="lines" itemSubjectRef="itm.${STRING}" isCollection="true"/>
    <bpmn:startEvent id="disp:start" name="Start"/>
    <bpmn:scriptTask id="disp:pack" name="Pack" scriptFormat="text/x-javascript">
      <bpmn:extensionElements>
        ${assignmentXml('preAssignment', 'tw.local.status', '"packing"')}
        ${assignmentXml('preAssignment', 'tw.local.count', '2')}
        ${assignmentXml('postAssignment', 'tw.local.status', '"packed"')}
        ${assignmentXml('postAssignment', 'tw.local.count', 'tw.local.count + 1')}
      </bpmn:extensionElements>
      <bpmn:script>tw.local.count = tw.local.count * 10;</bpmn:script>
    </bpmn:scriptTask>
    <bpmn:exclusiveGateway id="disp:carrier" name="Which Carrier?" default="disp:f:manual"/>
    <bpmn:exclusiveGateway id="disp:lines" name="Any Lines?"/>
    <bpmn:endEvent id="disp:big" name="Big Truck"/>
    <bpmn:endEvent id="disp:small" name="Small Van"/>
    <bpmn:endEvent id="disp:manual" name="Manual"/>
    ${flow('disp:f:start', 'disp:start', 'disp:pack')}
    ${flow('disp:f:pack', 'disp:pack', 'disp:carrier')}
    <bpmn:sequenceFlow id="disp:f:big" name="big" sourceRef="disp:carrier" targetRef="disp:big"><bpmn:conditionExpression>tw.local.count &gt; 10</bpmn:conditionExpression></bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="disp:f:small" name="small" sourceRef="disp:carrier" targetRef="disp:small"><bpmn:conditionExpression>tw.local.count &lt; 100</bpmn:conditionExpression></bpmn:sequenceFlow>
    ${flow('disp:f:manual', 'disp:carrier', 'disp:manual')}
    <bpmn:sequenceFlow id="disp:f:lines" sourceRef="disp:lines" targetRef="disp:small"><bpmn:conditionExpression>tw.local.lines != null</bpmn:conditionExpression></bpmn:sequenceFlow>
  </bpmn:process>
</bpmn:definitions>`;

const DISPATCH_OBJECT = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <bpd id="${DISPATCH_BPD_ID}" name="Dispatch Order">
    <bpmn2Data>${escapeXml(DISPATCH_BPMN2)}</bpmn2Data>
    <bpdParameter name="orderId"><bpdParameterId>2007.disp-order</bpdParameterId><parameterType>1</parameterType><classId>${STRING}</classId><isArrayOf>false</isArrayOf><seq>1</seq><hasDefault>false</hasDefault></bpdParameter>
    <BusinessProcessDiagram id="disp:diagram">
      <pool id="disp:pool">
        <name>Pool</name>
        <lane id="disp:lane"><name>System</name><height>200</height>${flowObject('disp:start', 40, 80)}</lane>
        <privateVariable id="disp:var:status"><name>status</name><hasDefault>true</hasDefault><defaultValue>"new"</defaultValue></privateVariable>
        <privateVariable id="disp:var:count"><name>count</name><hasDefault>true</hasDefault><defaultValue>0</defaultValue></privateVariable>
      </pool>
    </BusinessProcessDiagram>
  </bpd>
</teamworks>`;

const helperService = (id: string, tag: string) => `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${id}" name="Helper">
    <processType>12</processType>
    <bpmn2Model>
      <definitions>
        <process id="helper-${tag}">
          <startEvent id="helper-${tag}:start" name="Start"/>
          <endEvent id="helper-${tag}:end" name="End"/>
          <sequenceFlow id="helper-${tag}:flow" sourceRef="helper-${tag}:start" targetRef="helper-${tag}:end"/>
        </process>
      </definitions>
    </bpmn2Model>
  </process>
</teamworks>`;

// ---------------------------------------------------------------------------
// Character reference objects (`characterReferences`): BAW writes a CR in
// script text, conditions, documentation and descriptions as &#xD; (the
// line end is CR LF: "&#xD;" and a line feed). The reader decodes each
// reference once: the script's "&amp;#13;" is the text "&#13;", never a CR.
//
//   service flow "Format Address"   Start -> Join Lines (script task) ->
//     Has City? (one condition with &#13;, a default) -> End

export const ADDRESS_SERVICE_ID = '1.00000000-0000-4000-8000-000000000050';

const CHARACTER_REFERENCE_OBJECTS = `
    <object id="${ADDRESS_SERVICE_ID}" name="Format Address" type="process"/>`;

/** The script of Join Lines as the reader gives it: CR LF line ends, "&#13;" and "&amp;" as text. */
export const ADDRESS_SCRIPT_TEXT = ['var parts = [tw.local.street, tw.local.city];', 'tw.local.address = parts.join(", ");', 'tw.local.note = "&#13; and &amp; stay as text";'].join('\r\n');
/** The condition of Has City? as the reader gives it. */
export const ADDRESS_CONDITION_TEXT = 'tw.local.city != null\r\n&& tw.local.city != ""';

const ADDRESS_SERVICE = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${ADDRESS_SERVICE_ID}" name="Format Address">
    <processType>12</processType>
    <description>Joins an address.&#xD;
Second line.</description>
    <bpmn2Model>
      <definitions>
        <process id="address">
          <startEvent id="address:start" name="Start"/>
          <scriptTask id="address:join" name="Join Lines" scriptFormat="text/x-javascript"><documentation>Joins the parts.&#xD;
Then notes.</documentation><script>var parts = [tw.local.street, tw.local.city];&#xD;
tw.local.address = parts.join(", ");&#xD;
tw.local.note = "&amp;#13; and &amp;amp; stay as text";</script></scriptTask>
          <exclusiveGateway id="address:has-city" name="Has City?" default="address:flow:no"/>
          <endEvent id="address:end" name="End"/>
          <sequenceFlow id="address:flow:start" sourceRef="address:start" targetRef="address:join"/>
          <sequenceFlow id="address:flow:join" sourceRef="address:join" targetRef="address:has-city"/>
          <sequenceFlow id="address:flow:yes" sourceRef="address:has-city" targetRef="address:end"><conditionExpression>tw.local.city != null&#13;
&amp;&amp; tw.local.city != ""</conditionExpression></sequenceFlow>
          <sequenceFlow id="address:flow:no" sourceRef="address:has-city" targetRef="address:end"/>
        </process>
      </definitions>
    </bpmn2Model>
  </process>
</teamworks>`;

// ---------------------------------------------------------------------------
// Scenario objects (`scenarios`), for tw-mock's YAML tests: scripts that
// throw a BPM error, call a service by name and read the time.
//
//   service flow "Quote Order"   inputs amount, customerId; outputs total,
//     customerName, quotedAt (Date)
//     Start -> Validate (tw.system.throwError("INVALID_AMOUNT", ...) for a
//     negative amount) -> Look Up Customer (tw.system.executeServiceByName
//     "Get Customer") -> Compute Quote (total, new tw.object.Date(), a log)
//     -> Large? -> "large" Review (tw.local.total > 1000) | default
//     "small" Auto Approve

export const QUOTE_SERVICE_ID = '1.00000000-0000-4000-8000-000000000060';

const SCENARIO_OBJECTS = `
    <object id="${QUOTE_SERVICE_ID}" name="Quote Order" type="process"/>`;

const QUOTE_DATE = '12.68474ab0-d56f-47ee-b7e9-510b45a2a8be';

const quoteParameter = (name: string, direction: 1 | 2, classId: string, seq: number) =>
  `<processParameter name="${name}"><processParameterId>2055.quote-${name}</processParameterId><parameterType>${direction}</parameterType><classId>${classId}</classId><isArrayOf>false</isArrayOf><seq>${seq}</seq><hasDefault>false</hasDefault></processParameter>`;
const quoteIo = (tag: 'dataInput' | 'dataOutput', name: string, type: string) => `<ns3:${tag} id="2055.quote-${name}" name="${name}" itemSubjectRef="itm.${type}"/>`;
const quoteScript = (id: string, name: string, lines: string[]) =>
  `<ns3:scriptTask id="${id}" name="${name}" scriptFormat="text/x-javascript"><ns3:script>${escapeXml(lines.join('\n'))}</ns3:script></ns3:scriptTask>`;

const QUOTE_SERVICE = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${QUOTE_SERVICE_ID}" name="Quote Order">
    <processType>12</processType>
    ${quoteParameter('amount', 1, DECIMAL, 1)}
    ${quoteParameter('customerId', 1, STRING, 2)}
    ${quoteParameter('total', 2, DECIMAL, 3)}
    ${quoteParameter('customerName', 2, STRING, 4)}
    ${quoteParameter('quotedAt', 2, QUOTE_DATE, 5)}
    <bpmn2Model>
      <ns3:definitions xmlns:ns3="http://www.omg.org/spec/BPMN/20100524/MODEL">
        <ns3:process id="quote">
          <ns3:ioSpecification>
            ${quoteIo('dataInput', 'amount', DECIMAL)}
            ${quoteIo('dataInput', 'customerId', STRING)}
            ${quoteIo('dataOutput', 'total', DECIMAL)}
            ${quoteIo('dataOutput', 'customerName', STRING)}
            ${quoteIo('dataOutput', 'quotedAt', QUOTE_DATE)}
          </ns3:ioSpecification>
          <ns3:startEvent id="quote:start" name="Start"/>
          ${quoteScript('quote:validate', 'Validate', ['if (tw.local.amount < 0) {', '  tw.system.throwError("INVALID_AMOUNT", "The amount must not be negative.");', '}'])}
          ${quoteScript('quote:customer', 'Look Up Customer', [
            'var result = tw.system.executeServiceByName("Get Customer", { id: tw.local.customerId });',
            'tw.local.customerName = result.customer.name;',
            'log.info("customer " + tw.local.customerName);',
          ])}
          ${quoteScript('quote:compute', 'Compute Quote', ['tw.local.total = tw.local.amount * 1.2;', 'tw.local.quotedAt = new tw.object.Date();', 'log.info("quoted " + tw.local.total);'])}
          <ns3:exclusiveGateway id="quote:large" name="Large?" default="quote:flow:small"/>
          <ns3:endEvent id="quote:review" name="Review"/>
          <ns3:endEvent id="quote:auto" name="Auto Approve"/>
          <ns3:sequenceFlow id="quote:flow:start" sourceRef="quote:start" targetRef="quote:validate"/>
          <ns3:sequenceFlow id="quote:flow:validate" sourceRef="quote:validate" targetRef="quote:customer"/>
          <ns3:sequenceFlow id="quote:flow:customer" sourceRef="quote:customer" targetRef="quote:compute"/>
          <ns3:sequenceFlow id="quote:flow:compute" sourceRef="quote:compute" targetRef="quote:large"/>
          <ns3:sequenceFlow id="quote:flow:large" name="large" sourceRef="quote:large" targetRef="quote:review"><ns3:conditionExpression>tw.local.total &gt; 1000</ns3:conditionExpression></ns3:sequenceFlow>
          <ns3:sequenceFlow id="quote:flow:small" name="small" sourceRef="quote:large" targetRef="quote:auto"/>
        </ns3:process>
      </ns3:definitions>
    </bpmn2Model>
  </process>
</teamworks>`;

// ---------------------------------------------------------------------------
// Usability objects (`usability`), for tw-mock's checks: an empty script task
// and a script that reads listLength of a JavaScript array (undefined there:
// the loop never runs).
//
//   service flow "Send Digest"   input count (Integer); output sent (Integer)
//     Start -> Timer fired (empty script) -> Collect Users (var users = [];
//     ... users.listLength) -> End

export const DIGEST_SERVICE_ID = '1.00000000-0000-4000-8000-000000000070';

const USABILITY_OBJECTS = `
    <object id="${DIGEST_SERVICE_ID}" name="Send Digest" type="process"/>`;

const DIGEST_SERVICE = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${DIGEST_SERVICE_ID}" name="Send Digest">
    <processType>12</processType>
    <processParameter name="count"><processParameterId>2055.digest-count</processParameterId><parameterType>1</parameterType><classId>${INTEGER}</classId><isArrayOf>false</isArrayOf><seq>1</seq><hasDefault>false</hasDefault></processParameter>
    <processParameter name="sent"><processParameterId>2055.digest-sent</processParameterId><parameterType>2</parameterType><classId>${INTEGER}</classId><isArrayOf>false</isArrayOf><seq>2</seq><hasDefault>false</hasDefault></processParameter>
    <bpmn2Model>
      <ns3:definitions xmlns:ns3="http://www.omg.org/spec/BPMN/20100524/MODEL">
        <ns3:process id="digest">
          <ns3:ioSpecification>
            <ns3:dataInput id="2055.digest-count" name="count" itemSubjectRef="itm.${INTEGER}"/>
            <ns3:dataOutput id="2055.digest-sent" name="sent" itemSubjectRef="itm.${INTEGER}"/>
          </ns3:ioSpecification>
          <ns3:startEvent id="digest:start" name="Start"/>
          <ns3:scriptTask id="digest:timer" name="Timer fired" scriptFormat="text/x-javascript"><ns3:script></ns3:script></ns3:scriptTask>
          ${quoteScript('digest:collect', 'Collect Users', [
            'var users = [];',
            'users[0] = "a";',
            'tw.local.sent = 0;',
            'for (var i = 0; i < users.listLength; i++) {',
            '  tw.local.sent++;',
            '}',
          ])}
          <ns3:endEvent id="digest:end" name="End"/>
          <ns3:sequenceFlow id="digest:flow:start" sourceRef="digest:start" targetRef="digest:timer"/>
          <ns3:sequenceFlow id="digest:flow:timer" sourceRef="digest:timer" targetRef="digest:collect"/>
          <ns3:sequenceFlow id="digest:flow:collect" sourceRef="digest:collect" targetRef="digest:end"/>
        </ns3:process>
      </ns3:definitions>
    </bpmn2Model>
  </process>
</teamworks>`;

// ---------------------------------------------------------------------------
// Data flow objects (`dataFlow`), for tw-mock's data flow, chain cases and
// impact warnings: a script writes tw.local.total, two scripts after two
// gateways read it, and a nested call passes what they wrote on (an
// expression, a literal and an input with no mapping). With `dataFlow:
// 'changed'` the first script computes differently (the "next export"); with
// `dataFlow: 'text'` it writes the same value as text.
//
//   service flow "Data Flow Order"   inputs amount (Decimal, default 100),
//     customerType (String); output finalTotal (Decimal); private total
//     (Decimal), isMember (Boolean), bookingId (String)
//     Start -> Compute Total (total = amount * 1.2; changed: * 1.25; text: String(amount * 1.2))
//     -> Has Total? -> "priced" (tw.local.total > 0) Log Order | default
//     "unpriced" Unpriced
//     Log Order (reads customerType) -> Check Customer (isMember) -> Member?
//     -> "member" (tw.local.isMember) Apply Discount (finalTotal = total * 0.9)
//     | default "regular" Full Price (finalTotal = total)
//     -> Book Round: a call of "Book Round" (inputs amount = tw.local.finalTotal,
//     mode = ""express"" (literal), note: no mapping; output roundId ->
//     tw.local.bookingId) -> Done
//   service flow "Book Round"   inputs amount (Decimal), mode, note (String);
//     output roundId (String); Start -> End (nothing to run)

export const DATA_FLOW_SERVICE_ID = '1.00000000-0000-4000-8000-000000000080';
export const BOOK_ROUND_SERVICE_ID = '1.00000000-0000-4000-8000-000000000081';

const DATA_FLOW_OBJECTS = `
    <object id="${DATA_FLOW_SERVICE_ID}" name="Data Flow Order" type="process"/>
    <object id="${BOOK_ROUND_SERVICE_ID}" name="Book Round" type="process"/>`;

const flowParameter = (prefix: string, name: string, direction: 1 | 2, classId: string, seq: number, def?: string) =>
  `<processParameter name="${name}"><processParameterId>2055.${prefix}-${name}</processParameterId><parameterType>${direction}</parameterType><classId>${classId}</classId><isArrayOf>false</isArrayOf><seq>${seq}</seq>` +
  (def === undefined ? '<hasDefault>false</hasDefault>' : `<hasDefault>true</hasDefault><defaultValue>${escapeXml(def)}</defaultValue>`) +
  '</processParameter>';
const flowIo = (prefix: string, tag: 'dataInput' | 'dataOutput', name: string, type: string) => `<ns3:${tag} id="2055.${prefix}-${name}" name="${name}" itemSubjectRef="itm.${type}"/>`;
const flowScript = (id: string, name: string, script: string) =>
  `<ns3:scriptTask id="${id}" name="${name}" scriptFormat="text/x-javascript"><ns3:script>${escapeXml(script)}</ns3:script></ns3:scriptTask>`;
const flowLink = (id: string, source: string, target: string, condition?: string, name?: string) =>
  `<ns3:sequenceFlow id="${id}"${name ? ` name="${name}"` : ''} sourceRef="${source}" targetRef="${target}">${condition === undefined ? '' : `<ns3:conditionExpression>${escapeXml(condition)}</ns3:conditionExpression>`}</ns3:sequenceFlow>`;

const dataFlowService = (variant: 'base' | 'changed' | 'text') => `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${DATA_FLOW_SERVICE_ID}" name="Data Flow Order">
    <processType>12</processType>
    ${flowParameter('dfo', 'amount', 1, DECIMAL, 1, '100')}
    ${flowParameter('dfo', 'customerType', 1, STRING, 2)}
    ${flowParameter('dfo', 'finalTotal', 2, DECIMAL, 3)}
    <processVariable><processVariableId>2056.dfo-total</processVariableId><hasDefault>false</hasDefault><isTransient>false</isTransient></processVariable>
    <processVariable><processVariableId>2056.dfo-member</processVariableId><hasDefault>false</hasDefault><isTransient>false</isTransient></processVariable>
    <processVariable><processVariableId>2056.dfo-booking</processVariableId><hasDefault>false</hasDefault><isTransient>false</isTransient></processVariable>
    <bpmn2Model>
      <ns3:definitions xmlns:ns3="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:ext="http://example.com/synthetic/ext">
        <ns3:process id="dfo">
          <ns3:ioSpecification>
            ${flowIo('dfo', 'dataInput', 'amount', DECIMAL)}
            ${flowIo('dfo', 'dataInput', 'customerType', STRING)}
            ${flowIo('dfo', 'dataOutput', 'finalTotal', DECIMAL)}
          </ns3:ioSpecification>
          <ns3:dataObject id="2056.dfo-total" name="total" itemSubjectRef="itm.${DECIMAL}"/>
          <ns3:dataObject id="2056.dfo-member" name="isMember" itemSubjectRef="itm.${BOOLEAN}"/>
          <ns3:dataObject id="2056.dfo-booking" name="bookingId" itemSubjectRef="itm.${STRING}"/>
          <ns3:startEvent id="dfo:start" name="Start"/>
          ${flowScript('dfo:compute', 'Compute Total', variant === 'text' ? 'tw.local.total = String(tw.local.amount * 1.2);' : `tw.local.total = tw.local.amount * ${variant === 'changed' ? '1.25' : '1.2'};`)}
          <ns3:exclusiveGateway id="dfo:has-total" name="Has Total?" default="dfo:flow:unpriced"/>
          ${flowScript('dfo:log', 'Log Order', 'log.info("order for " + tw.local.customerType);')}
          ${flowScript('dfo:check', 'Check Customer', 'tw.local.isMember = tw.local.customerType == "member";')}
          <ns3:exclusiveGateway id="dfo:member" name="Member?" default="dfo:flow:regular"/>
          ${flowScript('dfo:discount', 'Apply Discount', 'tw.local.finalTotal = tw.local.total * 0.9;')}
          ${flowScript('dfo:full', 'Full Price', 'tw.local.finalTotal = tw.local.total;')}
          <ns3:callActivity id="dfo:book" name="Book Round" calledElement="${BOOK_ROUND_SERVICE_ID}">
            <ns3:extensionElements><ext:activityType>CalledProcess</ext:activityType></ns3:extensionElements>
            <ns3:dataInputAssociation>
              <ns3:targetRef>2055.book-amount</ns3:targetRef>
              <ns3:assignment><ns3:from>tw.local.finalTotal</ns3:from><ns3:to>tw.inputs.amount</ns3:to></ns3:assignment>
            </ns3:dataInputAssociation>
            <ns3:dataInputAssociation>
              <ns3:targetRef>2055.book-mode</ns3:targetRef>
              <ns3:assignment>
                <ns3:from>""express""</ns3:from>
                <ns3:to>tw.inputs.mode</ns3:to>
                <ns3:extensionElements><ext:mappingMode>literal</ext:mappingMode></ns3:extensionElements>
              </ns3:assignment>
            </ns3:dataInputAssociation>
            <ns3:dataOutputAssociation>
              <ns3:sourceRef>2055.book-roundId</ns3:sourceRef>
              <ns3:assignment><ns3:from>tw.outputs.roundId</ns3:from><ns3:to evaluatesToTypeRef="${STRING}">tw.local.bookingId</ns3:to></ns3:assignment>
            </ns3:dataOutputAssociation>
          </ns3:callActivity>
          <ns3:endEvent id="dfo:unpriced" name="Unpriced"/>
          <ns3:endEvent id="dfo:done" name="Done"/>
          ${flowLink('dfo:flow:start', 'dfo:start', 'dfo:compute')}
          ${flowLink('dfo:flow:compute', 'dfo:compute', 'dfo:has-total')}
          ${flowLink('dfo:flow:priced', 'dfo:has-total', 'dfo:log', 'tw.local.total > 0', 'priced')}
          ${flowLink('dfo:flow:unpriced', 'dfo:has-total', 'dfo:unpriced', undefined, 'unpriced')}
          ${flowLink('dfo:flow:log', 'dfo:log', 'dfo:check')}
          ${flowLink('dfo:flow:check', 'dfo:check', 'dfo:member')}
          ${flowLink('dfo:flow:member', 'dfo:member', 'dfo:discount', 'tw.local.isMember', 'member')}
          ${flowLink('dfo:flow:regular', 'dfo:member', 'dfo:full', undefined, 'regular')}
          ${flowLink('dfo:flow:discount', 'dfo:discount', 'dfo:book')}
          ${flowLink('dfo:flow:full', 'dfo:full', 'dfo:book')}
          ${flowLink('dfo:flow:book', 'dfo:book', 'dfo:done')}
        </ns3:process>
      </ns3:definitions>
    </bpmn2Model>
  </process>
</teamworks>`;

const BOOK_ROUND_SERVICE = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${BOOK_ROUND_SERVICE_ID}" name="Book Round">
    <processType>12</processType>
    ${flowParameter('book', 'amount', 1, DECIMAL, 1)}
    ${flowParameter('book', 'mode', 1, STRING, 2)}
    ${flowParameter('book', 'note', 1, STRING, 3)}
    ${flowParameter('book', 'roundId', 2, STRING, 4)}
    <bpmn2Model>
      <ns3:definitions xmlns:ns3="http://www.omg.org/spec/BPMN/20100524/MODEL">
        <ns3:process id="book">
          <ns3:ioSpecification>
            ${flowIo('book', 'dataInput', 'amount', DECIMAL)}
            ${flowIo('book', 'dataInput', 'mode', STRING)}
            ${flowIo('book', 'dataInput', 'note', STRING)}
            ${flowIo('book', 'dataOutput', 'roundId', STRING)}
          </ns3:ioSpecification>
          <ns3:startEvent id="book:start" name="Start"/>
          <ns3:endEvent id="book:end" name="End"/>
          <ns3:sequenceFlow id="book:flow:start" sourceRef="book:start" targetRef="book:end"/>
        </ns3:process>
      </ns3:definitions>
    </bpmn2Model>
  </process>
</teamworks>`;

// ---------------------------------------------------------------------------
// Generated objects (`generated`)

export const RETURNS_BPD_ID = '25.00000000-0000-4000-8000-000000000030';
/** The client-side human service of the inline user tasks of Handle Returns. */
export const RETURN_TASK_SERVICE_ID = '1.00000000-0000-4000-8000-000000000031';
/** A generated client-side human service that nothing calls. */
export const ORPHAN_TASK_SERVICE_ID = '1.00000000-0000-4000-8000-000000000032';
/** The undercover agent service of "Return Arrived". */
export const RETURN_UCA_SERVICE_ID = '1.00000000-0000-4000-8000-000000000033';
/** Its name, a shortened copy of its id as BAW writes it. */
export const RETURN_UCA_SERVICE_NAME = '000000-00-4000-80-000000000033';
export const RETURN_UCA_ID = '4.00000000-0000-4000-8000-000000000034';

const GENERATED_OBJECTS = `
    <object id="${RETURNS_BPD_ID}" name="Handle Returns" type="bpd"/>
    <object id="${RETURN_TASK_SERVICE_ID}" name="${RETURN_TASK_SERVICE_ID}" type="process"/>
    <object id="${ORPHAN_TASK_SERVICE_ID}" name="${ORPHAN_TASK_SERVICE_ID}" type="process"/>
    <object id="${RETURN_UCA_SERVICE_ID}" name="${RETURN_UCA_SERVICE_NAME}" type="process"/>
    <object id="${RETURN_UCA_ID}" name="Return Arrived" type="underCoverAgent"/>`;

const inlineTask = (id: string, name: string, x: number) => `<bpmn:callActivity id="${id}" name="${name}" calledElement="${RETURN_TASK_SERVICE_ID}">
      <bpmn:extensionElements>
        <nodeVisualInfo x="${x}" y="40" width="95" height="70"/>
        <activityType>InlineUserTask</activityType>
      </bpmn:extensionElements>
    </bpmn:callActivity>`;

const RETURNS_BPMN2 = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="returns:defs">
  <bpmn:process id="${RETURNS_BPD_ID}" name="Handle Returns">
    <bpmn:laneSet id="returns:lanes">
      <bpmn:lane id="returns:lane" name="Clerk">
        <bpmn:flowNodeRef>returns:start</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>returns:approve</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>returns:second</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>returns:end</bpmn:flowNodeRef>
        ${vis(0, 0, 800, 160)}
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="returns:start" name="Start">${vis(40, 63, 24, 24)}</bpmn:startEvent>
    ${inlineTask('returns:approve', 'Approve Return', 140)}
    ${inlineTask('returns:second', 'Second Look', 320)}
    <bpmn:endEvent id="returns:end" name="End">${vis(500, 63, 24, 24)}</bpmn:endEvent>
    <bpmn:sequenceFlow id="returns:f1" sourceRef="returns:start" targetRef="returns:approve"/>
    <bpmn:sequenceFlow id="returns:f2" sourceRef="returns:approve" targetRef="returns:second"/>
    <bpmn:sequenceFlow id="returns:f3" sourceRef="returns:second" targetRef="returns:end"/>
  </bpmn:process>
</bpmn:definitions>`;

const RETURNS_OBJECT = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <bpd id="${RETURNS_BPD_ID}" name="Handle Returns">
    <bpmn2Data>${escapeXml(RETURNS_BPMN2)}</bpmn2Data>
    <BusinessProcessDiagram id="returns:diagram">
      <pool id="returns:pool">
        <name>Pool</name>
        <dimension><size w="800" h="160"/></dimension>
        <lane id="returns:lane">
          <name>Clerk</name>
          <height>160</height>
          ${flowObject('returns:start', 40, 63)}
          ${flowObject('returns:approve', 140, 40)}
          ${flowObject('returns:second', 320, 40)}
          ${flowObject('returns:end', 500, 63)}
        </lane>
      </pool>
    </BusinessProcessDiagram>
  </bpd>
</teamworks>`;

/** A generated client-side human service: Start -> Coach -> End, named after its id. */
const generatedTaskService = (id: string) => `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${id}" name="${id}">
    <processType>10</processType>
    <isRootProcess>false</isRootProcess>
    <coachflow>
      <ns3:definitions xmlns:ns3="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:ext="http://example.com/synthetic/ext">
        <ns3:globalUserTask id="${id}:task" name="${id}">
          <ns3:extensionElements>
            <ext:userTaskImplementation id="${id}:impl">
              <ns3:startEvent id="${id}:start" name="Start"/>
              <ext:formTask id="${id}:coach" name="Coach"/>
              <ns3:endEvent id="${id}:end" name="End"/>
              <ns3:sequenceFlow id="${id}:f1" sourceRef="${id}:start" targetRef="${id}:coach"/>
              <ns3:sequenceFlow id="${id}:f2" sourceRef="${id}:coach" targetRef="${id}:end"/>
            </ext:userTaskImplementation>
          </ns3:extensionElements>
        </ns3:globalUserTask>
      </ns3:definitions>
    </coachflow>
  </process>
</teamworks>`;

/** The undercover agent service BAW made for "Return Arrived" (processType 9). */
const RETURN_UCA_SERVICE = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${RETURN_UCA_SERVICE_ID}" name="${RETURN_UCA_SERVICE_NAME}">
    <processType>9</processType>
    <isRootProcess>false</isRootProcess>
  </process>
</teamworks>`;

const RETURN_UCA_OBJECT = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <underCoverAgent id="${RETURN_UCA_ID}" name="Return Arrived">
    <processRef>/${RETURN_UCA_SERVICE_ID}</processRef>
    <ucaEventTypeRef>2115.1</ucaEventTypeRef>
    <schedType>2</schedType>
    <schedEventName>return-arrived</schedEventName>
    <implementationType>Variable</implementationType>
    <isEnabled>true</isEnabled>
    <queue>Async Queue</queue>
  </underCoverAgent>
</teamworks>`;

const withOtherIds = (xml: string) => xml.replaceAll(BPD_ID, OTHER_BPD_ID).replace(/\b(node|flow|lane):/g, '$1-b2:');

// ---------------------------------------------------------------------------
// Packed toolkits (`toolkits`)

/** Snapshot of "Synthetic Kit"; its entry is named after it, as BAW names them. */
export const KIT_SNAPSHOT_ID = '2064.00000000-0000-4000-8000-0000000000a0';
export const BASE_SNAPSHOT_ID = '2064.00000000-0000-4000-8000-0000000000b0';
export const KIT_ENTRY = `toolkits/${KIT_SNAPSHOT_ID}.zip`;
export const BASE_ENTRY = `toolkits/${BASE_SNAPSHOT_ID}.zip`;
/** Prefix of the app's references to Synthetic Kit (its dependency id without "2069."). */
export const KIT_PREFIX = '00000000-0000-4000-8000-0000000000d1';
/** Prefix of Synthetic Kit's references to Synthetic Base. */
export const BASE_PREFIX = '00000000-0000-4000-8000-0000000000d2';
export const NOTIFY_SERVICE_ID = '1.00000000-0000-4000-8000-000000000010';
export const SEND_NOTICE_ID = '1.00000000-0000-4000-8000-0000000000a1';
/** "Format Notice" of Synthetic Kit has the id of the app's "Apply Discount". */
export const FORMAT_NOTICE_ID = DISCOUNT_SERVICE_ID;
export const ESCALATE_BPD_ID = '25.00000000-0000-4000-8000-0000000000a2';
export const WRITE_LOG_ID = '1.00000000-0000-4000-8000-0000000000b1';
/** A service of Synthetic Kit's prefix that no toolkit holds. */
export const LOST_SERVICE_ID = '1.00000000-0000-4000-8000-0000000000af';

const dependencyXml = (prefix: string, name: string, shortName: string, snapshotId: string) =>
  `<dependency id="2069.${prefix}"><project id="2066.${shortName.toLowerCase()}" name="${name}" shortName="${shortName}" isToolkit="true" isSystem="false"/><branch id="2063.${shortName.toLowerCase()}" name="Main"/><snapshot id="${snapshotId}" name="1.0"/></dependency>`;
const KIT_DEPENDENCY = dependencyXml(KIT_PREFIX, 'Synthetic Kit', 'SYNKIT', KIT_SNAPSHOT_ID);

const toolkitPackageXml = (name: string, shortName: string, snapshotId: string, dependencies: string, objects: Array<[string, string, string]>) => `<?xml version="1.0" encoding="UTF-8"?>
<p:package buildVersion="8.6.6" fixPack="0" xmlns:p="http://example.com/synthetic/package">
  <target>
    <project id="2066.${shortName.toLowerCase()}" name="${name}" shortName="${shortName}" isToolkit="true" isSystem="false"/>
    <branch id="2063.${shortName.toLowerCase()}" name="Main"/>
    <snapshot id="${snapshotId}" name="1.0"/>
  </target>
  <dependencies>${dependencies}</dependencies>
  <objects>
${objects.map(([id, name, type]) => `    <object id="${id}" name="${name}" type="${type}"/>`).join('\n')}
  </objects>
</p:package>`;

/** A service flow that calls each of `calls` in turn: Start -> call... -> End. */
function callingService(id: string, name: string, key: string, calls: Array<{ name: string; ref: string }>): string {
  const steps = calls.map((c, i) => ({ ...c, node: `${key}:call${i}` }));
  const chain = [`${key}:start`, ...steps.map((c) => c.node), `${key}:end`];
  return `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${id}" name="${name}">
    <processType>12</processType>
    <bpmn2Model>
      <ns3:definitions xmlns:ns3="http://www.omg.org/spec/BPMN/20100524/MODEL">
        <ns3:process id="${key}">
          <ns3:startEvent id="${key}:start" name="Start">${vis(40, 100, 24, 24)}</ns3:startEvent>
${steps
  .map(
    (c, i) => `          <ns3:callActivity id="${c.node}" name="${c.name}" calledElement="${c.ref}">
            <ns3:extensionElements><nodeVisualInfo x="${120 + i * 150}" y="80" width="95" height="70"/><activityType>CalledProcess</activityType></ns3:extensionElements>
          </ns3:callActivity>`,
  )
  .join('\n')}
          <ns3:endEvent id="${key}:end" name="End">${vis(120 + steps.length * 150, 100, 24, 24)}</ns3:endEvent>
${chain
  .slice(1)
  .map((target, i) => `          <ns3:sequenceFlow id="${key}:flow${i}" sourceRef="${chain[i]}" targetRef="${target}"/>`)
  .join('\n')}
        </ns3:process>
      </ns3:definitions>
    </bpmn2Model>
  </process>
</teamworks>`;
}

const NOTIFY_SERVICE = callingService(NOTIFY_SERVICE_ID, 'Notify Customer', 'notify', [
  { name: 'Send', ref: `${KIT_PREFIX}/${SEND_NOTICE_ID}` },
  { name: 'Lost', ref: `${KIT_PREFIX}/${LOST_SERVICE_ID}` },
]);
const SEND_NOTICE = callingService(SEND_NOTICE_ID, 'Send Notice', 'send', [{ name: 'Format', ref: `/${FORMAT_NOTICE_ID}` }]);
const FORMAT_NOTICE = callingService(FORMAT_NOTICE_ID, 'Format Notice', 'format', [{ name: 'Log', ref: `${BASE_PREFIX}/${WRITE_LOG_ID}` }]);
const WRITE_LOG = callingService(WRITE_LOG_ID, 'Write Log', 'log', []);

const ESCALATE_BPMN2 = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="esc-defs">
  <bpmn:process id="${ESCALATE_BPD_ID}" name="Escalate Order">
    <bpmn:laneSet id="esc:laneSet">
      <bpmn:lane id="esc:lane" name="Kit Users">
        <bpmn:flowNodeRef>esc:start</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>esc:notify</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>esc:end</bpmn:flowNodeRef>
        ${vis(0, 0, 600, 200)}
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="esc:start" name="Start">${vis(60, 80, 24, 24)}</bpmn:startEvent>
    <bpmn:callActivity id="esc:notify" name="Notify" calledElement="/${SEND_NOTICE_ID}">
      <bpmn:extensionElements><nodeVisualInfo x="180" y="60" width="95" height="70"/><activityType>ServiceTask</activityType></bpmn:extensionElements>
    </bpmn:callActivity>
    <bpmn:endEvent id="esc:end" name="End">${vis(360, 80, 24, 24)}</bpmn:endEvent>
    <bpmn:sequenceFlow id="esc:flow:start" sourceRef="esc:start" targetRef="esc:notify"/>
    <bpmn:sequenceFlow id="esc:flow:end" sourceRef="esc:notify" targetRef="esc:end"/>
  </bpmn:process>
</bpmn:definitions>`;

const ESCALATE_OBJECT = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <bpd id="${ESCALATE_BPD_ID}" name="Escalate Order">
    <bpmn2Data>${escapeXml(ESCALATE_BPMN2)}</bpmn2Data>
    <BusinessProcessDiagram id="esc:diagram">
      <pool id="esc:pool">
        <name>Pool</name>
        <dimension><size w="600" h="200"/></dimension>
        <lane id="esc:lane">
          <name>Kit Users</name>
          <height>200</height>
          ${flowObject('esc:start', 60, 80)}
          ${flowObject('esc:notify', 180, 60)}
          ${flowObject('esc:end', 360, 80)}
        </lane>
      </pool>
    </BusinessProcessDiagram>
  </bpd>
</teamworks>`;

/** Objects Synthetic Kit also holds with `scripting`: a business object, an EPV and an environment variable set. */
export const KIT_NOTICE_BO_ID = '12.00000000-0000-4000-8000-0000000000a3';
export const KIT_EPV_ID = '21.00000000-0000-4000-8000-0000000000a4';
export const KIT_ENV_ID = '62.00000000-0000-4000-8000-0000000000a5';
export const KIT_FORMAT_SERVICE_ID = '1.00000000-0000-4000-8000-0000000000a6';

/** A toolkit service flow whose script uses let (not ES5). */
const KIT_FORMAT_SERVICE = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <process id="${KIT_FORMAT_SERVICE_ID}" name="Format Label">
    <processType>12</processType>
    <bpmn2Model>
      <definitions>
        <process id="kit-format">
          <startEvent id="kit-format:start" name="Start"/>
          <scriptTask id="kit-format:script" name="Format" scriptFormat="text/x-javascript"><script>let label = "kit";
tw.local.label = label;</script></scriptTask>
          <sequenceFlow id="kit-format:flow" sourceRef="kit-format:start" targetRef="kit-format:script"/>
        </process>
      </definitions>
    </bpmn2Model>
  </process>
</teamworks>`;

const KIT_NOTICE_BO = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <twClass id="${KIT_NOTICE_BO_ID}" name="Notice">
    <type>1</type>
    <definition>
      <property><name>text</name><classRef>/${STRING}</classRef><arrayProperty>false</arrayProperty><propertyDefault>hello</propertyDefault><propertyRequired>false</propertyRequired><propertyHidden>false</propertyHidden></property>
    </definition>
  </twClass>
</teamworks>`;

const KIT_EPV = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <epv id="${KIT_EPV_ID}" name="KitSettings">
    <EPV_VAR><epvVarId>2013.kit-retries</epvVarId><name>retries</name><varName>retries</varName><variableTypeRef>/12.3fa0d7a0-828a-4d60-99cc-db5ed143fc2d</variableTypeRef><defaultValue>2</defaultValue><seq>1</seq></EPV_VAR>
  </epv>
</teamworks>`;

const KIT_ENV = `<?xml version="1.0" encoding="UTF-8"?>
<teamworks>
  <environmentVariableSet id="${KIT_ENV_ID}" name="Environment Variables">
    <envVar name="KIT_URL"><envVarId>2094.kit-url</envVarId><envVarTypeId>2106.0</envVarTypeId><defaultValue>https://kit.example.test</defaultValue></envVar>
  </environmentVariableSet>
</teamworks>`;

/** Synthetic Kit as packed in the export: a TWX of its own (with `scripting`, also a business object, an EPV and environment variables). */
export async function syntheticKitBytes(options: Pick<SyntheticOptions, 'scripting'> = {}): Promise<Uint8Array> {
  const zip = new JSZip();
  const objects: Array<[string, string, string]> = [
    [SEND_NOTICE_ID, 'Send Notice', 'process'],
    [FORMAT_NOTICE_ID, 'Format Notice', 'process'],
    [ESCALATE_BPD_ID, 'Escalate Order', 'bpd'],
  ];
  if (options.scripting) {
    objects.push(
      [KIT_NOTICE_BO_ID, 'Notice', 'twClass'],
      [KIT_EPV_ID, 'KitSettings', 'epv'],
      [KIT_ENV_ID, 'Environment Variables', 'environmentVariableSet'],
      [KIT_FORMAT_SERVICE_ID, 'Format Label', 'process'],
    );
  }
  zip.file('META-INF/package.xml', toolkitPackageXml('Synthetic Kit', 'SYNKIT', KIT_SNAPSHOT_ID, dependencyXml(BASE_PREFIX, 'Synthetic Base', 'SYNBASE', BASE_SNAPSHOT_ID), objects));
  zip.file(`objects/${SEND_NOTICE_ID}.xml`, SEND_NOTICE);
  zip.file(`objects/${FORMAT_NOTICE_ID}.xml`, FORMAT_NOTICE);
  zip.file(`objects/${ESCALATE_BPD_ID}.xml`, ESCALATE_OBJECT);
  if (options.scripting) {
    zip.file(`objects/${KIT_NOTICE_BO_ID}.xml`, KIT_NOTICE_BO);
    zip.file(`objects/${KIT_EPV_ID}.xml`, KIT_EPV);
    zip.file(`objects/${KIT_ENV_ID}.xml`, KIT_ENV);
    zip.file(`objects/${KIT_FORMAT_SERVICE_ID}.xml`, KIT_FORMAT_SERVICE);
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** Synthetic Base as packed in the export. */
export async function syntheticBaseBytes(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('META-INF/package.xml', toolkitPackageXml('Synthetic Base', 'SYNBASE', BASE_SNAPSHOT_ID, '', [[WRITE_LOG_ID, 'Write Log', 'process']]));
  zip.file(`objects/${WRITE_LOG_ID}.xml`, WRITE_LOG);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** The export as zip bytes. */
export async function syntheticTwxBytes(options: SyntheticOptions = {}): Promise<Uint8Array> {
  const zip = new JSZip();
  const bpdId = options.otherIds ? OTHER_BPD_ID : BPD_ID;
  let packageXml = options.extended ? PACKAGE_XML.replace('\n  </objects>', `${EXTENDED_OBJECTS}${EXTENDED_DATA_OBJECTS}\n  </objects>`) : PACKAGE_XML;
  if (options.toolkits) {
    packageXml = packageXml
      .replace('<dependencies/>', `<dependencies>${KIT_DEPENDENCY}</dependencies>`)
      .replace('\n  </objects>', `\n    <object id="${NOTIFY_SERVICE_ID}" name="Notify Customer" type="process"/>\n  </objects>`);
  }
  if (options.generated) packageXml = packageXml.replace('\n  </objects>', `${GENERATED_OBJECTS}\n  </objects>`);
  if (options.scripting) packageXml = packageXml.replace('\n  </objects>', `${SCRIPTING_OBJECTS}\n  </objects>`);
  if (options.characterReferences) packageXml = packageXml.replace('\n  </objects>', `${CHARACTER_REFERENCE_OBJECTS}\n  </objects>`);
  if (options.scenarios) packageXml = packageXml.replace('\n  </objects>', `${SCENARIO_OBJECTS}\n  </objects>`);
  if (options.usability) packageXml = packageXml.replace('\n  </objects>', `${USABILITY_OBJECTS}\n  </objects>`);
  if (options.dataFlow) packageXml = packageXml.replace('\n  </objects>', `${DATA_FLOW_OBJECTS}\n  </objects>`);
  zip.file('META-INF/package.xml', options.otherIds ? withOtherIds(packageXml) : packageXml);
  const bpd = options.subProcess ? withSubProcesses(BPD_OBJECT) : BPD_OBJECT;
  zip.file(`objects/${bpdId}.xml`, options.otherIds ? withOtherIds(bpd) : bpd);
  if (options.subProcess) {
    zip.file(`objects/25.${CHECK_STOCK_ID}.xml`, CHECK_STOCK_OBJECT);
    zip.file(`objects/25.${ON_ERROR_ID}.xml`, ON_ERROR_OBJECT);
  }
  zip.file(`objects/${PRICE_SERVICE_ID}.xml`, PRICE_SERVICE);
  zip.file(`objects/${DISCOUNT_SERVICE_ID}.xml`, DISCOUNT_SERVICE);
  if (options.extended) {
    zip.file(`objects/${ROUTE_SERVICE_ID}.xml`, ROUTE_SERVICE);
    zip.file(`objects/${EDIT_SERVICE_ID}.xml`, EDIT_SERVICE);
    zip.file(`objects/${CARRIER_SERVICE_ID}.xml`, CARRIER_SERVICE);
    zip.file(`objects/${TRACK_BPD_ID}.xml`, TRACK_OBJECT);
    zip.file(`objects/${PARCEL_BO_ID}.xml`, PARCEL_OBJECT);
    zip.file(`objects/${SHIPPING_EPV_ID}.xml`, SHIPPING_EPV_OBJECT);
    zip.file(`objects/${ENV_SET_ID}.xml`, ENV_OBJECT);
    zip.file(`objects/${CARRIER_UCA_ID}.xml`, CARRIER_UCA_OBJECT);
    zip.file(`objects/${NIGHTLY_UCA_ID}.xml`, NIGHTLY_UCA_OBJECT);
    zip.file(`objects/${CLERKS_ID}.xml`, CLERKS_OBJECT);
  }
  if (options.generated) {
    zip.file(`objects/${RETURNS_BPD_ID}.xml`, RETURNS_OBJECT);
    zip.file(`objects/${RETURN_TASK_SERVICE_ID}.xml`, generatedTaskService(RETURN_TASK_SERVICE_ID));
    zip.file(`objects/${ORPHAN_TASK_SERVICE_ID}.xml`, generatedTaskService(ORPHAN_TASK_SERVICE_ID));
    zip.file(`objects/${RETURN_UCA_SERVICE_ID}.xml`, RETURN_UCA_SERVICE);
    zip.file(`objects/${RETURN_UCA_ID}.xml`, RETURN_UCA_OBJECT);
  }
  if (options.scripting) {
    zip.file(`objects/${SHIP_SERVICE_ID}.xml`, SHIP_SERVICE);
    zip.file(`objects/${PACKAGE_BO_ID}.xml`, PACKAGE_OBJECT);
    zip.file(`objects/${RULES_EPV_ID}.xml`, RULES_EPV_OBJECT);
    zip.file(`objects/${SHIP_ENV_ID}.xml`, SHIP_ENV_OBJECT);
    zip.file(`objects/${DISPATCH_BPD_ID}.xml`, DISPATCH_OBJECT);
    zip.file(`objects/${HELPER_A_ID}.xml`, helperService(HELPER_A_ID, 'a'));
    zip.file(`objects/${HELPER_B_ID}.xml`, helperService(HELPER_B_ID, 'b'));
  }
  if (options.characterReferences) zip.file(`objects/${ADDRESS_SERVICE_ID}.xml`, ADDRESS_SERVICE);
  if (options.scenarios) zip.file(`objects/${QUOTE_SERVICE_ID}.xml`, QUOTE_SERVICE);
  if (options.usability) zip.file(`objects/${DIGEST_SERVICE_ID}.xml`, DIGEST_SERVICE);
  if (options.dataFlow) {
    zip.file(`objects/${DATA_FLOW_SERVICE_ID}.xml`, dataFlowService(options.dataFlow === true ? 'base' : options.dataFlow));
    zip.file(`objects/${BOOK_ROUND_SERVICE_ID}.xml`, BOOK_ROUND_SERVICE);
  }
  if (options.toolkits) {
    zip.file(`objects/${NOTIFY_SERVICE_ID}.xml`, NOTIFY_SERVICE);
    zip.file(KIT_ENTRY, await syntheticKitBytes({ scripting: options.scripting }));
    zip.file(BASE_ENTRY, await syntheticBaseBytes());
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** The export as read by the archive reader (before the raw model), e.g. to change an object's XML in a test. */
export async function syntheticTwxContent(options: SyntheticOptions = {}): Promise<TwxArchiveContent> {
  return readTwxArchive(await syntheticTwxBytes(options), SYNTHETIC_FILE);
}

/** The export opened with openTwx. */
export async function syntheticTwx(options: SyntheticOptions = {}): Promise<TwxFile> {
  return openTwx(await syntheticTwxBytes(options), { path: SYNTHETIC_FILE });
}
