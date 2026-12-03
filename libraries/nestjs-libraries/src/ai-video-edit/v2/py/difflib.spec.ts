// TS2-07: Python's `difflib.SequenceMatcher(None, a, b).ratio()` against the sim's python3 (golden: `to-build/golden/print_plan_inputs.py
// helpers`, section `difflib`), including a long `b` (autojunk) and code points beyond the BMP.
import { readFileSync } from 'fs';
import { join } from 'path';
import { sequenceRatio } from './difflib';

const vectors = JSON.parse(readFileSync(join(__dirname, '../plan/__fixtures__/transcript-vectors.json'), 'utf8')).difflib as [string, string, number][];

describe('sequenceRatio (difflib)', () => {
  it.each(vectors.map(([a, b, ratio]) => [a.slice(0, 12), b.slice(0, 12), a, b, ratio]))('%s / %s equals the sim', (_a, _b, a, b, ratio) => {
    expect(sequenceRatio(a as string, b as string)).toBe(ratio);
  });

  it('reads two empty strings as equal and one empty string as nothing in common', () => {
    expect(sequenceRatio('', '')).toBe(1);
    expect(sequenceRatio('a', '')).toBe(0);
  });
});
