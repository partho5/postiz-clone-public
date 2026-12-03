// AI edit flow v2 (TS2-07): Python's `difflib.SequenceMatcher(None, a, b).ratio()` for two strings, step by step as CPython runs it
// (`__chain_b`, `find_longest_match`, `get_matching_blocks`), so the fuzzy word match of `find_anchor` (sim: common.py) picks the same word.
// Strings are read by code point, as Python does. No junk function; `autojunk` is on (Python's default), which only matters for a `b`
// of 200 code points or more.

// CPython's `find_longest_match` without a junk function (`bjunk` is empty, so the junk extension loops do nothing).
const longestMatch = (a: string[], b: string[], b2j: Map<string, number[]>, alo: number, ahi: number, blo: number, bhi: number) => {
  let besti = alo;
  let bestj = blo;
  let bestsize = 0;
  let j2len = new Map<number, number>();
  for (let i = alo; i < ahi; i += 1) {
    const newj2len = new Map<number, number>();
    for (const j of b2j.get(a[i]) ?? []) {
      if (j < blo) continue;
      if (j >= bhi) break;
      const k = (j2len.get(j - 1) ?? 0) + 1;
      newj2len.set(j, k);
      if (k > bestsize) {
        besti = i - k + 1;
        bestj = j - k + 1;
        bestsize = k;
      }
    }
    j2len = newj2len;
  }
  // the match is extended on both sides by equal elements the index skipped (the "popular" ones of a long `b`)
  while (besti > alo && bestj > blo && a[besti - 1] === b[bestj - 1]) {
    besti -= 1;
    bestj -= 1;
    bestsize += 1;
  }
  while (besti + bestsize < ahi && bestj + bestsize < bhi && a[besti + bestsize] === b[bestj + bestsize]) {
    bestsize += 1;
  }
  return { i: besti, j: bestj, size: bestsize };
};

// Python `SequenceMatcher(None, a, b).ratio()`: 2 * matches / (len(a) + len(b)), 1.0 for two empty strings.
export const sequenceRatio = (aText: string, bText: string): number => {
  const a = Array.from(aText);
  const b = Array.from(bText);
  const b2j = new Map<string, number[]>();
  b.forEach((elt, index) => {
    const at = b2j.get(elt);
    if (at) at.push(index);
    else b2j.set(elt, [index]);
  });
  if (b.length >= 200) {
    const ntest = Math.floor(b.length / 100) + 1;
    for (const [elt, indices] of [...b2j.entries()]) {
      if (indices.length > ntest) b2j.delete(elt);
    }
  }
  let matches = 0;
  const queue: [number, number, number, number][] = [[0, a.length, 0, b.length]];
  while (queue.length) {
    const [alo, ahi, blo, bhi] = queue.pop()!;
    const { i, j, size } = longestMatch(a, b, b2j, alo, ahi, blo, bhi);
    if (size) {
      matches += size;
      if (alo < i && blo < j) queue.push([alo, i, blo, j]);
      if (i + size < ahi && j + size < bhi) queue.push([i + size, ahi, j + size, bhi]);
    }
  }
  const length = a.length + b.length;
  return length ? (2.0 * matches) / length : 1.0;
};
