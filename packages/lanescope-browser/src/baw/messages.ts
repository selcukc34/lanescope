// What the panel says when talking to BAW goes wrong: one short sentence
// (English, as all of the UI), and the technical part for "Details" (the
// request, the HTTP status and the start of the server's answer, shown as
// text only).

import { formatBytes } from '../format';
import { BawError } from './client';

/** Shown for 401 / 403: the only way in is the user's own BAW sign-in. */
export const SIGN_IN_MESSAGE = 'Sign in to BAW in this browser, then press Refresh.';

export interface ErrorMessage {
  message: string;
  /** Lines for "Details"; none when there is nothing technical to add. */
  details?: string[];
}

export function errorMessage(err: unknown, origin?: string): ErrorMessage {
  if (!(err instanceof BawError)) {
    return { message: 'Something went wrong. Press Refresh to try again.', details: [err instanceof Error ? `${err.name}: ${err.message}` : String(err)] };
  }
  const d = err.details;
  const details = [d.request && `${d.request}${d.status !== undefined ? ` → HTTP ${d.status}${d.statusText ? ` ${d.statusText}` : ''}` : ''}`, d.body && `Response: ${d.body}`].filter(
    (l): l is string => typeof l === 'string' && l !== '',
  );
  const withDetails = (message: string): ErrorMessage => (details.length > 0 ? { message, details } : { message });
  switch (err.kind) {
    case 'session':
      return withDetails(SIGN_IN_MESSAGE);
    case 'not-found':
      return withDetails('BAW could not find this process app or branch (HTTP 404). Reopen it in Process Designer, then press Refresh.');
    case 'not-acceptable':
      return withDetails('BAW did not accept the export request (HTTP 406).');
    case 'server':
      return withDetails(`BAW reported an error (HTTP ${d.status ?? 500}). Press Refresh to try again later.`);
    case 'http':
      return withDetails(`BAW answered with HTTP ${d.status ?? '?'}.`);
    case 'network':
      return { message: `Could not reach BAW${origin ? ` at ${origin}` : ''}. Check the connection, then press Refresh.`, details: [...details, err.message] };
    case 'aborted':
      return { message: 'Download canceled. Press Refresh to download again.' };
    case 'bad-response':
      return withDetails(`BAW sent an unexpected answer. If it asked you to sign in, ${SIGN_IN_MESSAGE.charAt(0).toLowerCase()}${SIGN_IN_MESSAGE.slice(1)}`);
    case 'too-large':
      return withDetails(`The export is larger than Lanescope reads (${formatBytes(Number(err.message))}).`);
  }
}
