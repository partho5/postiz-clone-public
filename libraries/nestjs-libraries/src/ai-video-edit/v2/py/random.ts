// AI edit flow v2 (TS2-03): Python's `random.Random` (CPython 3.12) in TypeScript, bit for bit (guide D6.2, S12).
// MT19937 with `random.seed(int)` (init_by_array), `random()`, `getrandbits`, `_randbelow`, `shuffle`, `choice`, `sample`.
// The sim uses `Random(0).shuffle` for the effect menu (run.py:collection_menu) and `Random(seed).choice` /
// `Random(seed + 1).sample` for the sound picks (sound.py:main). Golden vectors: `__fixtures__/python-vectors.json`.

const N = 624;
const M = 397;
const MATRIX_A = 0x9908b0df;
const UPPER_MASK = 0x80000000;
const LOWER_MASK = 0x7fffffff;
// BigInt literals are not available at this project's compile target, so the constants are built.
const ZERO = BigInt(0);
const WORD_MASK = BigInt(0xffffffff);
const WORD_BITS = BigInt(32);

export class PyRandom {
  private readonly mt = new Array<number>(N).fill(0);
  private index = N;

  // sim: Python `random.Random(seed)` with an int seed: the key is the 32-bit words of abs(seed), least significant first.
  constructor(seed: number | bigint) {
    let n = typeof seed === 'bigint' ? seed : BigInt(seed);
    if (n < ZERO) n = -n;
    const key: number[] = [];
    while (n > ZERO) {
      key.push(Number(n & WORD_MASK));
      n >>= WORD_BITS;
    }
    if (!key.length) key.push(0);
    this.initByArray(key);
  }

  private initGenrand(s: number) {
    const mt = this.mt;
    mt[0] = s >>> 0;
    for (let i = 1; i < N; i++) {
      mt[i] = (Math.imul(1812433253, mt[i - 1] ^ (mt[i - 1] >>> 30)) + i) >>> 0;
    }
    this.index = N;
  }

  private initByArray(key: number[]) {
    const mt = this.mt;
    this.initGenrand(19650218);
    let i = 1;
    let j = 0;
    for (let k = Math.max(N, key.length); k > 0; k--) {
      mt[i] = ((mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1664525)) + key[j] + j) >>> 0;
      i++;
      j++;
      if (i >= N) {
        mt[0] = mt[N - 1];
        i = 1;
      }
      if (j >= key.length) j = 0;
    }
    for (let k = N - 1; k > 0; k--) {
      mt[i] = ((mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1566083941)) - i) >>> 0;
      i++;
      if (i >= N) {
        mt[0] = mt[N - 1];
        i = 1;
      }
    }
    mt[0] = 0x80000000;
  }

  private twist() {
    const mt = this.mt;
    let y: number;
    let kk = 0;
    for (; kk < N - M; kk++) {
      y = (mt[kk] & UPPER_MASK) | (mt[kk + 1] & LOWER_MASK);
      mt[kk] = (mt[kk + M] ^ (y >>> 1) ^ (y & 1 ? MATRIX_A : 0)) >>> 0;
    }
    for (; kk < N - 1; kk++) {
      y = (mt[kk] & UPPER_MASK) | (mt[kk + 1] & LOWER_MASK);
      mt[kk] = (mt[kk + (M - N)] ^ (y >>> 1) ^ (y & 1 ? MATRIX_A : 0)) >>> 0;
    }
    y = (mt[N - 1] & UPPER_MASK) | (mt[0] & LOWER_MASK);
    mt[N - 1] = (mt[M - 1] ^ (y >>> 1) ^ (y & 1 ? MATRIX_A : 0)) >>> 0;
    this.index = 0;
  }

  // The next 32 random bits (MT19937 genrand_uint32).
  genrand(): number {
    if (this.index >= N) this.twist();
    let y = this.mt[this.index++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }

  // Python `random()`: a float in [0, 1) with 53 random bits.
  random(): number {
    const a = this.genrand() >>> 5;
    const b = this.genrand() >>> 6;
    return (a * 67108864 + b) / 9007199254740992;
  }

  // Python `getrandbits(k)`. Up to 53 bits (a JS number); the sim never needs more.
  getrandbits(k: number): number {
    if (!Number.isInteger(k) || k < 0) throw new RangeError('number of bits must be a non-negative integer');
    if (k > 53) throw new RangeError('getrandbits: more than 53 bits is not supported');
    if (k === 0) return 0;
    if (k <= 32) return this.genrand() >>> (32 - k);
    let result = 0;
    let scale = 1;
    for (let left = k; left > 0; left -= 32) {
      let word = this.genrand();
      if (left < 32) word >>>= 32 - left;
      result += word * scale; // little-endian words
      scale *= 4294967296;
    }
    return result;
  }

  // Python `_randbelow(n)` (_randbelow_with_getrandbits): an int in [0, n), n > 0.
  randbelow(n: number): number {
    if (!Number.isInteger(n) || n <= 0) throw new RangeError('randbelow: n must be a positive integer');
    const k = n.toString(2).length;
    let r = this.getrandbits(k);
    while (r >= n) r = this.getrandbits(k);
    return r;
  }

  // Python `shuffle(x)`: in place.
  shuffle<T>(items: T[]): void {
    for (let i = items.length - 1; i >= 1; i--) {
      const j = this.randbelow(i + 1);
      const tmp = items[i];
      items[i] = items[j];
      items[j] = tmp;
    }
  }

  // Python `choice(seq)`.
  choice<T>(items: readonly T[]): T {
    if (!items.length) throw new RangeError('Cannot choose from an empty sequence');
    return items[this.randbelow(items.length)];
  }

  // Python `sample(population, k)` (no `counts`): a new list; the pool path for small populations, the set path for big ones.
  sample<T>(population: readonly T[], k: number): T[] {
    const n = population.length;
    if (!Number.isInteger(k) || k < 0 || k > n) throw new RangeError('Sample larger than population or is negative');
    const result = new Array<T>(k);
    let setsize = 21;
    if (k > 5) setsize += 4 ** Math.ceil(Math.log(k * 3) / Math.log(4));
    if (n <= setsize) {
      const pool = population.slice();
      for (let i = 0; i < k; i++) {
        const j = this.randbelow(n - i);
        result[i] = pool[j];
        pool[j] = pool[n - i - 1];
      }
    } else {
      const selected = new Set<number>();
      for (let i = 0; i < k; i++) {
        let j = this.randbelow(n);
        while (selected.has(j)) j = this.randbelow(n);
        selected.add(j);
        result[i] = population[j];
      }
    }
    return result;
  }
}
