// Reads META-INF/package.xml of a TWX (or of a packed toolkit) into
// TwxPackageInfo: the app's identity, its toolkit dependencies and the
// declared object list. Verified on BAW 8.6.6 exports.

import type { TwxDependency, TwxObjectEntry, TwxObjectKind, TwxPackageInfo, TwxProject } from './model';
import { attr, child, children, parseXml, type XmlElement } from './xml';

export const DEPENDENCY_ID_PREFIX = '2069.';

/** Object kinds by id prefix (the part before the first "."), as seen in BAW 8.6.6 exports. */
const OBJECT_KINDS: Readonly<Record<string, TwxObjectKind>> = {
  '25': 'bpd',
  '1': 'service',
  '12': 'businessObject',
  '21': 'epv',
  '62': 'environmentVariables',
  '4': 'uca',
  '24': 'participant',
  '64': 'coachView',
  '61': 'managedAsset',
  '63': 'projectDefaults',
  '14': 'trackingGroup',
  '6023': 'externalServiceFile',
  '51': 'userAttributeDefinition',
  '50': 'resourceBundleGroup',
  '72': 'uiTheme',
  '2051': 'restService',
};

/** The kind of an object by its id ("25.…" is a BPD); "unknown" for a prefix not seen before. */
export function objectKindOf(id: string): TwxObjectKind {
  return OBJECT_KINDS[id.slice(0, id.indexOf('.'))] ?? 'unknown';
}

const isTrue = (value: string | undefined) => value?.toLowerCase() === 'true';

function project(el: XmlElement | undefined): TwxProject {
  const out: TwxProject = {
    isToolkit: isTrue(attr(el, 'isToolkit') ?? attr(el, 'toolkit')),
    isSystem: isTrue(attr(el, 'isSystem')),
  };
  const id = attr(el, 'id');
  const name = attr(el, 'name');
  const shortName = attr(el, 'shortName');
  if (id !== undefined) out.id = id;
  if (name !== undefined) out.name = name;
  if (shortName !== undefined) out.shortName = shortName;
  return out;
}

function namedRef(el: XmlElement | undefined): { id?: string; name?: string } {
  const out: { id?: string; name?: string } = {};
  const id = attr(el, 'id');
  const name = attr(el, 'name');
  if (id !== undefined) out.id = id;
  if (name !== undefined) out.name = name;
  return out;
}

/**
 * Parses package.xml. Throws on XML that is not well formed. Objects are
 * returned in document order with `inArchive` false; the archive reader
 * sets it for the object files it finds.
 */
export function readPackageXml(xml: string): TwxPackageInfo {
  const root = parseXml(xml);
  const target = child(root, 'target');

  const dependencies: TwxDependency[] = children(child(root, 'dependencies'), 'dependency').map((d) => {
    const id = attr(d, 'id');
    const prefix = id?.startsWith(DEPENDENCY_ID_PREFIX) ? id.slice(DEPENDENCY_ID_PREFIX.length) : id;
    return { ...(prefix !== undefined ? { prefix } : {}), project: project(child(d, 'project')), snapshot: namedRef(child(d, 'snapshot')) };
  });

  const objects: TwxObjectEntry[] = [];
  const seen = new Set<string>();
  for (const o of children(child(root, 'objects'), 'object')) {
    const id = attr(o, 'id');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const entry: TwxObjectEntry = { id, kind: objectKindOf(id), inArchive: false };
    const name = attr(o, 'name');
    const type = attr(o, 'type');
    const versionId = attr(o, 'versionId');
    if (name !== undefined) entry.name = name;
    if (type !== undefined) entry.declaredType = type;
    if (versionId !== undefined) entry.versionId = versionId;
    objects.push(entry);
  }

  const format: TwxPackageInfo['format'] = {};
  const buildId = attr(root, 'buildId');
  const buildVersion = attr(root, 'buildVersion') ?? attr(root, 'productVersion') ?? attr(root, 'version');
  const fixPack = attr(root, 'fixPack');
  const buildDescription = attr(root, 'buildDescription');
  if (buildId !== undefined) format.buildId = buildId;
  if (buildVersion !== undefined) format.buildVersion = buildVersion;
  if (fixPack !== undefined) format.fixPack = fixPack;
  if (buildDescription !== undefined) format.buildDescription = buildDescription;

  const info: TwxPackageInfo = { format, project: project(child(target, 'project')), dependencies, objects };
  const branch = child(target, 'branch');
  const snapshot = child(target, 'snapshot');
  if (branch) info.branch = namedRef(branch);
  if (snapshot) info.snapshot = namedRef(snapshot);
  return info;
}
