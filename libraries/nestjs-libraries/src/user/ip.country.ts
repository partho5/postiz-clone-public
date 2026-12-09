// Audience info: the country of an address, from the DB-IP Lite country database shipped with the server
// (IP Geolocation by DB-IP, CC BY 4.0; libraries/nestjs-libraries/assets). Looked up in process: no address is sent out.
import { Logger } from '@nestjs/common';
import { existsSync, readFileSync } from 'fs';
import { isIP } from 'net';
import { dirname, join } from 'path';
import { CountryResponse, Reader } from 'mmdb-lib';
import { isPrivateIp } from '@gitroom/nestjs-libraries/user/client.ip';

const DATABASE = join('libraries', 'nestjs-libraries', 'assets', 'dbip-country-lite.mmdb');

// undefined: not read yet; null: the file is missing or unreadable.
let reader: Reader<CountryResponse> | null | undefined;

// The database file in the nearest folder above this one that has it: the source tree and the built `dist` both sit
// under the repository root.
const databasePath = () => {
  let folder = __dirname;
  while (!existsSync(join(folder, DATABASE)) && dirname(folder) !== folder) {
    folder = dirname(folder);
  }
  return join(folder, DATABASE);
};

// Reads the database into memory. The backend calls it once at startup. A missing or unreadable file never throws:
// every country is then empty.
export const loadIpCountry = (path: string = databasePath()) => {
  try {
    reader = new Reader<CountryResponse>(readFileSync(path));
  } catch (err) {
    reader = null;
    new Logger('IpCountry').warn(
      `No country database, countries stay empty: ${(err as Error).message}`
    );
  }
};

// The two-letter country code of an address; null for a private, unknown or malformed one, and with no database.
export const countryOfIp = (ip?: string | null): string | null => {
  const address = (ip ?? '').replace(/^::ffff:(?=\d+\.)/i, '');
  if (!isIP(address) || isPrivateIp(address)) {
    return null;
  }
  if (reader === undefined) {
    loadIpCountry();
  }
  try {
    const code = reader?.get(address)?.country?.iso_code;
    // ZZ is the database's code for an address it knows no country of
    return code && code !== 'ZZ' ? code : null;
  } catch {
    return null;
  }
};
