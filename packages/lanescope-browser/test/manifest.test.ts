// The manifest the extension ships: the fewest permissions, no host
// permission up front, no content script, a strict CSP, the version of
// package.json, and only expected files in the build.

import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error: a JavaScript build script without type declarations.
import { buildExtension } from '../esbuild.mjs';

const PACKAGE = path.join(__dirname, '..');
const pkg = JSON.parse(readFileSync(path.join(PACKAGE, 'package.json'), 'utf8')) as { version: string };
const out = mkdtempSync(path.join(tmpdir(), 'lanescope-browser-build-'));
let manifest: Record<string, unknown>;

beforeAll(async () => {
  await buildExtension({ outdir: out, production: true });
  manifest = JSON.parse(readFileSync(path.join(out, 'manifest.json'), 'utf8'));
}, 60_000);

afterAll(() => rmSync(out, { recursive: true, force: true }));

/** The http(s) texts the bundles may hold: XML namespace names and the links above, never loaded. */
const ALLOWED_URL = [
  /^http:\/\/www\.omg\.org\/spec\//,
  /^http:\/\/www\.w3\.org\//,
  /^http:\/\/bpmn\.io\/schema\//,
  /^http:\/\/www\.eclipse\.org\/(elk|emf)\//,
  // ELK (the report's layout, in the worker) names EMF's metadata so.
  /^http:\/\/\/org\/eclipse\/emf\/ecore\/util\/ExtendedMetaData$/,
  /^http:\/\/www\.ibm\.com\/xmlns\/prod\/websphere\/ibmbpm\/pal\/bpmnextension$/,
  /^https?:\/\/bpmn\.io$/,
  /^https:\/\/github\.com\/bpmn-io\/diagram-js\/issues\/661$/,
  /^https:\/\/stuk\.github\.io\/jszip\/documentation\/howto\/read_zip\.html$/,
];

describe('manifest.json', () => {
  it('is Manifest V3, named Lanescope, with the version of package.json', () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.name).toBe('Lanescope');
    expect(manifest.version).toBe(pkg.version);
    expect(manifest.description).toBe('Search and explore IBM Business Automation Workflow process apps next to Process Designer. Read-only; data stays in your browser.');
    expect(JSON.stringify(manifest)).not.toMatch(/official|partner/i);
  });

  it('asks for sidePanel, storage and activeTab only (not tabs), and for no host up front', () => {
    expect(manifest.permissions).toEqual(['sidePanel', 'storage', 'activeTab']);
    // "tabs" makes Chrome warn "Read your browsing history" at install.
    expect(manifest.permissions).not.toContain('tabs');
    expect(manifest.host_permissions).toEqual([]);
    expect(manifest.optional_host_permissions).toEqual(['https://*/*']);
    expect(manifest.optional_permissions).toBeUndefined();
    expect(JSON.stringify(manifest)).not.toContain('<all_urls>');
    expect(JSON.stringify(manifest.permissions)).not.toMatch(/scripting|webRequest|cookies|debugger|history|downloads|management|nativeMessaging/);
  });

  it('has no content script and nothing web pages can load', () => {
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.web_accessible_resources).toBeUndefined();
    expect(manifest.externally_connectable).toBeUndefined();
  });

  it('allows its own scripts only', () => {
    expect(manifest.content_security_policy).toEqual({ extension_pages: "script-src 'self'; object-src 'none'" });
    const html = readFileSync(path.join(out, 'panel.html'), 'utf8');
    expect(html).toContain("script-src 'self'");
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)/);
    expect(html).not.toMatch(/\son[a-z]+=/i);
  });

  it('opens the side panel from the toolbar button', () => {
    expect(manifest.side_panel).toEqual({ default_path: 'panel.html' });
    expect(manifest.background).toEqual({ service_worker: 'background.js', type: 'module' });
    expect(manifest.minimum_chrome_version).toBe('116');
  });

  it('builds the expected files only, without source maps in production', () => {
    const files = readdirSync(out, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.relative(out, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
      .sort();
    expect(files).toEqual([
      'background.js',
      'icons/icon128.png',
      'icons/icon16.png',
      'icons/icon32.png',
      'icons/icon48.png',
      'manifest.json',
      'panel.css',
      'panel.html',
      'panel.js',
      'report.css',
      'report.html',
      'report.js',
      'worker.js',
    ]);
    for (const f of ['panel.js', 'worker.js', 'background.js', 'report.js', 'report.css']) {
      const text = readFileSync(path.join(out, f), 'utf8');
      expect(text).not.toContain('sourceMappingURL');
      // No remote code or service: the URLs in the bundles are names only (XML namespaces), a link in one of
      // jszip's error messages, a GitHub issue named in a diagram-js message and bpmn.io (its watermark, a link).
      const urls = [...new Set(text.match(/https?:\/\/[^\s"'`)<>\\]*/gi) ?? [])];
      expect(urls.filter((u) => !ALLOWED_URL.some((a) => a.test(u))), f).toEqual([]);
    }
    expect(readFileSync(path.join(out, 'panel.js'), 'utf8')).not.toMatch(/https?:\/\//);
  });
});
