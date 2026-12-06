// TSD-03: the candidates log keeps what it is given as plain JSON and never throws into the job.
import { CandidatesLog, CandidatesRow } from './ai.edit.candidates';

const row = (over: Partial<CandidatesRow> = {}): CandidatesRow => ({
  point: 'sound_effect',
  subject: { index: 0 },
  picked: 'a',
  candidates: [
    { id: 'a', ok: true, score: 2, detail: { start: 1.5 } },
    { id: 'b', ok: false, reason: 'mood_mismatch' },
  ],
  ...over,
});

describe('candidates log', () => {
  it('starts empty and keeps the rows in the order they were added', () => {
    const log = new CandidatesLog();
    expect(log.rows).toEqual([]);

    log.add(row());
    log.add(row({ point: 'music_opening', picked: null, note: 'none' }));

    expect(log.rows.map((r) => r.point)).toEqual(['sound_effect', 'music_opening']);
    expect(log.rows[0]).toEqual(row());
    expect(log.rows[1].note).toBe('none');
  });

  it('takes a function that builds the row, and runs it at once', () => {
    const log = new CandidatesLog();
    let n = 1;

    log.add(() => row({ subject: { n } }));
    n = 2;

    expect(log.rows[0].subject).toEqual({ n: 1 });
  });

  it('keeps a copy: a later change to the objects it was given does not change the row', () => {
    const log = new CandidatesLog();
    const given = row();

    log.add(given);
    given.candidates[0].detail!.start = 99;
    given.candidates.push({ id: 'c', ok: false });

    expect(log.rows[0]).toEqual(row());
  });

  it('never throws: a builder that throws or a row JSON cannot hold leaves the row out', () => {
    const log = new CandidatesLog();
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    expect(() =>
      log.add(() => {
        throw new Error('broken');
      })
    ).not.toThrow();
    expect(() => log.add(row({ subject: circular }))).not.toThrow();
    expect(() => log.add(null as unknown as CandidatesRow)).not.toThrow();

    expect(log.rows).toEqual([]);
  });

  it('adds nothing when a builder gives null (nothing to write at this point, TSD-04)', () => {
    const log = new CandidatesLog();

    log.add(() => null);
    log.add(() => row());

    expect(log.rows).toEqual([row()]);
  });
});
