// The backfill of CreditBucket.source (TSC-01): the CASE in the migration, read as text and applied to the kinds of
// rows production holds, gives every lot the source the owner expects.
import { readFileSync } from 'fs';
import { join } from 'path';

const SQL = readFileSync(
  join(__dirname, '20261210120000_credit_bucket_source', 'migration.sql'),
  'utf8'
);

type Row = { type: string; grantKey: string | null };

// The WHEN conditions of the first CASE (source) and of the second (note), in order.
const cases = (column: string) => {
  const block = SQL.match(
    new RegExp(`"${column}" = CASE([\\s\\S]*?)\\bEND\\b`)
  )![1];
  return [...block.matchAll(/WHEN (.+?) THEN (NULL|'[^']*')/g)].map((m) => ({
    when: m[1],
    then: m[2] === 'NULL' ? null : m[2].slice(1, -1),
  }));
};

// Evaluates one condition of the migration: "type" = 'X', "type" IN ('X', 'Y'), "grantKey" LIKE 'prefix%',
// and the OR of those, against a row.
const holds = (when: string, row: Row) =>
  when.split(' OR ').some((part) => {
    const eq = part.match(/^"type" = '(\w+)'$/);
    if (eq) {
      return row.type === eq[1];
    }
    const some = part.match(/^"type" IN \((.+)\)$/);
    if (some) {
      return some[1].split(',').map((x) => x.trim().slice(1, -1)).includes(row.type);
    }
    const like = part.match(/^"grantKey" LIKE '(.+)%'$/);
    if (like) {
      return row.grantKey !== null && row.grantKey.startsWith(like[1]);
    }
    throw new Error(`Unknown condition ${part}`);
  });

const sourceOf = (row: Row) => {
  const hit = cases('source').find((c) => holds(c.when, row));
  return hit ? hit.then : SQL.match(/ELSE '(\w+)'\nEND::"CreditBucketSource"/)![1];
};

const noteOf = (row: Row) =>
  cases('note').find((c) => holds(c.when, row))?.then ?? null;

describe('migration 20261210120000_credit_bucket_source', () => {
  it.each<[string, Row, string]>([
    ['a free trial', { type: 'TRIAL', grantKey: 'trial:acc-1' }, 'TRIAL'],
    ['an old monthly free allowance', { type: 'TRIAL', grantKey: 'free:acc-1:2026-11' }, 'BONUS'],
    ['a manual bonus', { type: 'TRIAL', grantKey: 'manual-bonus:a@b.c:2026-12-01' }, 'BONUS'],
    ['a plan payment', { type: 'PLAN', grantKey: 'paypal:event:WH-1' }, 'PLAN_PAYMENT'],
    ['a capture', { type: 'EXTRA', grantKey: 'paypal:capture:CAP-1' }, 'PURCHASE'],
    ['an extra order', { type: 'EXTRA', grantKey: 'order:o-1' }, 'PURCHASE'],
    ['a single order', { type: 'SINGLE', grantKey: 'order:o-2' }, 'PURCHASE'],
    ['a refund', { type: 'REFUND', grantKey: null }, 'REFUND'],
    ['a refund with a key', { type: 'REFUND', grantKey: 'order:o-3' }, 'REFUND'],
    ['a reversal', { type: 'REVERSAL', grantKey: 'reversal:x' }, 'REVERSAL'],
    ['a reversal under a paypal key', { type: 'REVERSAL', grantKey: 'paypal:event:WH-2' }, 'REVERSAL'],
    ['a plan lot without a key', { type: 'PLAN', grantKey: null }, 'PLAN_PAYMENT'],
    ['an extra lot with an unknown key', { type: 'EXTRA', grantKey: 'starter:acc' }, 'PURCHASE'],
    ['a single lot without a key', { type: 'SINGLE', grantKey: null }, 'PURCHASE'],
    ['a trial lot without a key', { type: 'TRIAL', grantKey: null }, 'TRIAL'],
  ])('%s gets its source', (_name, row, source) => {
    expect(sourceOf(row)).toBe(source);
  });

  it('notes the old monthly free allowance and the manual bonus, and nothing else', () => {
    expect(noteOf({ type: 'TRIAL', grantKey: 'free:acc-1:2026-11' })).toBe('old monthly free allowance');
    expect(noteOf({ type: 'TRIAL', grantKey: 'manual-bonus:a@b.c:2026-12-01' })).toBe('manual bonus');
    expect(noteOf({ type: 'TRIAL', grantKey: 'trial:acc-1' })).toBeNull();
    expect(noteOf({ type: 'PLAN', grantKey: 'paypal:event:WH-1' })).toBeNull();
    expect(noteOf({ type: 'REFUND', grantKey: null })).toBeNull();
  });

  it('is safe on a live table: nullable first, backfilled, then NOT NULL, and the money-table policy restored', () => {
    const at = (needle: string) => SQL.indexOf(needle);
    expect(at('ADD COLUMN     "note" TEXT')).toBeGreaterThan(-1);
    expect(SQL).toContain('ADD COLUMN     "source" "CreditBucketSource";');
    expect(at('CREATE TYPE "CreditBucketSource"')).toBeLessThan(at('ADD COLUMN'));
    expect(at('ADD COLUMN')).toBeLessThan(at('UPDATE "CreditBucket"'));
    expect(at('NO FORCE ROW LEVEL SECURITY')).toBeLessThan(at('UPDATE "CreditBucket"'));
    expect(at('UPDATE "CreditBucket"')).toBeLessThan(at('\nALTER TABLE "CreditBucket" FORCE ROW LEVEL SECURITY;'));
    expect(at('UPDATE "CreditBucket"')).toBeLessThan(at('ALTER COLUMN "source" SET NOT NULL'));
    expect(SQL).not.toMatch(/\bpublic\b/);
  });
});
