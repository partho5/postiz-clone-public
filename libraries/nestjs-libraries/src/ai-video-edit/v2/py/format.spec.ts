// TS2-03: Python number and JSON text in TypeScript, against the vectors printed by `to-build/golden/print_vectors.py`.
import { readFileSync } from 'fs';
import { join } from 'path';
import { formatFixed, formatG, formatInt, jsonDumps, pyFloat, pyFloorDiv, pyInt, pyRound, pySum, reprFloat } from './format';

const vectors = JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'python-vectors.json'), 'utf8'));

describe('format: golden vectors from Python (216 floats)', () => {
  it('has at least 200 floats', () => {
    expect(vectors.floats.length).toBeGreaterThanOrEqual(200);
  });

  it.each(['int', 'round0', 'round1', 'round2', 'round3'] as const)('%s equals Python', (name) => {
    for (const row of vectors.floats) {
      const got =
        name === 'int' ? pyInt(row.x) : name === 'round0' ? pyRound(row.x) : pyRound(row.x, Number(name.slice(5)));
      expect({ x: row.x, got }).toEqual({ x: row.x, got: row[name] });
    }
  });

  it('repr, g, +g equal Python', () => {
    for (const row of vectors.floats) {
      expect({ x: row.x, got: reprFloat(row.x) }).toEqual({ x: row.x, got: row.repr });
      expect({ x: row.x, got: formatG(row.x) }).toEqual({ x: row.x, got: row.g });
      expect({ x: row.x, got: formatG(row.x, { plus: true }) }).toEqual({ x: row.x, got: row.g_plus });
    }
  });

  it(':.Nf, :+.Nf and the widths equal Python', () => {
    for (const row of vectors.floats) {
      const got = {
        f0: formatFixed(row.x, 0),
        f1: formatFixed(row.x, 1),
        f1_plus: formatFixed(row.x, 1, { plus: true }),
        f2: formatFixed(row.x, 2),
        f2_plus: formatFixed(row.x, 2, { plus: true }),
        f3: formatFixed(row.x, 3),
        f4: formatFixed(row.x, 4),
        f2_w8: formatFixed(row.x, 2, { width: 8 }),
        f2_right8: formatFixed(row.x, 2, { width: 8, align: '>' }),
        f2_left8: formatFixed(row.x, 2, { width: 8, align: '<' }),
      };
      const want = Object.fromEntries(Object.keys(got).map((k) => [k, row[k]]));
      expect({ x: row.x, ...got }).toEqual({ x: row.x, ...want });
    }
  });

  it('json.dumps of a float equals Python', () => {
    for (const row of vectors.floats) {
      expect(jsonDumps(Number.isInteger(row.x) ? pyFloat(row.x) : row.x)).toBe(row.json);
    }
  });
});

describe('format: the Python traps named in guide D6.2', () => {
  it('round is half to even, not half up', () => {
    expect([0.5, 1.5, 2.5, -0.5, -1.5, -2.5].map((x) => pyRound(x))).toEqual([0, 2, 2, 0, -2, -2]);
    expect(pyRound(2.675, 2)).toBe(2.67); // 2.675 is really 2.67499999...
    expect(pyRound(0.125, 2)).toBe(0.12);
    expect(pyRound(1234.5, -2)).toBe(1200);
  });

  it(':.Nf rounds the exact value (toFixed differs)', () => {
    expect(formatFixed(1.005, 2)).toBe('1.00');
    expect(formatFixed(0.125, 2)).toBe('0.12');
    expect(formatFixed(2.5, 0)).toBe('2');
    expect(formatFixed(-0.04, 1)).toBe('-0.0');
    expect(formatFixed(-0, 1)).toBe('-0.0');
    expect(formatFixed(7, 0)).toBe('7');
  });

  it(':g uses six significant digits and drops trailing zeros', () => {
    expect(formatG(1.5)).toBe('1.5');
    expect(formatG(3)).toBe('3');
    expect(formatG(100000)).toBe('100000');
    expect(formatG(1e6)).toBe('1e+06');
    expect(formatG(0.0001)).toBe('0.0001');
    expect(formatG(0.00001)).toBe('1e-05');
    expect(formatG(123456.7)).toBe('123457');
    expect(formatG(999999.5)).toBe('1e+06');
    expect(formatG(-2.5, { plus: true })).toBe('-2.5');
    expect(formatG(0)).toBe('0');
  });

  it('repr is the shortest round trip, with Python exponent rules', () => {
    expect(reprFloat(1)).toBe('1.0');
    expect(reprFloat(0.1 + 0.2)).toBe('0.30000000000000004');
    expect(reprFloat(1e-5)).toBe('1e-05');
    expect(reprFloat(1e16)).toBe('1e+16');
    expect(reprFloat(1e15)).toBe('1000000000000000.0');
    expect(reprFloat(-0)).toBe('-0.0');
    expect(reprFloat(Infinity)).toBe('inf');
    expect(reprFloat(NaN)).toBe('nan');
  });

  it('int truncates toward zero; round and int refuse nan and inf as Python does', () => {
    expect([2.9, -2.9, -0.5].map(pyInt)).toEqual([2, -2, 0]);
    expect(() => pyRound(NaN)).toThrow(RangeError);
    expect(() => pyInt(Infinity)).toThrow(RangeError);
  });

  it('formatInt: +d', () => {
    expect(formatInt(5, { plus: true })).toBe('+5');
    expect(formatInt(-5, { plus: true })).toBe('-5');
    expect(formatInt(5)).toBe('5');
  });
});

describe('format: json.dumps with the sim arguments', () => {
  it('equals Python for every case, in all five option sets', () => {
    for (const row of vectors.json) {
      expect(jsonDumps(row.value)).toBe(row.default);
      expect(jsonDumps(row.value, { ensureAscii: false })).toBe(row.no_ascii);
      expect(jsonDumps(row.value, { indent: 1 })).toBe(row.indent1);
      expect(jsonDumps(row.value, { indent: 1, ensureAscii: false })).toBe(row.indent1_no_ascii);
      expect(jsonDumps(row.value, { sortKeys: true })).toBe(row.sorted);
      expect(jsonDumps(row.value, { indent: 1, ensureAscii: false, sortKeys: true })).toBe(row.sorted_indent1_no_ascii);
    }
  });

  it('a float with an integer value needs pyFloat; a Map keeps integer-like keys in insertion order', () => {
    expect(jsonDumps({ a: 1, b: pyFloat(1) })).toBe('{"a": 1, "b": 1.0}');
    expect(jsonDumps(new Map<string, number>([['b', 1], ['2', 2], ['1', 3]]))).toBe('{"b": 1, "2": 2, "1": 3}');
  });

  it('sort_keys orders by code point, not by UTF-16 unit', () => {
    expect(jsonDumps({ '￿': 1, '\u{1f600}': 2 }, { sortKeys: true })).toBe('{"\\uffff": 1, "\\ud83d\\ude00": 2}');
  });

  it('refuses what Python refuses', () => {
    expect(() => jsonDumps({ a: undefined })).toThrow(TypeError);
  });
});

describe('format: sum and floor division of floats (Python 3.12)', () => {
  it('sums floats with compensation, so a sum reads as sum() does (values printed by Python 3.12)', () => {
    expect(pySum([0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1])).toBe(1.0); // 0.9999999999999999 added one by one
    expect(pySum([0.1, 0.2, 0.3])).toBe(0.6);
    expect(pySum([1e100, 1.0, -1e100])).toBe(1.0);
    expect(pySum([])).toBe(0);
  });

  it('floors the exact quotient of two floats (0.3 // 0.1 is 2.0, 1.0 // 0.1 is 9.0), not the rounded one', () => {
    expect(pyFloorDiv(0.3, 0.1)).toBe(2);
    expect(pyFloorDiv(1.0, 0.1)).toBe(9);
    expect(pyFloorDiv(7.0, 0.7)).toBe(10);
    expect(pyFloorDiv(0.9, 0.3)).toBe(3);
    expect(pyFloorDiv(29.999999999999996, 10)).toBe(2);
    expect(pyFloorDiv(66.64127, 10)).toBe(6);
  });
});
