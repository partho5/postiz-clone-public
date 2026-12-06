// TS2-05: the Clef K2 profile against the sim. Golden: the two proof runs' saved Clef answers give the same `clef_profile.json` the runs
// wrote (source seconds, then mapped to output time on the run's cuts), and the consumers (peaks, music line, mood peak lines, KNOWN MOOD
// section) read the same lines (`to-build/golden/print_clef_data.py profile <run>`). The rest are the sim's own selftest cases.
import { readFileSync } from 'fs';
import { join } from 'path';
import { CLEF_BANK } from '../data/clef.bank';
import { CLEF_CONTROLS } from '../data/clef.controls';
import { TimeMap } from '../plan/ai.edit.timemap';
import { clefWindows } from './ai.edit.clef.windows';
import { CandidatesLog } from '../trace/ai.edit.candidates';
import {
  ClefProfile,
  buildClefProfile,
  clefMoodPeakLines,
  clefMusicLine,
  clefOn,
  clefPeaks,
  clefProfileOf,
  clefUsable,
  knownMoodLines,
  knownMoodSection,
  mapToOutput,
} from './ai.edit.clef.profile';

const fixture = (run: string) => JSON.parse(readFileSync(join(__dirname, '__fixtures__', `profile-${run}.json`), 'utf8'));

describe.each(['reference', 'newest'])('clef profile: the %s proof run equals the sim (golden)', (run) => {
  const f = fixture(run);

  it('builds the profile of the saved window answers (source seconds)', () => {
    expect(buildClefProfile(f.windows, f.answers, f.dur)).toEqual(f.source_profile);
  });

  it('maps it to output time on the run\'s cuts exactly as clef_profile.py:map_to_output (the saved clef_profile.json)', () => {
    const source = buildClefProfile(f.windows, f.answers, f.dur);

    expect(mapToOutput(source, new TimeMap(f.source_ms, f.cuts))).toEqual(f.mapped_profile);
    // the source profile is not changed by the mapping
    expect(source).toEqual(f.source_profile);
  });

  it('the consumers read the same hints: peaks, music line, mood peak lines, KNOWN MOOD lines and sections', () => {
    const profile: ClefProfile = f.mapped_profile;

    for (const [id, want] of Object.entries(f.consumers.peaks)) {
      expect(clefPeaks(profile, id)).toEqual(want);
    }
    expect(clefMusicLine(profile)).toBe(f.consumers.music_line);
    expect(clefMoodPeakLines(profile)).toEqual(f.consumers.mood_peak_lines);
    expect(knownMoodLines(profile)).toEqual(f.consumers.known_mood_lines);
    expect(knownMoodSection('text', profile)).toBe(f.consumers.known_mood_section_text);
    expect(knownMoodSection('icon or animated clip', profile)).toBe(f.consumers.known_mood_section_icon);
  });
});

describe('clef profile: no cuts means out = source (the sim\'s `bool(tm)`)', () => {
  it('a time map without cuts, or none, gives the source times and the source length', () => {
    const f = fixture('newest');
    const source = buildClefProfile(f.windows, f.answers, f.dur);

    expect(mapToOutput(source, null)).toEqual(f.mapped_profile);
    expect(mapToOutput(source, new TimeMap(f.source_ms, []))).toEqual(f.mapped_profile);
  });
});

// The sim's selftest (clef_profile.py:selftest): 30 s of windows with one lively window.
describe('clef profile: analysis (clef_profile.py selftest)', () => {
  const ws = clefWindows(30);
  const base = () =>
    ws.map(() =>
      Object.fromEntries(
        CLEF_BANK.questions.map((q) => [q.id, q.type === 'noul' ? { noul: 0.01 } : { score: 1.0, probabilities: [0, 1, 0, 0] }])
      )
    );
  const profileOf = (answers: any[], controls = CLEF_CONTROLS) => buildClefProfile(ws, answers, 30, controls);

  it('a peak: the one lively window (z >= 1, value >= 0.5); funny 0.12 is under the mood floor', () => {
    const answers = base();
    answers[1].gesture = { noul: 0.9 };
    answers[1].funny = { noul: 0.12 };

    const p = profileOf(answers);

    expect(p.signals.gesture.peaks_src_s).toEqual([[5, 15]]);
    expect(p.signals.funny.peaks_src_s).toEqual([]);
  });

  it('the video mood: nothing present is mixed, calm everywhere is calm, another mood wins over calm; the energy label is the nearest to the median', () => {
    const answers = base();
    expect(profileOf(answers).video_mood.label).toBe('mixed');
    expect(profileOf(answers).voice_energy).toBe('normal');

    const calm = answers.map((a) => ({ ...a, calm: { noul: 0.9 } }));
    expect(profileOf(calm).video_mood.label).toBe('calm');

    const funny = calm.map((a) => ({ ...a, funny: { noul: 0.3 } }));
    expect(profileOf(funny).video_mood.label).toBe('funny');
    expect(profileOf(funny, { ...CLEF_CONTROLS, on: ['mood:calm'] }).video_mood.label).toBe('calm');
  });

  it('a wiggle on a flat video is under the energy floor', () => {
    const answers = base().map((a) => ({ ...a, energy: { score: 1.0, probabilities: [] } }));
    answers[2].energy = { score: 1.2, probabilities: [] };

    expect(profileOf(answers).signals.energy.peaks_src_s).toEqual([]);
  });

  it('a window Clef did not answer has no value and stays out of the medians and the per-second means', () => {
    const answers: any[] = base();
    answers[1] = null;

    const p = profileOf(answers);

    expect(p.signals.gesture.values[1]).toBeNull();
    expect(p.windows[1].answers.gesture).toBeNull();
    expect(p.signals.gesture.per_second_z.every((x) => x !== null)).toBe(true);
  });

  it('keeps the stored controls: the families on and off, and the bank version', () => {
    const p = profileOf(base());

    expect(p.families_on).toEqual(CLEF_CONTROLS.on);
    expect(p.families_off).toEqual(CLEF_CONTROLS.off);
    expect(p.families_off_why).toEqual(CLEF_CONTROLS.why);
    expect(p.bank_version).toBe(CLEF_BANK.version);
    expect(clefOn(p, 'mood')).toBe(true);
    expect(clefUsable(p, 'key_point')).toBe(false);
  });

  it('no profile: the consumers read nothing and the music line and the section are empty', () => {
    expect(clefProfileOf(null)).toBeNull();
    expect(clefProfileOf({ signals: {} })).toBeNull();
    expect(clefMusicLine(null)).toBeNull();
    expect(clefMoodPeakLines(null)).toEqual([]);
    expect(knownMoodLines(null)).toEqual([]);
    expect(knownMoodSection('text', null)).toBe('');
  });

  it('the music line says mixed when no single mood holds for 30 % of the video', () => {
    const p = profileOf(base());

    expect(clefMusicLine(p)).toBe('mixed (no single mood holds for 30 % of the video); voice energy: normal.');
  });
});

// The sim's K7 selftest: a made-up profile of 8 windows; the output times are the source ones plus one second.
describe('clef profile: known mood lines (clef_profile.py selftest, K7)', () => {
  const moods = CLEF_BANK.questions.filter((q) => q.family.startsWith('mood:')).map((q) => q.id);
  const make = (): ClefProfile => {
    const signals: any = {};
    for (const m of moods) {
      signals[m] = { family: `mood:${m}`, values: Array(8).fill(0), per_window_z: Array(8).fill(0) };
    }
    const put = (m: string, vals: number[]) => {
      signals[m].values = vals;
      signals[m].per_window_z = vals.map((x) => (x >= 0.15 ? 3 : 0));
    };
    put('excited', [0, 0, 0.5, 0.4, 0, 0, 0, 0]); // windows 10-20 and 15-25 -> 10-25
    put('playful', [0, 0, 0, 0, 0.25, 0, 0, 0]); // a clear peak but under 0.3: no line
    put('calm', [0.9, 0, 0, 0, 0, 0, 0, 0.45]); // a sudden calm 0.9 counts; 0.45 is under KNOWN_CALM_MIN
    put('tense', [0, 0, 0, 0, 0, 0, 0, 0.6]);
    signals.tense.per_window_z[7] = 0.5; // not above this video's usual level: no line
    return {
      windows: [0, 5, 10, 15, 20, 25, 30, 35].map((a) => ({ src_s: [a, a + 10], out_s: [a + 1, a + 11], answers: {} })),
      signals,
      families_on: Object.values(signals).map((s: any) => s.family),
    } as unknown as ClefProfile;
  };

  it('lists merged window spans in whole output seconds, no score; a sudden calm is listed, a playful 0.25, a tense without z and a calm 0.45 are not', () => {
    expect(knownMoodLines(make())).toEqual(['1–11 s: calmer than the rest of the video', '11–26 s: excited']);
  });

  it('a flat high calm (no peak) gives no line', () => {
    const p = make();
    p.signals.calm = { family: 'mood:calm', values: Array(8).fill(0.8), per_window_z: Array(8).fill(0.5) } as any;

    expect(knownMoodLines(p)).toEqual(['11–26 s: excited']);
  });

  it('0.31 counts, a calm peak that overlaps a listed mood gives no calm line (the mood stays), time order', () => {
    const p = make();
    p.signals.playful.values[4] = 0.31;
    p.signals.sarcastic.values[0] = 0.4;
    p.signals.sarcastic.per_window_z[0] = 2.0;

    expect(knownMoodLines(p)).toEqual(['1–11 s: sarcastic', '11–26 s: excited', '21–31 s: playful']);
  });

  it('a mood whose control did not pass is not listed (calm included)', () => {
    const p = make();
    p.signals.playful.values[4] = 0.31;
    p.families_on = p.families_on.filter((f) => f !== 'mood:calm');
    expect(knownMoodLines(p)).toEqual(['11–26 s: excited', '21–31 s: playful']);

    p.families_on = p.families_on.filter((f) => f !== 'mood:excited');
    expect(knownMoodLines(p)).toEqual(['21–31 s: playful']);
  });

  it('the section says KNOWN, lists only the clear ones, wants the reason in the TRANSCRIPT and never to be copied; the switch turns it off', () => {
    const p = make();
    p.signals.playful.values[4] = 0.31;
    p.families_on = p.families_on.filter((f) => f !== 'mood:calm' && f !== 'mood:excited');

    expect(knownMoodSection('text', p)).toBe(
      'KNOWN MOOD (heard in the voice, not spoken words; only the clear ones are listed, other moods may be present but are unknown):\n' +
        '21–31 s: playful\nEach text still needs its reason in the TRANSCRIPT; a mood alone is never a reason. ' +
        'Never copy a line of this section into script_reference.'
    );
    expect(knownMoodSection('text', p, false)).toBe('');
  });
});

// TSD-05: the candidates log of the profile: a `clef_peak` row per question with every window, a peak or why not, numbers only. It changes nothing.
describe('clef profile: the candidates log (diagnosis trace, TSD-05)', () => {
  it.each(['reference', 'newest'])('gives the same profile with and without a log on the %s proof run; one row per question, peaks as in the profile', (run) => {
    const f = fixture(run);
    const log = new CandidatesLog();

    expect(buildClefProfile(f.windows, f.answers, f.dur, undefined, log)).toEqual(buildClefProfile(f.windows, f.answers, f.dur));
    expect(buildClefProfile(f.windows, f.answers, f.dur, undefined, new CandidatesLog())).toEqual(f.source_profile);

    expect(log.rows.map((r) => r.subject.qid)).toEqual(CLEF_BANK.questions.map((q) => q.id));
    for (const row of log.rows) {
      expect(row.point).toBe('clef_peak');
      const signal = f.source_profile.signals[row.subject.qid as string];
      if (!signal) {
        expect(row.note).toBe('no_window_answered');
        continue;
      }
      expect(row.candidates).toHaveLength(f.windows.length);
      // a question with a peak span has picked windows, one without has none
      expect(row.picked === null).toBe(signal.peaks_src_s.length === 0);
      expect(row.subject.usable).toBe(clefUsable(f.source_profile, row.subject.qid as string));
    }
  });

  const ws = clefWindows(30);
  const base = () =>
    ws.map(() =>
      Object.fromEntries(
        CLEF_BANK.questions.map((q) => [q.id, q.type === 'noul' ? { noul: 0.01 } : { score: 1.0, probabilities: [0, 1, 0, 0] }])
      )
    );
  const rowsOf = (answers: any[]) => {
    const log = new CandidatesLog();
    buildClefProfile(ws, answers, 30, CLEF_CONTROLS, log);
    return (qid: string) => log.rows.find((r) => r.subject.qid === qid)!;
  };

  it('a peak window is ok and picked; a value under the floor and a z under PEAK_Z are under_threshold with the numbers', () => {
    const answers = base();
    answers[1].gesture = { noul: 0.9 };
    answers[1].funny = { noul: 0.12 };
    const row = rowsOf(answers);

    expect(row('gesture').picked).toBe('w1');
    expect(row('gesture').candidates[1]).toMatchObject({ id: 'w1', ok: true, detail: { value: 0.9, z_threshold: 1, value_threshold: 0.5 } });
    expect(row('gesture').candidates[0]).toMatchObject({ id: 'w0', ok: false, reason: 'under_threshold', detail: { value: 0.01, z: 0, failed: ['z', 'value'] } });
    // funny 0.12: a clear z but under the mood floor 0.15
    expect(row('funny').picked).toBeNull();
    expect(row('funny').candidates[1]).toMatchObject({ ok: false, reason: 'under_threshold', detail: { value: 0.12, value_threshold: 0.15, failed: ['value'] } });
  });

  it('a high flat signal is under the z threshold only', () => {
    const answers = base().map((a) => ({ ...a, gesture: { noul: 0.9 } }));
    expect(rowsOf(answers)('gesture').candidates[0]).toMatchObject({ reason: 'under_threshold', detail: { z: 0, failed: ['z'] } });
  });

  it('a window Clef did not answer is no_answer; a question no window answered says so', () => {
    const answers: any[] = base();
    answers[1] = null;
    expect(rowsOf(answers)('gesture').candidates[1]).toMatchObject({ id: 'w1', ok: false, reason: 'no_answer' });

    const none = rowsOf(ws.map(() => null))('gesture');
    expect(none).toMatchObject({ picked: null, candidates: [], note: 'no_window_answered' });
  });

  it('a mood peak says whether it meets the KNOWN MOOD minimum (0.3; calm 0.5); a family whose control did not pass is not usable', () => {
    const answers = base();
    answers[1].funny = { noul: 0.3 };
    answers[2].funny = { noul: 0.25 };
    answers[1].calm = { noul: 0.45 };
    const row = rowsOf(answers);

    expect(row('funny').candidates[1].detail).toMatchObject({ known_threshold: 0.3, known_met: true });
    expect(row('funny').candidates[2].detail).toMatchObject({ known_threshold: 0.3, known_met: false });
    expect(row('calm').candidates[1].detail).toMatchObject({ known_threshold: 0.5, known_met: false });
    expect(row('key_point').subject.usable).toBe(false);
    expect(row('gesture').candidates[0].detail).not.toHaveProperty('known_threshold');
  });
});
