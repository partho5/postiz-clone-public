// AI edit flow v2 (TS2-03): Python's number and JSON text in TypeScript, character for character (guide D6.2).
// One different prompt byte gives another model answer, so the prompt numbers must read exactly as the sim's:
// `round` (half to even), `repr(float)`, `f"{x:g}"`, `f"{x:.Nf}"`, `int(x)` and `json.dumps` with the sim's arguments.
// Rounding is done on the exact decimal value of the double (as CPython does), never on a binary shortcut.
// Golden vectors: `__fixtures__/python-vectors.json`.

// A JS number that is an integer is an `int` in `jsonDumps`; wrap a float with an integer value (Python `1.0`) in `PyFloat`.
export class PyFloat {
  constructor(public readonly value: number) {}
}
export const pyFloat = (value: number) => new PyFloat(value);

// BigInt literals and `**` on bigints are not available at this project's compile target, so the constants are built.
const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const TWO_52 = BigInt(4503599627370496);
const bigPow = (base: number, exp: number): bigint => {
  let result = ONE;
  let factor = BigInt(base);
  for (let e = exp; e > 0; e = Math.floor(e / 2)) {
    if (e % 2 === 1) result *= factor;
    factor *= factor;
  }
  return result;
};

// |x| = digits / 10^scale, exactly (a double is mantissa * 2^exp).
const exactDecimal = (x: number): { digits: bigint; scale: number } => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, Math.abs(x));
  const bits = view.getBigUint64(0);
  const biased = Number(bits / TWO_52); // the sign bit is 0, so this is the 11 exponent bits
  const fraction = bits % TWO_52;
  const mantissa = biased === 0 ? fraction : fraction + TWO_52;
  const exp = (biased === 0 ? 1 : biased) - 1075;
  if (exp >= 0) return { digits: mantissa * bigPow(2, exp), scale: 0 };
  return { digits: mantissa * bigPow(5, -exp), scale: -exp };
};

const isNegative = (x: number) => x < 0 || Object.is(x, -0);

// round-half-to-even of digits / 10^drop (drop >= 0).
const divRoundHalfEven = (digits: bigint, drop: number): bigint => {
  if (drop <= 0) return digits * bigPow(10, -drop);
  const divisor = bigPow(10, drop);
  let q = digits / divisor;
  const twice = (digits % divisor) * TWO;
  if (twice > divisor || (twice === divisor && q % TWO === ONE)) q += ONE;
  return q;
};

const finite = (x: number, what: string) => {
  if (!Number.isFinite(x)) throw new RangeError(`${what}: ${x} is not finite`);
};

const pad = (text: string, width?: number, align: '<' | '>' = '>') =>
  width === undefined ? text : align === '<' ? text.padEnd(width) : text.padStart(width);

export interface PyNumberFormat {
  plus?: boolean; // the "+" sign option
  width?: number;
  align?: '<' | '>'; // numbers are right-aligned by default
}

const withSign = (negative: boolean, body: string, opts?: PyNumberFormat) =>
  pad((negative ? '-' : opts?.plus ? '+' : '') + body, opts?.width, opts?.align);

// Python `round(x)` (no digits: half to even, an int) and `round(x, ndigits)` (a float, correctly rounded).
export const pyRound = (x: number, ndigits?: number): number => {
  finite(x, 'round');
  const { digits, scale } = exactDecimal(x);
  const nd = ndigits ?? 0;
  const q = divRoundHalfEven(digits, scale - nd);
  if (ndigits === undefined && q === ZERO) return 0;
  return Number(`${isNegative(x) ? '-' : ''}${q}e${-nd}`);
};

// Python `int(x)` for a float: truncation toward zero.
export const pyInt = (x: number): number => {
  finite(x, 'int');
  return Math.trunc(x) || 0;
};

// Python `f"{x:.{ndigits}f}"`.
export const formatFixed = (x: number, ndigits: number, opts?: PyNumberFormat): string => {
  if (Number.isNaN(x)) return pad('nan', opts?.width, opts?.align);
  if (!Number.isFinite(x)) return withSign(x < 0, 'inf', opts);
  const { digits, scale } = exactDecimal(x);
  const text = divRoundHalfEven(digits, scale - ndigits).toString().padStart(ndigits + 1, '0');
  const body = ndigits > 0 ? `${text.slice(0, -ndigits)}.${text.slice(-ndigits)}` : text;
  return withSign(isNegative(x), body, opts);
};

// Python `f"{n:d}"` / `f"{n:+d}"` for an int.
export const formatInt = (n: number, opts?: PyNumberFormat): string => withSign(n < 0, String(Math.abs(n)), opts);

// The decimal exponent form Python prints: at least two exponent digits and always a sign ("1e-05", "1.5e+20").
const exponentText = (exp: number) => `e${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;

// Python `f"{x:g}"` (precision 6, the "+" option): six significant digits, trailing zeros dropped.
export const formatG = (x: number, opts?: PyNumberFormat & { precision?: number }): string => {
  if (Number.isNaN(x)) return pad('nan', opts?.width, opts?.align);
  if (!Number.isFinite(x)) return withSign(x < 0, 'inf', opts);
  const precision = opts?.precision === undefined ? 6 : Math.max(opts.precision, 1);
  const negative = isNegative(x);
  if (x === 0) return withSign(negative, '0', opts);
  const { digits, scale } = exactDecimal(x);
  const length = digits.toString().length;
  let exp = length - 1 - scale;
  let sig = divRoundHalfEven(digits, length - precision).toString();
  if (sig.length > precision) {
    sig = sig.slice(0, precision); // 9.99999 -> 10.0000: one more digit before the point, the digits are 1000..
    exp += 1;
  }
  let body: string;
  if (exp < -4 || exp >= precision) {
    const rest = sig.slice(1).replace(/0+$/, '');
    body = `${sig[0]}${rest ? `.${rest}` : ''}${exponentText(exp)}`;
  } else if (exp >= 0) {
    const rest = sig.slice(exp + 1).replace(/0+$/, '');
    body = `${sig.slice(0, exp + 1)}${rest ? `.${rest}` : ''}`;
  } else {
    const rest = `${'0'.repeat(-exp - 1)}${sig}`.replace(/0+$/, '');
    body = `0.${rest}`;
  }
  return withSign(negative, body, opts);
};

// Python `repr(float)`: the shortest text that reads back as the same double ("1.0", "0.1", "1e-05", "1e+16").
export const reprFloat = (x: number): string => {
  if (Number.isNaN(x)) return 'nan';
  if (!Number.isFinite(x)) return x < 0 ? '-inf' : 'inf';
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
  const [mantissa, exponent] = Math.abs(x).toExponential().split('e'); // shortest digits that round-trip
  const sig = mantissa.replace('.', '');
  const exp = Number(exponent);
  const decpt = exp + 1; // value = 0.<sig> * 10^decpt
  const sign = x < 0 ? '-' : '';
  if (decpt <= -4 || decpt > 16) {
    return `${sign}${sig[0]}${sig.length > 1 ? `.${sig.slice(1)}` : ''}${exponentText(exp)}`;
  }
  if (decpt <= 0) return `${sign}0.${'0'.repeat(-decpt)}${sig}`;
  if (decpt >= sig.length) return `${sign}${sig}${'0'.repeat(decpt - sig.length)}.0`;
  return `${sign}${sig.slice(0, decpt)}.${sig.slice(decpt)}`;
};

// Python `repr(str)`: single quotes unless the text has a ' and no ", backslash, quote and \n \r \t escaped, other control characters
// as \xNN. Printable non-ASCII text stays as it is (the sim's notes quote model labels with it).
export const reprStr = (text: string): string => {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  let body = '';
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (ch === '\\' || ch === quote) body += `\\${ch}`;
    else if (ch === '\n') body += '\\n';
    else if (ch === '\r') body += '\\r';
    else if (ch === '\t') body += '\\t';
    else if (code < 0x20 || (code >= 0x7f && code < 0xa0)) body += `\\x${code.toString(16).padStart(2, '0')}`;
    else body += ch;
  }
  return `${quote}${body}${quote}`;
};

// ---- json.dumps ----

export interface PyJsonOptions {
  indent?: number; // Python `indent=` (the sim uses 1); absent = one line with ", " and ": "
  ensureAscii?: boolean; // Python default true; the sim passes false where it writes text for people
  sortKeys?: boolean; // by code point, as Python
}

const ESCAPES: { [char: string]: string } = { '"': '\\"', '\\': '\\\\', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t' };

const jsonString = (text: string, ensureAscii: boolean): string => {
  const pattern = ensureAscii ? /[\\"]|[^\x20-\x7e]/g : /[\x00-\x1f\\"\b\f\n\r\t]/g;
  return `"${text.replace(pattern, (c) => ESCAPES[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}"`;
};

const compareCodePoints = (a: string, b: string): number => {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a.codePointAt(i)!;
    const y = b.codePointAt(j)!;
    if (x !== y) return x - y;
    i += x > 0xffff ? 2 : 1;
    j += y > 0xffff ? 2 : 1;
  }
  return a.length - i - (b.length - j);
};

const jsonNumber = (x: number, isFloat: boolean): string => {
  if (Number.isNaN(x)) return 'NaN';
  if (!Number.isFinite(x)) return x < 0 ? '-Infinity' : 'Infinity';
  if (isFloat || !Number.isInteger(x) || Object.is(x, -0)) return reprFloat(x);
  return Math.abs(x) < 1e21 ? String(x) : BigInt(x).toString();
};

// Python `json.dumps(value, ...)`. Keys keep their insertion order: pass a `Map` where a key could look like an integer
// (a plain JS object lists those first). A JS number with an integer value is an int; use `pyFloat(x)` for `1.0`.
export const jsonDumps = (value: unknown, opts: PyJsonOptions = {}): string => {
  const ensureAscii = opts.ensureAscii ?? true;
  const itemSeparator = opts.indent === undefined ? ', ' : ',';
  const render = (v: unknown, level: number): string => {
    if (v === null) return 'null';
    if (v === true) return 'true';
    if (v === false) return 'false';
    if (typeof v === 'number') return jsonNumber(v, false);
    if (v instanceof PyFloat) return jsonNumber(v.value, true);
    if (typeof v === 'string') return jsonString(v, ensureAscii);
    const wrap = (open: string, close: string, parts: string[]) => {
      if (!parts.length) return open + close;
      if (opts.indent === undefined) return open + parts.join(itemSeparator) + close;
      const inner = '\n' + ' '.repeat(opts.indent * (level + 1));
      return `${open}${inner}${parts.join(itemSeparator + inner)}\n${' '.repeat(opts.indent * level)}${close}`;
    };
    if (Array.isArray(v)) return wrap('[', ']', v.map((item) => render(item, level + 1)));
    if (v instanceof Map || (typeof v === 'object' && v !== undefined)) {
      let entries: [string, unknown][] = v instanceof Map ? Array.from(v.entries(), ([k, item]) => [String(k), item]) : Object.entries(v as object);
      if (opts.sortKeys) entries = entries.slice().sort((a, b) => compareCodePoints(a[0], b[0]));
      return wrap('{', '}', entries.map(([k, item]) => `${jsonString(k, ensureAscii)}: ${render(item, level + 1)}`));
    }
    throw new TypeError(`jsonDumps: a ${typeof v} is not JSON serializable`);
  };
  return render(value, 0);
};

// Python's `sum` of floats (3.12: Neumaier's compensated sum), so a sum or a mean reads exactly as the sim's.
export const pySum = (xs: readonly number[]): number => {
  let result = 0;
  let c = 0;
  for (const x of xs) {
    const t = result + x;
    c += Math.abs(result) >= Math.abs(x) ? result - t + x : x - t + result;
    result = t;
  }
  return c && Number.isFinite(c) ? result + c : result;
};

// Python's `x // y` for floats with a positive divisor (CPython's float floor division: the exact floor of the quotient, not of the rounded one).
export const pyFloorDiv = (x: number, y: number): number => {
  const mod = x % y;
  const div = (x - mod) / y;
  const floor = Math.floor(div);
  return div - floor > 0.5 ? floor + 1 : floor;
};
