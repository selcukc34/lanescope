// Converts a whole .twx export, opened with twx-kit, into the shared model:
// every BPD with a diagram becomes a Process, the app's business objects
// become data types. A service a BPD calls is converted one level deep
// (./serviceReader); its diagram, and the diagrams of the services it calls,
// are read when the viewer opens them (./calleeDiagrams, through twx-kit's
// lazy object reads). Of the packed toolkits only package.xml is read, and
// only to name the coach views that controls use.

import { openTwx, type TwxDependency, type TwxFile, TwxReadError, type TwxLimits } from 'twx-kit';
import { DoctypeError, hasDoctype } from 'twx-kit/xml-guard';
import { doctypeOpenErrorMessage, doctypeSkippedWarning } from '../input/doctypeMessages';
import type { ProcessPackage, Process } from '../model/model';
import { readBpd } from './bpdReader';
import { TwxCalleeDiagrams } from './calleeDiagrams';
import { TwxConversion } from './context';

/** Reads a .twx file from disk into the shared model. */
export async function readTwxPackage(filePath: string, limits: Partial<TwxLimits> = {}): Promise<ProcessPackage> {
  return twxToProcessPackage(await openTwx(filePath, { limits }));
}

/** Converts an export opened with twx-kit's openTwx into the shared model. */
export async function twxToProcessPackage(file: TwxFile): Promise<ProcessPackage> {
  const warnings = file.archive.issues.map((i) => i.message);
  const info = file.archive.package;
  const ctx = new TwxConversion(file);

  // Objects rejected for a DOCTYPE, by name (from package.xml) and path; their content is never parsed or quoted.
  const label = (id: string) => {
    const name = file.resolver.declaredName(id);
    return name ? `"${name}" (objects/${id}.xml)` : `objects/${id}.xml`;
  };
  const rejectedBpds: string[] = [];
  const rejectedOthers: string[] = [];
  for (const id of file.preloadedIds()) {
    // BPDs are checked below, where a DOCTYPE in the embedded BPMN2 model is found as well.
    if (!id.startsWith('25.') && hasDoctype(file.preloadedXml(id)!)) rejectedOthers.push(label(id));
  }

  const processes: Process[] = [];
  for (const id of file.preloadedIds()) {
    if (!id.startsWith('25.')) continue;
    let result;
    try {
      result = readBpd(file.preloadedXml(id)!, ctx, (other) => file.preloadedXml(other));
    } catch (err) {
      if (err instanceof DoctypeError) rejectedBpds.push(label(id));
      else warnings.push(`Cannot read objects/${id}.xml: ${(err as Error).message}`);
      continue;
    }
    if (result.kind === 'rejected') {
      rejectedBpds.push(label(id));
    } else if (result.kind === 'process') {
      processes.push(result.process);
      warnings.push(...result.warnings);
    } else if (result.kind === 'skipped') {
      warnings.push(result.warning);
    }
    // Embedded (event) subprocess objects are drawn inside their parent BPD.
  }
  if (processes.length === 0 && rejectedBpds.length > 0) {
    throw new TwxReadError(doctypeOpenErrorMessage(rejectedBpds));
  }
  if (processes.length === 0) {
    throw new TwxReadError('The TWX export does not contain a business process definition (BPD) with a diagram.');
  }
  const rejected = [...rejectedBpds, ...rejectedOthers];
  if (rejected.length > 0) warnings.push(doctypeSkippedWarning(rejected, 'object'));
  await ctx.resolveControlTypes(ctx.readInternals());
  warnings.push(...ctx.warnings);
  processes.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  const version = info?.format.buildVersion
    ? `${info.format.buildVersion}${info.format.fixPack ? `.${info.format.fixPack}` : ''}`
    : undefined;

  return {
    source: {
      path: file.archive.path,
      format: 'twx',
      bpmnFile: '',
      xsdFiles: [],
      exporter: 'IBM BAW',
      ...(version ? { exporterVersion: version } : {}),
      twx: {
        ...(info?.project.name ? { app: info.project.name } : {}),
        ...(info?.snapshot?.name ? { snapshot: info.snapshot.name } : {}),
        toolkits: (info?.dependencies ?? []).map(dependencyLabel),
        packedToolkits: file.archive.packedToolkits.length,
      },
    },
    processes,
    dataTypes: ctx.dataTypes(),
    warnings,
    calleeDiagrams: new TwxCalleeDiagrams(ctx),
  };
}

/** A toolkit dependency as the viewer shows it, e.g. "System Data 8.6.0.0". */
export function dependencyLabel(d: TwxDependency): string {
  const name = d.project.name ?? d.project.shortName ?? d.project.id ?? d.prefix ?? 'Unknown toolkit';
  return d.snapshot.name ? `${name} ${d.snapshot.name}` : name;
}
