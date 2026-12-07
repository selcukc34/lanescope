// The action's inputs as settings, whatever the platform reads them from.

import { parsePatterns } from './glob';
import { ActionError, type ActionSettings, type BaselineSpec } from './types';

export const DEFAULT_PATHS = ['**/*.twx'];

/** Reads an input by its name in action.yml ("baseline-branch"); undefined or "" when not given. */
export type InputReader = (name: string) => string | undefined;

/** YAML 1.2 core schema booleans, as GitHub's getBooleanInput takes them. */
function booleanInput(read: InputReader, name: string, fallback: boolean): boolean {
  const raw = (read(name) ?? '').trim();
  if (raw === '') return fallback;
  if (['true', 'True', 'TRUE'].includes(raw)) return true;
  if (['false', 'False', 'FALSE'].includes(raw)) return false;
  throw new ActionError(`The input ${name} must be true or false (got "${raw.slice(0, 40)}").`);
}

export function readSettings(read: InputReader): ActionSettings {
  const branch = (read('baseline-branch') ?? '').trim();
  const tag = (read('baseline-tag') ?? '').trim();
  if (branch !== '' && tag !== '') {
    throw new ActionError('Give either baseline-branch or baseline-tag, not both: the baseline is one branch or one tag.');
  }
  const baseline: BaselineSpec = branch !== '' ? { kind: 'branch', branch } : tag !== '' ? { kind: 'tag', pattern: tag } : { kind: 'target' };
  return {
    paths: parsePatterns(read('paths'), DEFAULT_PATHS),
    baseline,
    includeToolkits: booleanInput(read, 'include-toolkits', false),
    report: booleanInput(read, 'report', true),
    comment: booleanInput(read, 'comment', true),
    failOnError: booleanInput(read, 'fail-on-error', true),
  };
}
