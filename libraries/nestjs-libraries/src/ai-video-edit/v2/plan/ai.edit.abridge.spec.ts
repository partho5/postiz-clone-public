// TS2-07: the abridged event log against the sim's abridge-events.py (golden: `to-build/golden/print_plan_inputs.py helpers`, section
// `abridge`: the rules of its docstring and the half-up ties of the seconds; and `run <name>`: the activity file of each proof run).
import { readFileSync } from 'fs';
import { join } from 'path';
import { abridge, activityRows, activityText, secHalfUp } from './ai.edit.abridge';

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, '__fixtures__', name), 'utf8'));
const helpers = fixture('transcript-vectors.json');

describe('abridge', () => {
  it.each(helpers.abridge.map((c: any): [string, any] => [c.name, c]))('%s equals the sim', (_name, c) => {
    expect(abridge(c.log)).toEqual(c.rows);
  });

  it.each(['reference', 'newest'])('the trimmed event log of the %s proof run gives the sim\'s activity rows', (run) => {
    const f = fixture(`trimmed-${run}.json`);

    expect(activityRows(f.expected.eventlog)).toEqual(f.expected.activity_rows);
    expect(activityText(activityRows(f.expected.eventlog))).toBe(f.expected.activity_text);
  });

  it('does not change the log it reads', () => {
    const log = { video: { duration_ms: 9000 }, activity_map: [{ type: 'slide_change', start_ms: 5000, end_ms: 5000 }, { type: 'motion', start_ms: 1000, end_ms: 3000 }] };
    const before = JSON.stringify(log);

    abridge(log);

    expect(JSON.stringify(log)).toBe(before);
  });
});

describe('secHalfUp', () => {
  it('rounds a tie of the hundredths away from zero (Decimal ROUND_HALF_UP)', () => {
    expect([1005, 1015, 1004, 1006, 5, 15, 0, 123455].map(secHalfUp)).toEqual([1.01, 1.02, 1.0, 1.01, 0.01, 0.02, 0, 123.46]);
    expect(secHalfUp(-1005)).toBe(-1.01);
  });
});

describe('activityText', () => {
  it('matches the sim\'s lines: a moment as "- a s:", a range as "- a-b s:", six significant digits', () => {
    const t = helpers.activity_text;

    expect(activityText(t.rows)).toBe(t.text);
  });
});
