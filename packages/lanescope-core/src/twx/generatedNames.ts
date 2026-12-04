// Names for the services BAW generates and names after their own id (twx-kit
// marks them `generated`): the client-side human service of an inline user
// task, and the service of an undercover agent (UCA). Their XML and
// package.xml hold no other name, and BAW's Process Designer does not show
// them as objects of their own: a user sees "the user task of Approve Order".
// The viewer names them after what owns them, the same everywhere (Contents,
// Calls, Search, breadcrumb, Details); the id stays in Details' Id row.

import { localRef, type TwxFile } from 'twx-kit/core';

/** What owns a generated service: an activity that calls it, or a UCA that runs it. */
export interface ServiceOwner {
  name: string;
  /** inlineUserTask: an inline (or other) user task; activity: any other call; uca: an undercover agent. */
  kind: 'inlineUserTask' | 'activity' | 'uca';
}

const SUFFIX: Record<ServiceOwner['kind'], string> = {
  inlineUserTask: 'inline user task',
  activity: 'generated service',
  uca: 'UCA service',
};

/**
 * The name the viewer shows for a generated service of `kind` (e.g.
 * "Client-side human service"): its first owner's name and what the owner
 * makes of it, e.g. "Approve Order (inline user task)" or "Order Arrived
 * (UCA service)"; ", …" after the name when other owners have other names.
 * Without an owner: "Unnamed client-side human service".
 */
export function generatedServiceName(kind: string, owners: readonly ServiceOwner[]): string {
  const named = owners.filter((o) => o.name.trim().length > 0);
  if (named.length === 0) {
    const what = /^Service \(processType/.test(kind) || kind.trim() === '' ? 'service' : kind.trim().toLowerCase();
    return `Unnamed ${what}`;
  }
  const first = named[0];
  const more = named.some((o) => o.name.trim() !== first.name.trim());
  return `${first.name.trim()}${more ? ', …' : ''} (${SUFFIX[first.kind]})`;
}

/**
 * The owners of every service the activities of the file's BPDs call and
 * every service its UCAs run, by service id. Activities come first, BPD by
 * BPD (sorted by name, then id) in document order; then the UCAs, sorted by
 * name. References with a toolkit prefix are left out (they name a
 * toolkit's object). Reads the UCAs (small objects) on demand.
 */
export async function serviceOwners(file: TwxFile, isToolkitRef: (ref: string) => boolean): Promise<Map<string, ServiceOwner[]>> {
  const owners = new Map<string, ServiceOwner[]>();
  const add = (id: string, owner: ServiceOwner) => owners.set(id, [...(owners.get(id) ?? []), owner]);

  const bpds = file
    .preloadedIds()
    .filter((id) => id.startsWith('25.'))
    .map((id) => file.readObjectNow(id))
    .flatMap((o) => (o?.kind === 'bpd' ? [o] : []))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  for (const bpd of bpds) {
    for (const node of bpd.nodes) {
      if (node.kind !== 'call' || !node.calledElement || isToolkitRef(node.calledElement.raw)) continue;
      const userTask = node.activityType === 'InlineUserTask' || node.activityType === 'UserTask';
      add(localRef(node.calledElement.raw), { name: node.name, kind: userTask ? 'inlineUserTask' : 'activity' });
    }
  }

  const ucas = [];
  for (const entry of file.archive.objects) {
    if (entry.kind !== 'uca' || !entry.inArchive) continue;
    const uca = await file.readObject(entry.id);
    if (uca?.kind === 'uca' && uca.service && !isToolkitRef(uca.service.raw)) ucas.push({ name: uca.name, service: localRef(uca.service.raw), id: uca.id });
  }
  ucas.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  for (const uca of ucas) add(uca.service, { name: uca.name, kind: 'uca' });
  return owners;
}
