// TS2-03: PyRandom gives the numbers, orders and picks of CPython 3.12 `random.Random` (golden vectors printed by
// `to-build/golden/print_vectors.py`).
import { readFileSync } from 'fs';
import { join } from 'path';
import { PyRandom } from './random';

const vectors = JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'python-vectors.json'), 'utf8'));

describe('PyRandom: golden vectors from Python', () => {
  it('Random(0).random() starts with the well-known 0.8444218515250481', () => {
    expect(new PyRandom(0).random()).toBe(0.8444218515250481);
  });

  it('random(): the first 20 floats of each seed, and big seeds (several key words)', () => {
    for (const row of vectors.random) {
      const rng = new PyRandom(BigInt(row.seed));
      expect(row.random.map(() => rng.random())).toEqual(row.random);
    }
  });

  it('getrandbits and randbelow follow the same stream as Python', () => {
    for (const row of vectors.bits) {
      const rng = new PyRandom(row.seed);
      if (row.getrandbits) {
        for (const [k, bits] of row.getrandbits) expect(rng.getrandbits(k)).toBe(bits);
      } else {
        for (const [n, below] of row.randbelow) expect(rng.randbelow(n)).toBe(below);
      }
    }
  });

  it('shuffle: 10 and 40 items, and one Random shuffling several sections in a row (the effect menu)', () => {
    for (const row of vectors.shuffle) {
      for (const n of [10, 40]) {
        const items = Array.from({ length: n }, (_, i) => i);
        new PyRandom(row.seed).shuffle(items);
        expect(items).toEqual(row[`shuffle_${n}`]);
      }
      const rng = new PyRandom(row.seed);
      const sections = [6, 9, 4, 11].map((n) => {
        const items = Array.from({ length: n }, (_, i) => i);
        rng.shuffle(items);
        return items;
      });
      expect(sections).toEqual(row.sections);
    }
  });

  it('choice: ten picks in a row', () => {
    for (const row of vectors.choice) {
      const rng = new PyRandom(row.seed);
      expect(row.choices.map(() => rng.choice(row.items))).toEqual(row.choices);
    }
  });

  it('sample: the pool path and the set path, one Random across the cases', () => {
    for (const row of vectors.sample) {
      const rng = new PyRandom(row.seed);
      for (const c of row.cases) {
        expect(rng.sample(Array.from({ length: c.n }, (_, i) => i), c.k)).toEqual(c.sample);
      }
    }
  });
});

describe('PyRandom: edge cases', () => {
  it('sample does not change the population; a sample larger than the population throws', () => {
    const population = [1, 2, 3];
    new PyRandom(5).sample(population, 2);
    expect(population).toEqual([1, 2, 3]);
    expect(() => new PyRandom(5).sample(population, 4)).toThrow(RangeError);
  });

  it('choice of an empty list throws; shuffle of 0 or 1 items draws nothing', () => {
    expect(() => new PyRandom(1).choice([])).toThrow(RangeError);
    const a = new PyRandom(1);
    const one = [1];
    a.shuffle([]);
    a.shuffle(one);
    expect(a.random()).toBe(new PyRandom(1).random());
  });

  it('a negative seed is its absolute value, as in Python', () => {
    expect(new PyRandom(-7).random()).toBe(new PyRandom(7).random());
  });
});
