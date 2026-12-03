// What the conversion of one TWX export into Lanescope's model shares: the
// export opened with twx-kit, the warnings shown to the user (each once), the
// callees as the viewer names them, and the services read one level deep
// (CalleeInternals), each read once and cached.

import { localRef, type TwxFile, type TwxIssue, type TwxService } from 'twx-kit';
import { docText } from 'twx-kit/text';
import type { CalleeInternals, DataField, DataType } from '../model/model';
import { serviceInternals } from './serviceReader';

/** A callee's parameter as the viewer shows it. */
export interface CalleeParameter {
  /** processParameterId (2055.…) or bpdParameterId (2007.…). */
  id: string;
  name: string;
  direction: 'input' | 'output';
  /** Raw classId, e.g. "4a3c…/12.db884a3c-…". */
  typeRef?: string;
  /** Resolved type name, e.g. "String" or "OrderRequest". */
  typeName?: string;
  isList: boolean;
}

export interface CalleeInfo {
  id: string;
  name: string;
  /** Readable kind, e.g. "Service flow" or "Process". */
  kind: string;
  /** processType of a service (12 for a service flow); undefined for a BPD. */
  processType?: string;
  /** True for objects BAW generates and names after their own id (the UI of an inline user task). */
  generated: boolean;
  /** Parameters in signature order (inputs and outputs). */
  parameters: CalleeParameter[];
}

/** processType of a service object, as the viewer names it. */
const PROCESS_TYPES: Readonly<Record<string, string>> = {
  '9': 'Undercover agent service',
  '10': 'Client-side human service',
  '11': 'External service',
  '12': 'Service flow',
  '13': 'Deployment service',
};

/** Issue codes of twx-kit's coach view and toolkit reads, and the text Lanescope shows for each. */
function controlTypeWarning(issue: TwxIssue): string | undefined {
  switch (issue.code) {
    case 'object-unreadable':
      return `objects/${issue.objectId}.xml could not be read; the control type is not shown.`;
    case 'toolkits-unreadable':
      return issue.message.replace(/\.$/, '; control types from them are not shown.');
    case 'toolkit-package-invalid':
      return 'The package.xml of a packed toolkit could not be parsed; control types from it are not shown.';
    case 'toolkit-unreadable':
      return issue.message;
    default:
      return undefined;
  }
}

export class TwxConversion {
  private readonly callees = new Map<string, CalleeInfo | undefined>();
  private readonly insides = new Map<string, CalleeInternals | undefined>();
  private readonly warned = new Set<string>();
  /** Problems found while converting services and naming control types, each reported once. */
  readonly warnings: string[] = [];
  /** Issues of the twx-kit resolver already looked at. */
  private seenIssues: number;

  constructor(readonly file: TwxFile) {
    this.seenIssues = file.resolver.issues.length;
  }

  /** Adds a warning unless the same text was reported before. */
  warn(message: string): void {
    if (this.warned.has(message)) return;
    this.warned.add(message);
    this.warnings.push(message);
  }

  /** The service object (1.…) read into the raw model; undefined for any other object or one not in the export. */
  service(id: string): TwxService | undefined {
    const model = this.file.readObjectNow(id);
    return model?.kind === 'service' ? model : undefined;
  }

  /** Name of an object from its XML, else from package.xml. */
  objectName(id: string): string | undefined {
    return this.file.resolver.objectName(id);
  }

  /** Name of a type reference (classId, classRef or itemSubjectRef). */
  typeName(ref: string | undefined): string | undefined {
    return this.file.resolver.typeName(ref);
  }

  /** Ids of every service object (1.…) of the export, as they are stored. */
  serviceIds(): string[] {
    return this.file.resolver.serviceIds();
  }

  /** True when the export holds a readable object file with this id. */
  hasObject(id: string): boolean {
    return this.file.resolver.element(id) !== undefined;
  }

  /** The service (1.…) or BPD (25.…) a call activity calls; undefined when the export does not hold it. */
  callee(ref: string): CalleeInfo | undefined {
    const id = localRef(ref);
    if (!this.callees.has(id)) {
      const raw = this.file.resolver.callee(id);
      this.callees.set(
        id,
        raw && {
          id: raw.id,
          name: raw.name,
          kind:
            raw.objectKind === 'bpd'
              ? 'Process'
              : raw.processType
                ? (PROCESS_TYPES[raw.processType] ?? `Service (processType ${raw.processType})`)
                : 'Service',
          ...(raw.processType !== undefined ? { processType: raw.processType } : {}),
          generated: raw.generated,
          parameters: raw.parameters.map((p) => {
            const param: CalleeParameter = { id: p.id, name: p.name, direction: p.direction, isList: p.isList };
            if (p.type) {
              param.typeRef = p.type.raw;
              const typeName = this.typeName(p.type.raw);
              if (typeName) param.typeName = typeName;
            }
            return param;
          }),
        },
      );
    }
    return this.callees.get(id);
  }

  /**
   * What a called service (1.…) holds, one level deep; undefined for a BPD,
   * a service not in the export, or a service kind that is not read. Read on
   * first use and cached: a service called many times is read once.
   * Control types of its coaches resolve with resolveControlTypes().
   */
  internals(ref: string): CalleeInternals | undefined {
    const id = localRef(ref);
    if (!this.insides.has(id)) {
      const service = id.startsWith('1.') ? this.service(id) : undefined;
      this.insides.set(id, service ? serviceInternals(service, this) : undefined);
    }
    return this.insides.get(id);
  }

  /** Objects of the packed toolkits by id (their names), from their package.xml; read once, on first use. */
  private toolkitObjects: Promise<Map<string, string | undefined>> | undefined;

  /** The object `id` of a packed toolkit, when one holds it. Only the toolkits' package.xml is read. */
  async toolkitObject(id: string): Promise<{ name?: string } | undefined> {
    this.toolkitObjects ??= this.file.toolkitPackages().then(
      (packages) => new Map(packages.flatMap((p) => p.objects.map((o) => [o.id, o.name] as const))),
      () => new Map(),
    );
    const objects = await this.toolkitObjects;
    if (!objects.has(id)) return undefined;
    const name = objects.get(id);
    return name !== undefined ? { name } : {};
  }

  /** Every service whose internals were read so far. */
  readInternals(): CalleeInternals[] {
    return [...this.insides.values()].filter((i): i is CalleeInternals => i !== undefined);
  }

  /**
   * Sets the type of every coach control from the coach view it uses (the
   * app's own coach views, then the packed toolkits, opened only when
   * needed). A view that does not resolve leaves the type empty.
   */
  async resolveControlTypes(internals: CalleeInternals[]): Promise<void> {
    const controls = internals.flatMap((i) => i.coaches ?? []).flatMap((c) => c.controls);
    for (const control of controls) {
      if (control.type !== undefined || control.viewRef === undefined) continue;
      const name = await this.file.resolver.coachViewName(control.viewRef);
      this.takeResolverIssues();
      if (name) control.type = name;
    }
  }

  /** Turns the new coach view and toolkit issues of the resolver into warnings. */
  private takeResolverIssues(): void {
    const issues = this.file.resolver.issues;
    for (; this.seenIssues < issues.length; this.seenIssues++) {
      const text = controlTypeWarning(issues[this.seenIssues]);
      if (text) this.warn(text);
    }
  }

  /** The app's business objects (objects/12.*.xml, read by twx-kit) as data types, sorted by name. */
  dataTypes(): DataType[] {
    const out: DataType[] = [];
    for (const id of this.file.preloadedIds()) {
      if (!id.startsWith('12.')) continue;
      const bo = this.file.readObjectNow(id);
      if (bo?.kind !== 'businessObject') continue;
      const fields: DataField[] = bo.fields.map((f) => ({
        name: f.name,
        type: this.typeName(f.type?.raw) ?? f.type?.id ?? '',
        required: f.required,
        list: f.isList,
      }));
      const type: DataType = { name: bo.name || bo.id, fields };
      const doc = docText(bo.documentation);
      if (doc) type.documentation = doc;
      out.push(type);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }
}
