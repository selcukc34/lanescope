#!/usr/bin/env node
// Runs the "TW Mock Golden" service flow on a BAW server through the REST API
// and writes what its output resultJson holds to
// local/golden/raw-<BAW version>.json (never committed). See
// packages/tw-mock/test/golden/README.md for setting the service up.
//
//   TW_MOCK_GOLDEN_URL=… TW_MOCK_GOLDEN_USER=… TW_MOCK_GOLDEN_PASSWORD=… \
//   TW_MOCK_GOLDEN_SERVICE='<process app acronym>@TW Mock Golden' TW_MOCK_GOLDEN_BAW=23.0.2 \
//   node scripts/golden/run-on-baw.mjs
//
// Environment variables (values are read from the environment only: nothing
// is written to a file or printed, the server address and the user included):
//
//   TW_MOCK_GOLDEN_URL          the server's base URL, e.g. https://<host>:9443
//   TW_MOCK_GOLDEN_USER         user name (HTTP basic authentication)
//   TW_MOCK_GOLDEN_PASSWORD     password
//   TW_MOCK_GOLDEN_SERVICE      the service: its id (1.…) or <process app acronym>@<service name>
//   TW_MOCK_GOLDEN_BAW          the BAW version for the file name (e.g. 8.6.6 or 23.0.2)
//   TW_MOCK_GOLDEN_SNAPSHOT_ID  optional: the snapshot id (2064.…) to run; without it the server's default
//   TW_MOCK_GOLDEN_INSECURE     optional: 1 accepts a self-signed TLS certificate (a local test server only)
//
// The call is the BPM REST API "start a service" resource:
// POST <url>/rest/bpm/wle/v1/service/<service>?action=start&createTask=false&parts=all
// with a CSRF token from POST <url>/bpm/system/login when the server offers it.
// On a failure only the HTTP status (and a known error code) is printed; the
// response body goes to local/golden/last-error.txt.
//
// Observed on BAW 23.0.2: the call fails with HTTP 400 CWTBG0022E
// (callerTaskId or callerModelId required): service flows cannot be started
// directly with this API. Use Debug in Process Designer there.

import { Buffer } from 'node:buffer';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath, URL } from 'node:url';

const { fetch } = globalThis;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT_DIR = path.join(ROOT, 'local', 'golden');

/** The file name of a BAW version's raw results; the version may hold digits, dots and dashes only. */
export function rawFileName(version) {
  if (!/^[0-9]+(\.[0-9]+)*(-[0-9A-Za-z.]+)?$/.test(version ?? '')) {
    throw new Error('TW_MOCK_GOLDEN_BAW must be a version such as 8.6.6 or 23.0.2.');
  }
  return `raw-${version}.json`;
}

/** The resultJson value somewhere in a REST response (the first one found, depth first). */
export function findResultJson(body) {
  if (body === null || typeof body !== 'object') return undefined;
  if (typeof body.resultJson === 'string') return body.resultJson;
  for (const value of Object.values(body)) {
    const found = findResultJson(value);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The URL of the start call (no credentials in it). */
export function startUrl(base, service, snapshotId) {
  const url = new URL(`${base.replace(/\/+$/, '')}/rest/bpm/wle/v1/service/${encodeURIComponent(service)}`);
  url.searchParams.set('action', 'start');
  url.searchParams.set('createTask', 'false');
  url.searchParams.set('parts', 'all');
  url.searchParams.set('params', '{}');
  if (snapshotId) url.searchParams.set('snapshotId', snapshotId);
  return url;
}

/**
 * What a failed start call means, when the server says so. CWTBG0022E (HTTP
 * 400, "callerTaskId or callerModelId" required; observed on BAW 23.0.2):
 * this API does not start a service flow on its own.
 */
export function explainFailure(status, body) {
  if (/CWTBG0022E/.test(body ?? '')) {
    return (
      `the server refused the start call (HTTP ${status}, CWTBG0022E: callerTaskId or callerModelId is required). ` +
      'Service flows cannot be started directly with this API: run the service with Debug in Process Designer ' +
      'and use the log (npm run golden:from-log -w tw-mock) or copy resultJson by hand.'
    );
  }
  return `the start call returned HTTP ${status}.`;
}

/** Checks the harness output: JSON with harness, count and results. Returns the parsed object. */
export function parseHarnessOutput(text) {
  const parsed = JSON.parse(text);
  if (typeof parsed?.harness !== 'number' || typeof parsed?.count !== 'number' || typeof parsed?.results !== 'object') {
    throw new Error('resultJson is not the output of the golden harness (harness, count, results).');
  }
  return parsed;
}

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

function fail(message, body) {
  if (body !== undefined) {
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(path.join(OUT_DIR, 'last-error.txt'), body);
    message += ' The response body is in local/golden/last-error.txt.';
  }
  console.error(`run-on-baw: ${message}`);
  return 1;
}

async function main() {
  let base, user, password, service, file;
  try {
    base = required('TW_MOCK_GOLDEN_URL');
    user = required('TW_MOCK_GOLDEN_USER');
    password = required('TW_MOCK_GOLDEN_PASSWORD');
    service = required('TW_MOCK_GOLDEN_SERVICE');
    file = rawFileName(process.env.TW_MOCK_GOLDEN_BAW);
  } catch (e) {
    return fail(e.message);
  }
  if (process.env.TW_MOCK_GOLDEN_INSECURE === '1') process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  const auth = 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');
  const headers = { Authorization: auth, Accept: 'application/json' };

  // CSRF token (BAW 19.0.0.3 and later); older servers do not offer it.
  try {
    const login = await fetch(`${base.replace(/\/+$/, '')}/bpm/system/login`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_groups: false, requested_lifetime: 600 }),
    });
    if (login.ok) {
      const token = (await login.json())?.csrf_token;
      if (typeof token === 'string') headers.BPMCSRFToken = token;
    }
  } catch {
    // No token: the start call says whether it needs one.
  }

  let response;
  try {
    response = await fetch(startUrl(base, service, process.env.TW_MOCK_GOLDEN_SNAPSHOT_ID), { method: 'POST', headers });
  } catch (e) {
    return fail(`the server could not be reached (${e.cause?.code ?? e.name}).`);
  }
  const text = await response.text();
  if (!response.ok) return fail(explainFailure(response.status, text), text);
  let resultJson;
  try {
    resultJson = findResultJson(JSON.parse(text));
  } catch {
    return fail('the response is not JSON.', text);
  }
  if (resultJson === undefined) return fail('the response holds no resultJson output.', text);
  let parsed;
  try {
    parsed = parseHarnessOutput(resultJson);
  } catch (e) {
    return fail(e.message, resultJson);
  }
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(path.join(OUT_DIR, file), JSON.stringify(parsed, null, 2) + '\n');
  console.log(`run-on-baw: ${parsed.count} probe results -> local/golden/${file}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
