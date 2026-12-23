// EPV values in a test: tw.epv holds TwEpvVariable objects, as BAW does
// (epv.ts); this gives the typed values under them, for toEqual.

import { isEpvVariable } from '../src/index';

export function epvValues(value: unknown): unknown {
  if (isEpvVariable(value)) return value.value;
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, epvValues(v)]));
}
