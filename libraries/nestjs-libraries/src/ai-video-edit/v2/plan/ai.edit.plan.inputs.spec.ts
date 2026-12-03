// TS2-07: the trimmed inputs against the sim (cuts.py:trimmed_inputs). Golden: the two proof runs' source words, event log and cuts.json
// give the trimmed words, segments and event log the sim saved in the run's trimmed/ folder (`to-build/golden/print_plan_inputs.py run <name>`).
import { readFileSync } from 'fs';
import { join } from 'path';
import { activityRows, activityText } from './ai.edit.abridge';
import { PlanInputsError, parseCuts, planInputsOf, storedPlanInputs, trimmedInputs } from './ai.edit.plan.inputs';
import { transcript } from './ai.edit.transcript';

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, '__fixtures__', name), 'utf8'));

describe.each(['reference', 'newest'])('trimmed inputs: the %s proof run equals the sim (golden)', (run) => {
  const f = fixture(`trimmed-${run}.json`);
  const cuts = parseCuts(f.cuts);

  it('builds the trimmed words, segments and event log of cuts.json (output time)', () => {
    const made = trimmedInputs(cuts, f.source);

    expect(made.sub).toEqual(f.expected.sub);
    expect(made.eventlog).toEqual(f.expected.eventlog);
    expect(made.tm.outputMs).toBe(f.cuts.output_ms);
  });

  it('gives the abridged activity and the transcript the sim\'s prompts read', () => {
    const made = trimmedInputs(cuts, f.source);

    expect(activityRows(made.eventlog)).toEqual(f.expected.activity_rows);
    expect(activityText(activityRows(made.eventlog))).toBe(f.expected.activity_text);
    expect(transcript(made.sub.words)).toBe(f.expected.transcript);
  });

  it('does not change the words or the event log it reads', () => {
    const before = JSON.stringify(f.source);

    trimmedInputs(cuts, f.source);

    expect(JSON.stringify(f.source)).toBe(before);
  });

  it('keeps what the row stores and rebuilds the same time map from it', () => {
    const stored = storedPlanInputs(cuts, trimmedInputs(cuts, f.source), null);
    const again = planInputsOf(JSON.parse(JSON.stringify(stored)));

    expect(stored).toMatchObject({ source_ms: f.cuts.source_ms, output_ms: f.cuts.output_ms, clef: null });
    expect(again?.tm.outputMs).toBe(f.cuts.output_ms);
    expect(again?.sub).toEqual(f.expected.sub);
    expect(again?.clef).toBeNull();
  });
});

describe('trimmed inputs: the cases of the cuts', () => {
  const word = (text: string, startMs: number, endMs: number) => ({ text, startMs, endMs, type: 'word' });
  const source = {
    sub: {
      language: 'eng',
      words: [word('one', 0, 400), word('um', 500, 700), word('two', 800, 1200), word('three', 1300, 1700)],
      segments: [{ text: 'one um two three', startMs: 0, endMs: 1700, words: [word('one', 0, 400), word('um', 500, 700), word('two', 800, 1200), word('three', 1300, 1700)] }],
    },
    eventlog: {
      video: { duration_ms: 2000, width: 1080 },
      activity_map: [{ type: 'brush', start_ms: 900, end_ms: 1100 }],
      chapters: [{ t_ms: 1300, kind: 'text' }],
      facecam_track: [{ t_ms: 0, cx: 0.5 }, { t_ms: 1500, cx: 0.4 }],
    },
  };

  it('drops a word that lies inside a cut, joins the segment text again and maps every other time', () => {
    const { sub, eventlog } = trimmedInputs({ source_ms: 2000, cuts: [{ src_start_ms: 450, src_end_ms: 750 }] }, source as any);

    expect(sub.words.map((w) => [w.text, w.startMs, w.endMs])).toEqual([['one', 0, 400], ['two', 500, 900], ['three', 1000, 1400]]);
    expect(sub.segments![0]).toMatchObject({ text: 'one two three', startMs: 0, endMs: 1400 });
    expect(eventlog.activity_map[0]).toMatchObject({ start_ms: 600, end_ms: 800 });
    expect(eventlog.chapters![0].t_ms).toBe(1000);
    expect(eventlog.facecam_track.map((f) => f.t_ms)).toEqual([0, 1200]);
    expect(eventlog.video).toEqual({ duration_ms: 1700, width: 1080, source_duration_ms: 2000 });
  });

  it('keeps a word that only touches a cut, and maps a chapter named by `start_ms` (the phone\'s request)', () => {
    const phone = JSON.parse(JSON.stringify(source));
    phone.eventlog.chapters = [{ start_ms: 1300, kind: 'text' }];

    const { sub, eventlog } = trimmedInputs({ source_ms: 2000, cuts: [{ src_start_ms: 600, src_end_ms: 900 }] }, phone);

    expect(sub.words.map((w) => w.text)).toEqual(['one', 'um', 'two', 'three']);
    expect(eventlog.chapters![0]).toEqual({ start_ms: 1000, kind: 'text' });
  });

  it('with no cuts every time stays as it is', () => {
    const { sub, eventlog, tm } = trimmedInputs({ source_ms: 2000, cuts: [] }, source as any);

    expect(sub.words).toEqual(source.sub.words);
    expect(eventlog.facecam_track).toEqual(source.eventlog.facecam_track);
    expect(eventlog.video.duration_ms).toBe(2000);
    expect(tm.hasCuts).toBe(false);
  });
});

describe('parseCuts', () => {
  it('reads the source length and every cut with its jump_cut flag, reason and crossfade, and leaves the rest of cuts.json', () => {
    expect(
      parseCuts({ source_ms: 5000, output_ms: 4000, cuts: [{ src_start_ms: 1, src_end_ms: 2, reason: 'x', jump_cut: true, xfade_ms: 45, other: 1 }, { src_start_ms: 3, src_end_ms: 4 }], notes: [] })
    ).toEqual({
      source_ms: 5000,
      output_ms: 4000,
      cuts: [{ src_start_ms: 1, src_end_ms: 2, jump_cut: true, reason: 'x', xfade_ms: 45 }, { src_start_ms: 3, src_end_ms: 4 }],
    });
  });

  it('keeps the kept part of each inhale (source ms) for the sound, only as pairs of numbers, and nothing when the file has none', () => {
    const base = { source_ms: 5000, cuts: [] as unknown[] };

    expect(parseCuts({ ...base, inhales_kept_src: [[29340.0, 29540], [44680, 44760]] }).inhales_kept_src).toEqual([[29340, 29540], [44680, 44760]]);
    expect(parseCuts({ ...base, inhales_kept_src: [[1, 2], [3], 'x', [4, 'y'], [5, 6, 7], null] }).inhales_kept_src).toEqual([[1, 2]]);
    expect(parseCuts({ ...base, inhales_kept_src: 'x' })).not.toHaveProperty('inhales_kept_src');
    expect(parseCuts(base)).not.toHaveProperty('inhales_kept_src');
  });

  it('stores the inhales with the plan inputs and gives them back', () => {
    const f = fixture('trimmed-reference.json');
    const cuts = parseCuts({ ...f.cuts, inhales_kept_src: [[100, 200]] });
    const stored = storedPlanInputs(cuts, trimmedInputs(cuts, f.source), null);

    expect(stored.inhales_kept_src).toEqual([[100, 200]]);
    expect(planInputsOf(JSON.parse(JSON.stringify(stored)))?.inhales_kept_src).toEqual([[100, 200]]);
    expect(storedPlanInputs(parseCuts(f.cuts), trimmedInputs(parseCuts(f.cuts), f.source), null)).not.toHaveProperty('inhales_kept_src');
  });

  it.each([
    [null],
    ['x'],
    [{}],
    [{ source_ms: 5000 }],
    [{ source_ms: 'x', cuts: [] }],
    [{ source_ms: 0, cuts: [] }],
    [{ source_ms: 5000, cuts: [{ src_start_ms: 1 }] }],
    [{ source_ms: 5000, cuts: [null] }],
  ])('refuses %j', (raw) => {
    expect(() => parseCuts(raw)).toThrow(PlanInputsError);
  });
});
