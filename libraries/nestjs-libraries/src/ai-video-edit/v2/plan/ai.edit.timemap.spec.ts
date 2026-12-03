// TS2-07: the time map against the sim's timemap.TimeMap (golden: `to-build/golden/print_plan_inputs.py timemap`, SRC ms in -> OUT ms out,
// both proof runs and the edge cases: overlapping, unsorted, touching cuts, a cut past either end, everything cut).
import { readFileSync } from 'fs';
import { join } from 'path';
import { TimeMap } from './ai.edit.timemap';

const vectors: { [name: string]: any } = JSON.parse(readFileSync(join(__dirname, '__fixtures__/timemap-vectors.json'), 'utf8'));

describe.each(Object.keys(vectors))('TimeMap: %s equals the sim', (name) => {
  const v = vectors[name];
  const tm = new TimeMap(v.source_ms, v.cuts);

  it('has the sim\'s pieces, output length and truth value', () => {
    expect(tm.outputMs).toBe(v.output_ms);
    expect(tm.pieces).toEqual(v.pieces);
    expect(tm.hasCuts).toBe(v.bool);
  });

  it('maps every source time to the sim\'s output time (s2o)', () => {
    expect(v.s2o.map(([s]: number[]) => [s, tm.s2o(s)])).toEqual(v.s2o);
  });

  it('maps every output time back to the sim\'s source time (o2s)', () => {
    expect(v.o2s.map(([o]: number[]) => [o, tm.o2s(o)])).toEqual(v.o2s);
  });

  if (v.is_kept) {
    it('says which source times survive (is_kept) and which spans cross a cut', () => {
      expect(v.is_kept.map(([s]: number[]) => [s, tm.isKept(s)])).toEqual(v.is_kept);
      expect(v.crosses_cut.map(([a, b]: number[]) => [a, b, tm.crossesCut(a, b)])).toEqual(v.crosses_cut);
    });
  }
});

describe('TimeMap', () => {
  it('takes cuts as the pairs or as the cuts.json objects, the same map', () => {
    const pairs = new TimeMap(10000, [[1000, 2000], [5000, 5500]]);
    const objects = new TimeMap(10000, [
      { src_start_ms: 5000, src_end_ms: 5500 },
      { src_start_ms: 1000, src_end_ms: 2000 },
    ]);

    expect(objects.pieces).toEqual(pairs.pieces);
    expect(objects.cutPoints()).toEqual([[1000, 2000, 1000], [5000, 5500, 4500]]);
  });

  it('rounds a half millisecond to even, as Python round does (s2o of 2.5 is 2, of 3.5 is 4)', () => {
    const tm = new TimeMap(100, [[10, 20]]);

    expect([tm.s2o(2.5), tm.s2o(3.5), tm.s2o(10.5)]).toEqual([2, 4, 10]);
  });

  it('maps seconds through the same map (s2oS, o2sS)', () => {
    const tm = new TimeMap(10000, [[1000, 2000]]);

    expect(tm.s2oS(3)).toBe(2);
    expect(tm.o2sS(2)).toBe(3);
  });
});
