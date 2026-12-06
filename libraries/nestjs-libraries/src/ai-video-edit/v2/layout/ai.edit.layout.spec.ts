// TS2-09: the layout facts against the sim (`layout.py`). Golden: the two proof runs' trimmed event logs (the reference log gets the chapters
// the sim read from its fixture, as a phone's request carries them) and a made-up plan of every face move and zoom, and vectors of the pure
// functions, all printed by the sim (`to-build/golden/print_layout.py run <name>` / `pure`).
import { readFileSync } from 'fs';
import { join } from 'path';
import { CONTRACT_MIRROR } from '../data/contract.mirror';
import { TimeMap } from '../plan/ai.edit.timemap';
import {
  Layout,
  LayoutInputError,
  artPx,
  boardHeightShare,
  cutPointsOf,
  faceMovePose,
  idleStretches,
  isZoom,
  phonePlace,
  picturesOverLimit,
  punchTimes,
  ratioFrames,
  resolveSlices,
  titleWords,
} from './ai.edit.layout';
import { CandidatesLog } from '../trace/ai.edit.candidates';

const read = (path: string) => JSON.parse(readFileSync(join(__dirname, path), 'utf8'));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const vectors = read('__fixtures__/layout-vectors.json');
const entries = new Map(CONTRACT_MIRROR.effects.map((e) => [e.id, e]));

describe('layout: the pure functions equal the sim (golden vectors)', () => {
  it('moves the face as the renderer does, for every face move and its params', () => {
    for (const c of vectors.poses) {
      expect(plain(faceMovePose(c.item, entries.get(c.item.effect), c.t, c.c))).toEqual(c.pose);
    }
  });

  it('knows which effects are zooms (the collection\'s zooms and a smooth alt crop count)', () => {
    for (const c of vectors.is_zoom) {
      expect(isZoom({ effect: c.effect, params: c.params })).toBe(c.res);
    }
  });

  it('cuts the output frames and the board panel from the master size', () => {
    for (const [size, frames] of Object.entries<any>(vectors.ratio_frames)) {
      const [w, h] = size.split('x').map(Number);
      expect(plain(ratioFrames(w, h))).toEqual(frames);
    }
    for (const c of vectors.board_height_share) {
      expect(boardHeightShare(c.vw, c.vh)).toBe(c.res);
    }
  });

  it('keeps the letters and marks of a title, lowercase, and drops the words of two letters or fewer', () => {
    for (const c of vectors.title_words) {
      expect(titleWords(c.text)).toEqual(c.res);
    }
  });

  it('measures the art of a picture and moves a band edge off a mark it would cut', () => {
    for (const c of vectors.art_px) {
      expect(artPx(c.bottom, c.out_h)).toBe(c.res);
    }
    for (const c of vectors.resolve_slices) {
      expect(plain(resolveSlices(c.bottom, c.face_cap, c.boxes, new Set<string>(c.fresh), c.out_h))).toEqual(c.res);
    }
  });
});

describe.each(['reference', 'newest'] as const)('layout: the %s proof run equals the sim (golden)', (run) => {
  const f = read(`__fixtures__/layout-${run}.json`);
  const words = read(`../plan/__fixtures__/trimmed-${run}.json`).expected.sub.words;

  describe.each(['empty', 'planned'] as const)('with the %s plan', (kind) => {
    const want = f[kind];
    const items = kind === 'planned' ? f.items : [];
    const lay = new Layout({ eventlog: f.eventlog, words, planItems: items });
    lay.cutPoints = [4000, 30000];

    it('reads the event log into the same facts', () => {
      expect(lay.dur).toBe(want.dur);
      expect(plain(lay.frames)).toEqual(want.frames);
      expect(lay.track).toEqual(want.track);
      expect(lay.slideTs).toEqual(want.slide_ts);
      expect(plain(lay.titles)).toEqual(want.titles);
      expect(plain(lay.titleTexts)).toEqual(want.title_texts);
      expect(plain(lay.boards)).toEqual(want.boards);
      expect(plain(lay.inks)).toEqual(want.inks);
      expect(plain(lay.freshInks)).toEqual(want.fresh_inks);
      expect(lay.drawings).toEqual(want.drawings);
      expect(lay.strokes).toEqual(want.strokes);
      expect(lay.pulses).toEqual(want.pulses);
      expect([lay.moves.length, lay.zooms.length, lay.words.length]).toEqual([want.n_moves, want.n_zooms, want.words]);
      expect(plain(lay.marks())).toEqual(want.marks);
    });

    it('gives the same keep-outs and face home at every sampled time and ratio', () => {
      for (const c of want.obstacles) {
        expect(plain(lay.obstacles(c.t, c.ratio))).toEqual(c.res);
      }
      for (const c of want.face_home) {
        expect(plain(lay.faceHome(c.t, c.ratio))).toEqual(c.res);
      }
    });

    it('gives the same top band answers for every window', () => {
      for (const c of want.windows) {
        expect(lay.faceTop(c.t0, c.t1)).toEqual(c.face_top);
        expect(lay.bandBlockers(c.t0, c.t1)).toEqual(c.band_blockers);
        expect(lay.bandBlockers(c.t0, c.t1, [])).toEqual(c.band_blockers_other);
        expect(plain(lay.bandBottom(c.t0, c.t1))).toEqual(c.band_bottom);
        expect(plain(lay.bandBottom(c.t0, c.t1, '4:5'))).toEqual(c.band_bottom_4_5);
        expect(plain(lay.marksBetween(c.t0, c.t1))).toEqual(c.marks_between);
        expect(lay.titleSpoken(c.t0, c.t1)).toEqual(c.title_spoken);
      }
    });

    it('gives the same no-picture windows', () => {
      expect(plain(lay.noPictureWindows())).toEqual(want.no_picture_windows);
      expect(plain(lay.noPictureWindows([]))).toEqual(want.no_picture_windows_items);
      expect(plain(lay.noPictureWindows(undefined, 250, 3000, 500))).toEqual(want.no_picture_windows_step);
    });

    it('gives the same still stretches', () => {
      expect(idleStretches(lay, [], [], 4.0)).toEqual(want.idle.plain);
      expect(idleStretches(lay, [], [], 8.0)).toEqual(want.idle.limit_8);
      expect(idleStretches(lay, [], [20000, 33000], 4.0)).toEqual(want.idle.punch);
      expect(idleStretches(lay, lay.planItems, [], 4.0)).toEqual(want.idle.items);
      expect(idleStretches(lay, lay.planItems, [], 4.0, 2.0)).toEqual(want.idle.items_move_count);
    });
  });
});

describe('layout: the cases of the inputs', () => {
  const log = (over: object = {}) => ({
    video: { duration_ms: 10000, width: 1080, height: 2400 },
    activity_map: [],
    facecam_track: [{ t_ms: 0, cx: 0.5, cy: 0.4, r: 0.3 }],
    ...over,
  });

  it('refuses an event log without a size or a duration (the caller falls back as the sim does)', () => {
    expect(() => new Layout({ eventlog: log({ video: { duration_ms: 10000 } }) as any, words: [] })).toThrow(LayoutInputError);
    expect(() => new Layout({ eventlog: log({ video: { width: 1, height: 2 } }) as any, words: [] })).toThrow(LayoutInputError);
  });

  it('notes a log without a face track or chapters, and has no face keep-out then', () => {
    const lay = new Layout({ eventlog: log({ facecam_track: [] }) as any, words: [] });

    expect(lay.notes).toEqual(['no facecam track in the log: the face is not a keep-out', 'title region unknown']);
    expect(lay.obstacles(1000, '9:16')).toEqual([]);
    expect(lay.faceTop(0, 1000)).toBeNull();
  });

  it('reads a chapter named by `start_ms` (the phone\'s request) like one named by `t_ms` (the sim\'s log)', () => {
    const region = { x: 0.1, y: 0.1, w: 0.5, h: 0.1 };
    const a = new Layout({ eventlog: log({ chapters: [{ t_ms: 3000, kind: 'text', title: 'Hello there', region }] }) as any, words: [] });
    const b = new Layout({ eventlog: log({ chapters: [{ start_ms: 3000, kind: 'text', title: 'Hello there', region }] }) as any, words: [] });

    expect(b.titles).toEqual(a.titles);
    expect(b.slideTs).toEqual([3000]);
    expect(b.titles[0][2]).toBe("title c1 'Hello there'");
  });

  it('keeps the punch times of the jump cuts only, and every cut point, in output time', () => {
    const cuts = [
      { src_start_ms: 1000, src_end_ms: 1500, jump_cut: true },
      { src_start_ms: 4000, src_end_ms: 4400, jump_cut: false },
      { src_start_ms: 8000, src_end_ms: 8200 },
    ];
    const tm = new TimeMap(10000, cuts);

    expect(punchTimes(cuts, tm)).toEqual([1000]);
    expect(cutPointsOf(cuts, tm)).toEqual([1000, 3500, 7100]);
  });
});

// TSD-04: the candidates log of the layout. A text box pushed off the face (`layout_text_place`), a face move's pose that does not follow its params as
// written (`layout_face_move`) and a window with too many pictures (`layout_pictures_over_limit`) are written down; every answer stays as without a log.
describe('layout: the candidates log changes nothing (TSD-04)', () => {
  it('faceMovePose: the same pose for every vector with a log', () => {
    const log = new CandidatesLog();
    for (const c of vectors.poses) {
      expect(plain(faceMovePose(c.item, entries.get(c.item.effect), c.t, c.c, log))).toEqual(c.pose);
    }
    expect(log.rows.every((r) => r.point === 'layout_face_move')).toBe(true);
  });

  it('faceMovePose: a scale held inside the frame and a direction the contract does not allow, nothing when the params are followed', () => {
    const at = (effect: string, params: object) => ({ id: '', layer: 'facecam', effect, target: 'facecam', start_ms: 1000, end_ms: 3000, params });
    const c: [number, number, number, number] = [0.5, 0.5, 0.4, 0.2];
    const log = new CandidatesLog();

    expect(faceMovePose(at('f_hero', { scale_to: 1.6 }), entries.get('f_hero'), 2000, c, log)).toEqual(faceMovePose(at('f_hero', { scale_to: 1.6 }), entries.get('f_hero'), 2000, c));
    expect(log.rows[0]).toMatchObject({ point: 'layout_face_move', subject: { effect: 'f_hero', t_ms: 2000 } });
    expect(log.rows[0].candidates[0]).toMatchObject({ id: 'scale_to', reason: 'held_inside_frame', detail: { asked: 1.6, used: 1.25 } });

    faceMovePose(at('f_step_aside', { direction: 'up' }), entries.get('f_step_aside'), 2000, c, log);
    expect(log.rows[1].candidates[0]).toMatchObject({ id: 'direction', ok: false, reason: 'not_allowed', detail: { asked: 'up', used: 'down' } });

    faceMovePose(at('f_step_aside', { direction: 'left' }), entries.get('f_step_aside'), 2000, [0.5, 0.5, 0.1, 0.05], log);
    faceMovePose(at('f_hero', { scale_to: 1.2 }), entries.get('f_hero'), 2000, [0.5, 0.5, 0.1, 0.05], log);
    expect(log.rows).toHaveLength(2);
  });

  it('phonePlace: a box on the face is pushed off it (written down), a clear one is not, one that fits nowhere says so', () => {
    const safe = { x0: 0.05, x1: 0.95, y0: 0.1, y1: 0.9 };
    const log = new CandidatesLog();

    expect(phonePlace([540, 300], [400, 70], safe, 1080, 1920, [540, 960, 150], log)).toEqual(phonePlace([540, 300], [400, 70], safe, 1080, 1920, [540, 960, 150]));
    expect(log.rows).toHaveLength(0);

    const moved = phonePlace([540, 960], [400, 70], safe, 1080, 1920, [540, 960, 150], log, { zone: 'middle' });
    expect(moved).toEqual(phonePlace([540, 960], [400, 70], safe, 1080, 1920, [540, 960, 150]));
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0]).toMatchObject({ point: 'layout_text_place', subject: { zone: 'middle' } });
    expect(log.rows[0].picked).toMatch(/^(up|down|left|right) /);
    expect(log.rows[0].candidates[0]).toMatchObject({ id: 'at_zone', ok: false, reason: 'on_face' });
    expect(log.rows[0].candidates[1].detail).toMatchObject({ x: moved![0], y: moved![1] });

    expect(phonePlace([540, 960], [400, 70], safe, 1080, 1920, [540, 960, 5000], log)).toBeNull();
    expect(log.rows[1]).toMatchObject({ picked: null, note: 'fits nowhere off the face: the phone skips it' });
    expect(log.rows[1].candidates[1]).toMatchObject({ ok: false, reason: 'no_clear_place' });
  });

  it('picturesOverLimit: a row with the starts of the window over the limit, none when no window is', () => {
    const log = new CandidatesLog();

    expect(picturesOverLimit([1000, 2000, 3000], log)).toBeNull();
    expect(picturesOverLimit([1000, 2000, 3000, 4000, 90000], log, { on: 'test' })).toBe(1000);
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0]).toMatchObject({ point: 'layout_pictures_over_limit', subject: { on: 'test', window_from_ms: 1000 } });
    expect(log.rows[0].candidates.map((c) => c.id)).toEqual(['1000 ms', '2000 ms', '3000 ms', '4000 ms']);
  });
});

describe.each(['reference', 'newest'] as const)('layout: the %s proof run with a candidates log (TSD-04)', (run) => {
  const f = read(`__fixtures__/layout-${run}.json`);
  const words = read(`../plan/__fixtures__/trimmed-${run}.json`).expected.sub.words;

  it('gives the same keep-outs with a log, and writes a face move at most once per ratio', () => {
    const lay = new Layout({ eventlog: f.eventlog, words, planItems: f.items });
    lay.cutPoints = [4000, 30000];
    const log = new CandidatesLog();
    lay.candidates = log;
    for (const c of f.planned.obstacles) {
      expect(plain(lay.obstacles(c.t, c.ratio))).toEqual(c.res);
    }
    const once = log.rows.length;
    for (const c of f.planned.obstacles) {
      lay.obstacles(c.t, c.ratio);
    }

    expect(log.rows).toHaveLength(once);
    const keys = log.rows.map((r) => JSON.stringify([r.subject.effect, r.subject.start_ms, r.subject.end_ms]));
    expect(keys.length).toBeLessThanOrEqual(f.items.length * Object.keys(lay.frames).length);
  });

  it('gives the same text boxes with a log', () => {
    const lay = new Layout({ eventlog: f.eventlog, words, planItems: f.items });
    const log = new CandidatesLog();
    for (const zone of Object.keys(lay.zones)) {
      for (const t of [0, 5000, 15000, 30000]) {
        expect(lay.textBox(zone, t, '9:16', undefined, log)).toEqual(lay.textBox(zone, t));
      }
    }
    expect(log.rows.every((r) => r.point === 'layout_text_place')).toBe(true);
  });
});
