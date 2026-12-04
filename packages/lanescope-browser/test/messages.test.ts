// The panel's messages for each failure: the sign-in sentence for 401 and
// 403, short sentences with the technical part under Details.

import { describe, expect, it } from 'vitest';
import { BawError } from '../src/baw/client';
import { errorMessage, SIGN_IN_MESSAGE } from '../src/baw/messages';

const details = { request: 'GET /rest/bpm/wle/v1/processApps', status: 0, statusText: 'X', body: 'CWTBG0000E synthetic' };
const err = (kind: BawError['kind'], status?: number, message = 'm') => new BawError(kind, message, { ...details, ...(status !== undefined ? { status } : {}) });

describe('errorMessage', () => {
  it('asks to sign in for 401 and 403, in the words of the spec', () => {
    expect(SIGN_IN_MESSAGE).toBe('Sign in to BAW in this browser, then press Refresh.');
    for (const status of [401, 403]) {
      expect(errorMessage(err('session', status))).toEqual({
        message: SIGN_IN_MESSAGE,
        details: [`GET /rest/bpm/wle/v1/processApps → HTTP ${status} X`, 'Response: CWTBG0000E synthetic'],
      });
    }
  });

  it.each([
    ['not-found', 404, /could not find this process app or branch \(HTTP 404\)/],
    ['not-acceptable', 406, /did not accept the export request \(HTTP 406\)/],
    ['server', 502, /reported an error \(HTTP 502\)/],
    ['http', 418, /answered with HTTP 418/],
    ['bad-response', 200, /unexpected answer\. If it asked you to sign in, sign in to BAW in this browser, then press Refresh\./],
  ] as const)('%s: a short sentence and the details', (kind, status, text) => {
    const m = errorMessage(err(kind, status));
    expect(m.message).toMatch(text);
    expect(m.details?.[0]).toContain(`HTTP ${status}`);
  });

  it('names the origin for a network error', () => {
    const m = errorMessage(new BawError('network', 'Failed to fetch', { request: 'GET /x' }), 'https://baw.example.test');
    expect(m.message).toBe('Could not reach BAW at https://baw.example.test. Check the connection, then press Refresh.');
    expect(m.details).toEqual(['GET /x', 'Failed to fetch']);
  });

  it('says a cancel plainly and the size limit in MB', () => {
    expect(errorMessage(new BawError('aborted', 'aborted', { request: 'GET /x' }))).toEqual({ message: 'Download canceled. Press Refresh to download again.' });
    expect(errorMessage(new BawError('too-large', String(512 * 1024 * 1024), { request: 'GET /x' })).message).toBe('The export is larger than Lanescope reads (512.0 MB).');
  });

  it('keeps unknown errors short', () => {
    expect(errorMessage(new Error('boom'))).toEqual({ message: 'Something went wrong. Press Refresh to try again.', details: ['Error: boom'] });
  });
});
