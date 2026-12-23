// The words of an impact warning for a value passed to a call (impactText.ts).

import { describe, expect, it } from 'vitest';
import { impactSentences } from '../src/impact';

describe('impactSentences', () => {
  it('names the calls a changed value is passed to, with the inputs, and what to do', () => {
    const sentences = impactSentences([
      {
        path: 'tw.local.finalTotal',
        writer: { kind: 'script', node: { name: 'Full Price', id: 'dfo:full' } },
        readers: [{ kind: 'call', node: { name: 'Book Round', id: 'dfo:book' }, inputs: ['amount'], case: null, with: null }],
      },
    ]);
    expect(sentences).toEqual([
      ["tw.local.finalTotal (written by Full Price) is passed to:", "  - Book Round (input 'amount', no case)", '  The call gets another value; check its case, or add a chain case.'].join('\n'),
    ]);
  });
});
