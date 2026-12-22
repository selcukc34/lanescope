// The pure parts of scripts/golden/run-on-baw.mjs (no server is called).

import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain .mjs script without type declarations
import { explainFailure, findResultJson, parseHarnessOutput, rawFileName, startUrl } from '../golden/run-on-baw.mjs';

describe('run-on-baw', () => {
  it('names the raw file by BAW version and refuses anything else', () => {
    expect(rawFileName('23.0.2')).toBe('raw-23.0.2.json');
    expect(rawFileName('8.6.6')).toBe('raw-8.6.6.json');
    expect(() => rawFileName('../x')).toThrow(/TW_MOCK_GOLDEN_BAW/);
    expect(() => rawFileName(undefined)).toThrow(/TW_MOCK_GOLDEN_BAW/);
  });

  it('builds the start URL without credentials', () => {
    const url = startUrl('https://example.test:9443/', 'APP@TW Mock Golden');
    expect(url.origin + url.pathname).toBe('https://example.test:9443/rest/bpm/wle/v1/service/APP%40TW%20Mock%20Golden');
    expect(url.searchParams.get('action')).toBe('start');
    expect(url.searchParams.get('parts')).toBe('all');
    expect(url.searchParams.has('snapshotId')).toBe(false);
    expect(startUrl('https://example.test', '1.abc', '2064.x').searchParams.get('snapshotId')).toBe('2064.x');
  });

  it('finds resultJson anywhere in the response', () => {
    expect(findResultJson({ status: '200', data: { data: { resultJson: '{"a":1}' } } })).toBe('{"a":1}');
    expect(findResultJson({ data: [{ x: 1 }, { resultJson: 'r' }] })).toBe('r');
    expect(findResultJson({ data: {} })).toBeUndefined();
  });

  it('accepts only the harness output', () => {
    expect(parseHarnessOutput('{"harness":1,"count":0,"results":{}}').count).toBe(0);
    expect(() => parseHarnessOutput('{"a":1}')).toThrow(/golden harness/);
  });

  it('explains CWTBG0022E (a service flow cannot be started with this API) and gives only the status otherwise', () => {
    const body = '{"status":"400","Data":{"errorNumber":"CWTBG0022E","errorMessage":"CWTBG0022E: callerTaskId or callerModelId ..."}}';
    expect(explainFailure(400, body)).toMatch(/CWTBG0022E.*Service flows cannot be started directly with this API.*Debug/);
    expect(explainFailure(500, 'server-a /opt/x')).toBe('the start call returned HTTP 500.');
  });
});
