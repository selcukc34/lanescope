// Deep links: the hash a pull request comment can link to.

import { describe, expect, it } from 'vitest';
import { formatDeepLink, parseDeepLink } from '../src/index';

describe('deep links', () => {
  it('parses an object, a node, a view and a level', () => {
    expect(parseDeepLink('#object=25.abc&node=bpdid%3Ax&view=side&level=sub%3Ac1')).toEqual({ object: '25.abc', node: 'bpdid:x', view: 'side', level: 'sub:c1' });
    expect(parseDeepLink('object=1.def')).toEqual({ object: '1.def' });
  });

  it('ignores an empty hash, empty values, unknown parameters and views', () => {
    expect(parseDeepLink('')).toEqual({});
    expect(parseDeepLink('#')).toEqual({});
    expect(parseDeepLink('#object=&node=&foo=bar&view=sideways')).toEqual({});
  });

  it('round-trips any id, encoded', () => {
    const link = { object: 'toolkit:2066.a b&c', node: 'node:é/#?=&+', view: 'base' as const, level: 'sub:x' };
    const hash = formatDeepLink(link);
    expect(hash).toBe('#object=toolkit%3A2066.a%20b%26c&node=node%3A%C3%A9%2F%23%3F%3D%26%2B&view=base&level=sub%3Ax');
    expect(parseDeepLink(hash)).toEqual(link);
    expect(formatDeepLink({})).toBe('');
  });
});
