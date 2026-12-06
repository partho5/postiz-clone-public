// Users tab and the log of one person (TSD-10), the pure parts: the people, log and data queries, the days of the log,
// the filter and toggles, and the log page's address. Run from the repo root:
//   npx jest -c libraries/nestjs-libraries/jest.config.cjs --roots '<rootDir>/apps/frontend/src' \
//     --transform '{"^.+\\.tsx?$":["ts-jest",{"isolatedModules":true,"tsconfig":{"jsx":"react-jsx","esModuleInterop":true}}]}' \
//     users.logic
import {
  dataQuery,
  defaultRange,
  filterLines,
  groupByDay,
  isDeferred,
  logQuery,
  logStateQuery,
  peopleQuery,
  rangeTimes,
  readLogState,
  shortId,
} from './users.logic';

// A log line at a UTC time, shown in a phone clock six hours east.
const line = (
  at: string,
  over: Partial<{
    who: 'PHONE' | 'SERVER';
    error: boolean;
    text: string;
    video: string | null;
    edit: string;
  }> = {}
) => {
  const time = new Date(Date.parse(at) + 6 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
  return {
    at,
    time,
    who: over.who ?? 'PHONE',
    error: over.error ?? false,
    text: over.text ?? `line at ${at}`,
    video: over.video ?? null,
    ...(over.edit ? { edit: over.edit } : {}),
    data: null,
  };
};

const NO_FILTER = { text: '', phoneOnly: false, serverOnly: false, errorsOnly: false };

describe('peopleQuery', () => {
  it('sends the search trimmed, the order, the cursor and the page size', () => {
    expect(peopleQuery({ q: '  ann@example.com ', sort: 'errors', cursor: 'c2', limit: 50 })).toBe(
      'q=ann%40example.com&sort=errors&cursor=c2&limit=50'
    );
  });

  it('leaves out an empty or blank search and a missing cursor and size', () => {
    expect(peopleQuery({ q: '   ', sort: 'last_seen' })).toBe('sort=last_seen');
    expect(peopleQuery({ q: '', sort: 'edits', cursor: '' })).toBe('sort=edits');
    expect(peopleQuery({})).toBe('');
  });

  it('keeps a device id as typed (only the ends trimmed)', () => {
    expect(peopleQuery({ q: ' 9f3a0c ', sort: 'last_seen' })).toBe('q=9f3a0c&sort=last_seen');
  });
});

describe('logQuery', () => {
  it('sends the range, the cursor and the size, and leaves out the missing ones', () => {
    expect(logQuery({ from: '2026-12-01T00:00:00.000Z', to: '2026-12-06T00:00:00.000Z', cursor: 'abc' })).toBe(
      'from=2026-12-01T00%3A00%3A00.000Z&to=2026-12-06T00%3A00%3A00.000Z&cursor=abc'
    );
    expect(logQuery({})).toBe('');
  });
});

describe('dataQuery', () => {
  const base = { deferred: true as const, bytes: 300000, sha256: 'h' };

  it('asks a trace row by edit and seq', () => {
    expect(dataQuery({ ...base, edit_id: 'e1', seq: 4 })).toBe('edit=e1&seq=4');
    expect(dataQuery({ ...base, edit_id: 'e1', seq: 0 })).toBe('edit=e1&seq=0');
  });

  it('asks a stage row by edit, stage and task, the task sent even when empty', () => {
    expect(dataQuery({ ...base, edit_id: 'e1', stage: 'plan', task: 't9' })).toBe('edit=e1&stage=plan&task=t9');
    expect(dataQuery({ ...base, edit_id: 'e1', stage: 'plan', task: '' })).toBe('edit=e1&stage=plan&task=');
  });

  it('asks the edit alone by its id, and a caption by its id', () => {
    expect(dataQuery({ ...base, edit_id: 'e1' })).toBe('edit=e1');
    expect(dataQuery({ ...base, caption_id: 'c1' })).toBe('caption=c1');
  });

  it('knows a deferred payload from inline data', () => {
    expect(isDeferred({ ...base, edit_id: 'e1', seq: 1 })).toBe(true);
    expect(isDeferred({ deferred: 'yes' })).toBe(false);
    expect(isDeferred({ a: 1 })).toBe(false);
    expect(isDeferred(null)).toBe(false);
    expect(isDeferred('text')).toBe(false);
  });
});

describe('groupByDay', () => {
  it('puts the newest day first and the newest line first within a day', () => {
    const lines = [
      line('2026-12-04T03:00:00.000Z', { text: 'b1' }),
      line('2026-12-05T02:00:00.000Z', { text: 'a1' }),
      line('2026-12-04T05:00:00.000Z', { text: 'b2' }),
      line('2026-12-05T09:00:00.000Z', { text: 'a2' }),
    ];
    const days = groupByDay(lines);
    expect(days.map((d) => d.day)).toEqual(['2026-12-05', '2026-12-04']);
    expect(days[0].lines.map((l) => l.text)).toEqual(['a2', 'a1']);
    expect(days[1].lines.map((l) => l.text)).toEqual(['b2', 'b1']);
  });

  it('cuts days on the phone clock, not on UTC', () => {
    // 20:00 UTC on the 4th is 02:00 on the 5th in a phone six hours east
    const days = groupByDay([line('2026-12-04T20:00:00.000Z', { text: 'late' }), line('2026-12-04T10:00:00.000Z')]);
    expect(days.map((d) => d.day)).toEqual(['2026-12-05', '2026-12-04']);
    expect(days[0].lines[0].text).toBe('late');
  });

  it('keeps the order lines came in when they share a time', () => {
    const at = '2026-12-05T09:00:00.000Z';
    const days = groupByDay([line(at, { text: 'first' }), line(at, { text: 'second' })]);
    expect(days[0].lines.map((l) => l.text)).toEqual(['first', 'second']);
  });

  it('gives no days for no lines', () => {
    expect(groupByDay([])).toEqual([]);
  });
});

describe('filterLines', () => {
  const lines = [
    line('2026-12-05T01:00:00.000Z', { who: 'PHONE', text: 'clicked record' }),
    line('2026-12-05T02:00:00.000Z', { who: 'PHONE', text: 'error: IOException', error: true }),
    line('2026-12-05T03:00:00.000Z', { who: 'SERVER', text: 'stage plan done', video: 'vid-12345678-abc', edit: 'edit-77' }),
    line('2026-12-05T04:00:00.000Z', { who: 'SERVER', text: 'render report: 2 failures', error: true }),
  ];
  const texts = (filter: Partial<typeof NO_FILTER>) => filterLines(lines, { ...NO_FILTER, ...filter }).map((l) => l.text);

  it('lets every line through with no filter', () => {
    expect(texts({})).toHaveLength(4);
  });

  it('narrows by text over the line, its video and its edit, case ignored and trimmed', () => {
    expect(texts({ text: 'RECORD' })).toEqual(['clicked record']);
    expect(texts({ text: 're' })).toEqual(['clicked record', 'render report: 2 failures']);
    expect(texts({ text: ' edit-77 ' })).toEqual(['stage plan done']);
    expect(texts({ text: 'vid-1234' })).toEqual(['stage plan done']);
    expect(texts({ text: 'nothing like this' })).toEqual([]);
  });

  it('narrows to phone only, server only or errors only', () => {
    expect(texts({ phoneOnly: true })).toEqual(['clicked record', 'error: IOException']);
    expect(texts({ serverOnly: true })).toEqual(['stage plan done', 'render report: 2 failures']);
    expect(texts({ errorsOnly: true })).toEqual(['error: IOException', 'render report: 2 failures']);
  });

  it('combines the toggles and the text', () => {
    expect(texts({ serverOnly: true, errorsOnly: true })).toEqual(['render report: 2 failures']);
    expect(texts({ phoneOnly: true, errorsOnly: true, text: 'io' })).toEqual(['error: IOException']);
    expect(texts({ phoneOnly: true, text: 'render' })).toEqual([]);
  });
});

describe('the log page address', () => {
  const now = new Date(2026, 11, 6, 15, 30);
  const params = (query: string) => new URLSearchParams(query);

  it('opens on the last 7 days, today included, with no filter', () => {
    expect(defaultRange(now)).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    expect(readLogState(params(''), now)).toEqual({ from: '2026-11-30', to: '2026-12-06', ...NO_FILTER });
  });

  it('reads the range, the filter and the toggles it keeps', () => {
    expect(readLogState(params('from=2026-12-01&to=2026-12-03&q=edit-77&phone=1&errors=1'), now)).toEqual({
      from: '2026-12-01',
      to: '2026-12-03',
      text: 'edit-77',
      phoneOnly: true,
      serverOnly: false,
      errorsOnly: true,
    });
  });

  it('falls back to the default range for a day that is not one', () => {
    const state = readLogState(params('from=yesterday&to=2026-12'), now);
    expect([state.from, state.to]).toEqual(['2026-11-30', '2026-12-06']);
  });

  it('writes the range, the text when there is one and each toggle that is on, and reads back the same', () => {
    const state = { from: '2026-12-01', to: '2026-12-03', text: 'e 1', phoneOnly: false, serverOnly: true, errorsOnly: false };
    const query = logStateQuery(state);
    expect(query).toBe('from=2026-12-01&to=2026-12-03&q=e+1&server=1');
    expect(readLogState(params(query), now)).toEqual(state);
    expect(logStateQuery({ ...state, text: '  ', serverOnly: false })).toBe('from=2026-12-01&to=2026-12-03');
  });

  it('reads the whole of both days of the range', () => {
    const { from, to } = rangeTimes('2026-12-01', '2026-12-03');
    expect(from).toBe(new Date(2026, 11, 1, 0, 0, 0, 0).toISOString());
    expect(to).toBe(new Date(2026, 11, 3, 23, 59, 59, 999).toISOString());
  });
});

describe('shortId', () => {
  it('shows the first 8 characters of a video id', () => {
    expect(shortId('cmb12345xyz')).toBe('cmb12345');
    expect(shortId('abc')).toBe('abc');
  });
});
