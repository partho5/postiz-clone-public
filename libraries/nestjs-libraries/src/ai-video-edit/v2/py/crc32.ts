// AI edit flow v2 (TS2-03): Python's `zlib.crc32` (guide S12: the sound seed is `zlib.crc32(name) % 100000`, Q20).

const TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

// `zlib.crc32(text.encode())`: the unsigned 32-bit CRC of the UTF-8 bytes of a text (or of the bytes given).
export const crc32 = (data: string | Uint8Array): number => {
  const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};
