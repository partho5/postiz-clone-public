// TS2-03: crc32 equals Python `zlib.crc32(text.encode())` (golden vectors), and the sound seed rule of Q20.
import { readFileSync } from 'fs';
import { join } from 'path';
import { crc32 } from './crc32';

const vectors = JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'python-vectors.json'), 'utf8'));

describe('crc32', () => {
  it('equals the Python value for every vector text (ASCII, accents, CJK, emoji, long)', () => {
    for (const row of vectors.crc32) {
      expect(crc32(row.s)).toBe(row.crc32);
      expect(crc32(row.s) % 100000).toBe(row.seed);
    }
  });

  it('the check value of the CRC-32 standard, and the empty text', () => {
    expect(crc32('123456789')).toBe(0xcbf43926);
    expect(crc32('')).toBe(0);
  });

  it('takes bytes as well as text', () => {
    expect(crc32(new TextEncoder().encode('héllo'))).toBe(crc32('héllo'));
  });
});
