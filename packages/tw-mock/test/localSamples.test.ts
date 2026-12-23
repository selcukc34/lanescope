// The maintainer's sample exports (local/fixtures/tw-mock-sample.twx and
// tw-mock-sample-2.twx, never committed): loading with the packed toolkits,
// compiling every script, assignment and condition without running it, a
// BPD pre-assignment run, and (second sample) the service walked from its
// start to its gateway in each environment type; the strict ES5 check and
// extract; and (second sample) YAML test files made up for it, run with
// `tw-mock test`. Skipped when the files are not there (CI). Writes counts
// only (no names or values) to local/output/tw-mock/, the extracted scripts
// to local/output/tw-mock/extract/<sample>/ and the YAML project to
// local/output/tw-mock/yaml/<sample>/.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import type { TwxNode, TwxProcess, TwxService } from 'twx-kit';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { extractScripts, loadTwx, nativeListMessage, runCli, type TwMockApp } from '../src/index';
import { LOCAL_FIXTURE_DIR, LOCAL_OUTPUT_DIR } from './localFixtures';

const SAMPLES = ['tw-mock-sample.twx', 'tw-mock-sample-2.twx'];

/** The services and BPDs of an export that have a model (sub-process diagram objects left out). */
function flowObjects(app: TwMockApp): Array<TwxService | TwxProcess> {
  return app.twx.archive.objects
    .filter((e) => e.inArchive && (e.kind === 'service' || e.kind === 'bpd'))
    .map((e) => app.twx.readObjectNow(e.id))
    .filter((m): m is TwxService | TwxProcess => (m?.kind === 'service' || m?.kind === 'bpd') && m.hasModel && !(m.kind === 'bpd' && m.parentBpdId));
}

const runnerOf = (app: TwMockApp, m: TwxService | TwxProcess) => (m.kind === 'service' ? app.service(m.id) : app.process(m.id));

for (const sample of SAMPLES) {
  const file = LOCAL_FIXTURE_DIR ? path.join(LOCAL_FIXTURE_DIR, sample) : undefined;
  describe.skipIf(!file || !existsSync(file))(`local sample ${sample}`, () => {
    it('loads with its toolkits and compiles every server script, pre/post script, BPD assignment and gateway condition', async () => {
      const started = Date.now();
      const app = await loadTwx(file!);
      const loadMs = Date.now() - started;
      const counts = { scripts: 0, prePost: 0, assignments: 0, gateways: 0 };
      for (const m of flowObjects(app)) {
        const runner = runnerOf(app, m);
        const clientSide = m.kind === 'service' && m.serviceType === 'clientSideHumanService';
        for (const n of m.nodes as TwxNode[]) {
          if (n.kind === 'script' && n.script?.kind === 'server') {
            runner.script(n.id).compile();
            counts.scripts++;
          }
          if (n.kind === 'gateway' && n.gatewayType === 'exclusive') {
            runner.gateway(n.id).compile();
            counts.gateways++;
          }
          if (clientSide) continue;
          const holder = n as { preAssignment?: unknown; postAssignment?: unknown; preAssignments?: unknown[]; postAssignments?: unknown[] };
          if (holder.preAssignment || holder.preAssignments?.length) {
            runner.preAssignment(n.id).compile();
            counts[m.kind === 'bpd' ? 'assignments' : 'prePost']++;
          }
          if (holder.postAssignment || holder.postAssignments?.length) {
            runner.postAssignment(n.id).compile();
            counts[m.kind === 'bpd' ? 'assignments' : 'prePost']++;
          }
        }
      }
      expect(counts.scripts + counts.prePost + counts.assignments).toBeGreaterThan(0);
      if (LOCAL_OUTPUT_DIR) {
        mkdirSync(LOCAL_OUTPUT_DIR, { recursive: true });
        const summary = { sample, loadMs, toolkits: app.twx.toolkits().length, businessObjects: app.registry.byName.size, warnings: app.warnings.length, ...counts };
        writeFileSync(path.join(LOCAL_OUTPUT_DIR, `${sample}.summary.json`), `${JSON.stringify(summary, null, 2)}\n`);
      }
    }, 120_000);

    it('runs the pre-assignments of a BPD activity in order', async () => {
      const app = await loadTwx(file!);
      const bpd = flowObjects(app).find((m): m is TwxProcess => m.kind === 'bpd' && m.nodes.some((n) => (n as { preAssignments?: unknown[] }).preAssignments?.length));
      expect(bpd).toBeDefined();
      const node = bpd!.nodes.find((n) => (n as { preAssignments?: unknown[] }).preAssignments?.length)!;
      const runner = app.process(bpd!.id);
      const tw = runner.createTw({ environment: 'development' });
      const result = runner.preAssignment(node.id).run(tw);
      const expected = (node as { preAssignments: Array<{ target: string }> }).preAssignments;
      expect(result.assignments.map((a) => a.target)).toEqual(expected.map((a) => a.target));
      for (const a of result.assignments) expect(a.result).not.toBeUndefined();
    }, 120_000);

    it('lint keeps twlist-on-native for an array on a field of a JavaScript object', async () => {
      const app = await loadTwx(file!);
      const result = await app.check({ lint: true });
      const listFindings = result.problems.filter((p) => p.feature === 'twlist-on-native');
      expect(listFindings.length).toBeGreaterThan(0);
      for (const p of listFindings) expect(p.message).toBe(nativeListMessage('listLength', 'array'));
    }, 120_000);

    it('checks every script against strict ES5 and extracts them', async () => {
      const app = await loadTwx(file!);
      const result = await app.check({ es5: true });
      expect(result.checked).toBeGreaterThan(0);
      const byFeature: Record<string, number> = {};
      for (const p of result.problems) byFeature[p.feature] = (byFeature[p.feature] ?? 0) + 1;
      const scripts = await app.scripts();
      if (LOCAL_OUTPUT_DIR) {
        const out = path.join(LOCAL_OUTPUT_DIR, 'extract', sample.replace(/\.twx$/, ''));
        rmSync(out, { recursive: true, force: true });
        const extracted = await extractScripts(app, out);
        expect(extracted.files).toHaveLength(scripts.length);
        const summary = { sample, checked: result.checked, withProblems: result.withProblems, problems: result.problems.length, byFeature, extracted: extracted.files.length };
        writeFileSync(path.join(LOCAL_OUTPUT_DIR, `${sample}.es5.json`), `${JSON.stringify(summary, null, 2)}\n`);
      }
    }, 120_000);

    it.runIf(sample === 'tw-mock-sample-2.twx')('walks the service to its gateway: the condition flow in one environment type, the default flow in the other three', async () => {
      const app = await loadTwx(file!);
      const service = flowObjects(app).find((m): m is TwxService => m.kind === 'service' && m.nodes.some((n) => n.kind === 'gateway'));
      expect(service).toBeDefined();
      const runner = app.service(service!.id);
      const gateway = service!.nodes.find((n) => n.kind === 'gateway')!;
      const start = service!.nodes.find((n) => n.kind === 'event' && n.position === 'start')!;
      const taken: boolean[] = [];
      for (const environment of ['development', 'test', 'staging', 'production']) {
        const tw = runner.createTw({ environment });
        let at: string | undefined = start.id;
        for (let steps = 0; at !== undefined && at !== gateway.id && steps < 20; steps++) {
          const node = service!.nodes.find((n) => n.id === at)!;
          if ((node as { preAssignment?: unknown }).preAssignment) runner.preAssignment(at).run(tw);
          if (node.kind === 'script') runner.script(at).run(tw);
          if ((node as { postAssignment?: unknown }).postAssignment) runner.postAssignment(at).run(tw);
          at = service!.flows.find((f) => f.sourceId === at)?.targetId;
        }
        expect(at).toBe(gateway.id);
        taken.push(runner.gateway(gateway.id).decide(tw).isDefault);
      }
      expect(taken.filter((isDefault) => !isDefault)).toHaveLength(1);
    }, 120_000);

    it.runIf(sample === 'tw-mock-sample-2.twx' && LOCAL_OUTPUT_DIR !== undefined)('runs made-up YAML cases with tw-mock test: the gateway path in each environment type, a snapshot', async () => {
      const app = await loadTwx(file!);
      const service = flowObjects(app).find((m): m is TwxService => m.kind === 'service' && m.nodes.some((n) => n.kind === 'gateway'))!;
      const runner = app.service(service.id);
      const gateway = service.nodes.find((n) => n.kind === 'gateway')!;
      const start = service.nodes.find((n) => n.kind === 'event' && n.position === 'start')!;
      // The steps from the start event to the gateway, by id.
      const steps: Array<Record<string, string>> = [];
      for (let at: string | undefined = start.id, n = 0; at !== undefined && at !== gateway.id && n < 20; n++) {
        const node = service.nodes.find((x) => x.id === at)!;
        if ((node as { preAssignment?: unknown }).preAssignment) steps.push({ preAssignment: at });
        if (node.kind === 'script') steps.push({ script: at });
        if ((node as { postAssignment?: unknown }).postAssignment) steps.push({ postAssignment: at });
        at = service.flows.find((f) => f.sourceId === at)?.targetId;
      }
      steps.push({ gateway: gateway.id });
      // What each environment type takes, from the library, as the expectation.
      const environments = ['development', 'test', 'staging', 'production'];
      const cases = environments.map((environment) => {
        const tw = runner.createTw({ environment });
        for (const step of steps.slice(0, -1)) {
          const [kind, id] = Object.entries(step)[0];
          if (kind === 'script') runner.script(id).run(tw);
          else if (kind === 'preAssignment') runner.preAssignment(id).run(tw);
          else runner.postAssignment(id).run(tw);
        }
        const decision = runner.gateway(gateway.id).decide(tw);
        return { name: `gateway in ${environment}`, environment, steps, expect: { path: decision.targetName || decision.name } };
      });
      const project = path.join(LOCAL_OUTPUT_DIR!, 'yaml', sample.replace(/\.twx$/, ''));
      rmSync(project, { recursive: true, force: true });
      mkdirSync(path.join(project, 'tests'), { recursive: true });
      const twx = path.relative(path.join(project, 'tests'), file!);
      const doc = { twx, service: { id: service.id }, defaults: { clock: '2026-01-15T09:00:00Z' }, cases: [...cases, { name: 'snapshot in development', environment: 'development', steps }] };
      writeFileSync(path.join(project, 'tests', 'sample.tw.yaml'), stringify(doc, { aliasDuplicateObjects: false }));
      let out = '';
      const io = { stdout: (t: string) => (out += t), stderr: (t: string) => (out += t) };
      expect(await runCli(['test', '--update-snapshots'], io, { cwd: project })).toBe(0);
      out = '';
      expect(await runCli(['test', '--ci', '--junit', 'junit.xml'], io, { cwd: project })).toBe(0);
      expect(out).toContain(`Cases: ${environments.length + 1} passed`);
      const results = JSON.parse(readFileSync(path.join(project, '.tw-mock', 'tw-mock-results.json'), 'utf8'));
      const taken = results.files[0].cases.slice(0, environments.length).map((c: { ran: Array<{ flow?: { isDefault: boolean } }> }) => c.ran[c.ran.length - 1].flow?.isDefault);
      expect(taken.filter((isDefault: boolean) => !isDefault)).toHaveLength(1);
      writeFileSync(path.join(LOCAL_OUTPUT_DIR!, `${sample}.yaml.json`), `${JSON.stringify({ sample, cases: results.summary.cases, passed: results.summary.passed, steps: steps.length }, null, 2)}\n`);
    }, 120_000);
  });
}
