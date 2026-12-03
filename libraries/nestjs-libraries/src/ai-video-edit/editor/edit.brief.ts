// AI video editing (ai.video-editing), editor-first planner, part A: the brief. Everything a human editor would see
// while watching the recording, as one compact document: the screen (face circle, zones, caption band, background), the
// timeline (sentences, drawings, topic changes, board events), the free text zones of each sentence, optional sensor
// readings and the menu of effects the editor may use. All times are SOURCE seconds with one decimal, because the
// resolver maps through the cuts. Pure functions: no Nest, no IO, no logging.
import {
  EDIT_LEVELS,
  EditLevel,
  EditRequest,
  EditRequestOutput,
  EditWord,
  OUTPUTS,
  PlanFacecamKey,
  RegistryEntry,
  ZONES,
  ZoneId,
} from '../contract/edit.contract';
import { EFFECTS } from '../contract/edit.registry';
import { textLookById } from '../contract/edit.styles';
import { ZONE_ORDER, facecamBox, facecamKeysIn, overlayBox, overlayFits } from '../core/edit.geometry';
import { drawingMoments, sentenceMoments, contentKeepouts } from '../core/edit.moments';
import { budgetFor } from '../core/edit.rules';
import { buildMap } from '../core/edit.timeline';

// ---- Tunables of the brief (the plan's section 2) ----

// A sentence is also split at any pause of this length or more (the transcript's own sentence marks come first).
export const SPLIT_GAP_MS = 700;
// A pause after a sentence is printed from this length.
export const PAUSE_SHOWN_MS = 300;
// The face covers an ink box when the box meets the face circle grown by this share of its radius; it is near when the
// gap between the box and the circle is under `NEAR_GAP` of the frame width.
export const COVER_GROW = 0.04;
export const NEAR_GAP = 0.06;
// The note of a topic change is cut at this many characters.
export const NOTE_MAX = 200;
// The words after a negator that belong to its negated phrase.
export const NEGATION_TAIL = 3;

export type FaceOverlap = 'covers' | 'near' | 'clear';
export type BackgroundMode = 'dark' | 'light';

// What the optional sensors (Clef-omni, or the local prototype's ffmpeg luma) read from the recording. `background` is per
// slide: index 0 is the slide shown before the first topic change, index k the slide from topic change `ck`.
export interface Sensors {
  background?: BackgroundMode[];
  luma?: number[];
  // Sentence id to a 0..1 reading ("does the speaker stress this?", "is the speaker looking into the camera with emphasis?").
  stress?: Record<string, number>;
  eye_contact?: Record<string, number>;
}

// One phrase the speaker negates: the negator and the words after it (source word indexes, `EditWord.i`).
export interface BriefNegation {
  phrase: string;
  word_from: number;
  word_to: number;
  // The lower-case words of the phrase, for the resolver's and the score's negation checks.
  tokens: string[];
}

export interface BriefSentence {
  id: string;
  start_ms: number;
  end_ms: number;
  word_from: number;
  word_to: number;
  text: string;
  pause_after_ms: number | null;
  negations: BriefNegation[];
  free: ZoneId[];
}

export interface BriefDrawing {
  id: string;
  start_ms: number;
  end_ms: number;
  region: { x: number; y: number; w: number; h: number };
  surface: 'slide' | 'board';
  face: FaceOverlap;
  // The distance from the ink box to the face circle's edge as a share of the frame width (negative: they overlap).
  gap: number;
  background: BackgroundMode;
}

export interface BriefChapter {
  id: string;
  at_ms: number;
  title?: string;
  note?: string;
  background: BackgroundMode;
}

export interface BriefBoard {
  id: string;
  at_ms: number;
  shown: boolean;
}

// What an editor sees of one effect of the menu.
export interface MenuHints {
  use_when: string;
  avoid_when: string;
  // Machine readable preconditions (for the resolver and the score): `face_covers`, `face_near`, `background_light_or_long`.
  preconditions?: string[];
}

export type AnchorKind = 's' | 'd' | 'cb';

export interface MenuEntry {
  id: string;
  family: 'face move' | 'screen effect' | 'transition' | 'text';
  anchor: AnchorKind;
  min_ms: number;
  max_ms: number;
  max_per_min: number;
  use_when: string;
  avoid_when: string;
  preconditions: string[];
  lively_only: boolean;
}

export interface Brief {
  video: {
    duration_ms: number;
    language: string;
    level: EditLevel;
    budget: number;
    width: number;
    height: number;
  };
  screen: {
    face: { t_ms: number; cx: number; cy: number; r: number }[];
    outputs: EditRequestOutput[];
    zones: { id: ZoneId; x: number; y: number; face: 'overlaps the face' | 'clear of the face' }[];
    // From these times (source ms) the slide behind has this background; the first entry starts at 0.
    backgrounds: { from_ms: number; mode: BackgroundMode; luma?: number }[];
    background_known: boolean;
  };
  sentences: BriefSentence[];
  drawings: BriefDrawing[];
  chapters: BriefChapter[];
  boards: BriefBoard[];
  sensors: Sensors | null;
  menu: MenuEntry[];
}

// ---- The menu: which effects an editor may choose, and when ----

// The effects of the registry the editor may pick, with the hints the menu shows (the plan's `use_when`, `avoid_when`,
// `preconditions`; a registry entry that carries its own fields overrides these). The order is the menu's order. Captions,
// cut effects, time effects and layouts are not in the menu: captions stay automatic.
const HINTS: Record<
  string,
  MenuHints & { family: MenuEntry['family']; anchor: AnchorKind }
> = {
  f_step_aside: {
    family: 'face move',
    anchor: 'd',
    use_when: 'the face covers the ink: it slides away so the drawing is fully visible',
    avoid_when: 'the face is near or clear of the ink; a stroke under 0.6 s',
    preconditions: ['face_covers'],
  },
  f_dodge: {
    family: 'face move',
    anchor: 'd',
    use_when: 'the face is near the ink: it moves a little away from it',
    avoid_when: 'the face is clear of the ink; a stroke under 0.6 s',
    preconditions: ['face_near'],
  },
  v_spotlight: {
    family: 'screen effect',
    anchor: 'd',
    use_when: 'the background is light, or the drawing lasts 2 s or more and carries the explanation',
    avoid_when: 'a dark background with a short stroke: the dim cannot be seen',
    preconditions: ['background_light_or_long'],
  },
  f_hero: {
    family: 'face move',
    anchor: 's',
    use_when: 'the main claim, best when the speaker looks into the camera: the face grows big for eye contact',
    avoid_when: 'a negated, hedged or filler sentence; more than 2 per video',
  },
  v_push_in: {
    family: 'screen effect',
    anchor: 's',
    use_when: 'the main claim, a slow gentle push in',
    avoid_when: 'a negated, hedged or filler sentence; more than 2 strong emphases per video',
  },
  v_punch_in: {
    family: 'screen effect',
    anchor: 's',
    use_when: 'a lively video: a quick zoom that hits a key claim',
    avoid_when: 'a calm video; a negated sentence',
  },
  f_roll: {
    family: 'face move',
    anchor: 'cb',
    use_when: 'the biggest topic turn of the video, the signature move',
    avoid_when: 'the first 5 s; more than once; a small topic change',
  },
  tr_push: {
    family: 'transition',
    anchor: 'cb',
    use_when: 'a real turn of the argument: the next part pushes the old one off the screen',
    avoid_when: 'a small change of the same point',
  },
  tr_dip_color: {
    family: 'transition',
    anchor: 'cb',
    use_when: 'a quiet change of topic: a short fade through black',
    avoid_when: 'two turns within 4 s',
  },
  tr_whip: {
    family: 'transition',
    anchor: 'cb',
    use_when: 'a lively video: a fast whip into the next part',
    avoid_when: 'a calm video; hype within 8 s of another',
  },
  tr_flash_cut: {
    family: 'transition',
    anchor: 'cb',
    use_when: 'a lively video: a white flash on the change',
    avoid_when: 'a calm video; another flash within 8 s',
  },
  l_flash: {
    family: 'screen effect',
    anchor: 's',
    use_when: 'a lively video: a flash that hits a punchline',
    avoid_when: 'a calm video; another flash within 8 s',
  },
  l_rgb_glitch: {
    family: 'screen effect',
    anchor: 's',
    use_when: 'a lively video: a glitch that hits a surprising turn',
    avoid_when: 'a calm video; anything serious or personal',
  },
  v_shake: {
    family: 'screen effect',
    anchor: 's',
    use_when: 'a lively video: a short shake that hits an impact word',
    avoid_when: 'a calm video; more than one hype effect per 8 s',
  },
  x_pop: {
    family: 'text',
    anchor: 's',
    use_when: 'the default for 1-4 words that state a point, a result or a contrast',
    avoid_when: 'the words only repeat what is spoken; over ink or a slide title',
  },
  x_label_tag: {
    family: 'text',
    anchor: 's',
    use_when: 'a quiet label or a name for the thing being said',
    avoid_when: 'an emotional peak',
  },
  x_marker_sweep: {
    family: 'text',
    anchor: 's',
    use_when: 'one word or phrase that is the key of the sentence, like a highlighter stroke',
    avoid_when: 'more than 1 per 15 s',
  },
  x_stamp: {
    family: 'text',
    anchor: 's',
    use_when: 'a lively video: a hard verdict word',
    avoid_when: 'a calm video',
  },
  x_sticker: {
    family: 'text',
    anchor: 's',
    use_when: 'a lively video: a playful aside',
    avoid_when: 'a calm video; anything serious',
  },
  x_3d: {
    family: 'text',
    anchor: 's',
    use_when: 'a lively video: a loud title word',
    avoid_when: 'a calm video',
  },
  x_glow: {
    family: 'text',
    anchor: 's',
    use_when: 'a lively video: a bright accent word',
    avoid_when: 'a calm video',
  },
};

// The ids with a hint, in menu order.
export const EDITOR_MENU_IDS = Object.keys(HINTS);

// The anchor kind of an effect id of the menu, or undefined.
export const menuAnchor = (id: string): AnchorKind | undefined => HINTS[id]?.anchor;

// The menu: the ids with a hint that the registry has, the level allows and the phone declared (`capabilities.effects`). A
// registry entry may carry its own `use_when`, `avoid_when` and `preconditions`; they win over the built in hints.
export const buildMenu = (
  level: EditLevel,
  capabilities: { effects: string[] } | undefined,
  registry: RegistryEntry[] = EFFECTS
): MenuEntry[] => {
  const levelIdx = EDIT_LEVELS.indexOf(level);
  const menu: MenuEntry[] = [];
  for (const id of EDITOR_MENU_IDS) {
    const entry = registry.find((e) => e.id === id);
    if (!entry || EDIT_LEVELS.indexOf(entry.min_level) > levelIdx) continue;
    if (capabilities && !capabilities.effects.includes(id)) continue;
    const own = entry as RegistryEntry & Partial<MenuHints>;
    const hint = HINTS[id];
    menu.push({
      id,
      family: hint.family,
      anchor: hint.anchor,
      min_ms: entry.min_duration_ms,
      max_ms: entry.max_duration_ms,
      max_per_min: entry.max_per_video,
      use_when: own.use_when ?? hint.use_when,
      avoid_when: own.avoid_when ?? hint.avoid_when,
      preconditions: own.preconditions ?? hint.preconditions ?? [],
      lively_only: !!entry.styles && !entry.styles.includes('calm'),
    });
  }
  return menu;
};

// ---- Words ----

// A word as compared: lower case, without the punctuation around it (inner apostrophes stay, curly ones become straight).
export const normWord = (w: string) =>
  w
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

const NEGATORS = new Set(['not', 'no', 'never', 'without', 'nobody', 'nothing', 'none', 'neither', 'nor']);
const isNegator = (w: string) => NEGATORS.has(w) || /n't$/.test(w);

// The phrases a sentence negates: each negator plus the next `NEGATION_TAIL` words of the sentence.
export const negationsIn = (words: EditWord[]): BriefNegation[] => {
  const norm = words.map((w) => normWord(w.w));
  const found: BriefNegation[] = [];
  norm.forEach((n, k) => {
    if (!isNegator(n)) return;
    const last = Math.min(words.length - 1, k + NEGATION_TAIL);
    const slice = words.slice(k, last + 1);
    found.push({
      phrase: slice.map((w) => w.w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).join(' '),
      word_from: words[k].i,
      word_to: words[last].i,
      tokens: norm.slice(k, last + 1).filter(Boolean),
    });
  });
  return found;
};

// ---- Sentences ----

// The sentences of the transcript as the editor sees them: `sentenceMoments`, then split at any gap of `SPLIT_GAP_MS` or
// more. Times are those of `words` (the source timeline). Ids are s1...
export const briefSentences = (words: EditWord[]): Omit<BriefSentence, 'free'>[] => {
  const byIndex = new Map(words.map((w, k) => [w.i, k]));
  const ranges: [number, number][] = [];
  for (const m of sentenceMoments(words)) {
    let from = byIndex.get(m.word_from as number) as number;
    const to = byIndex.get(m.word_to as number) as number;
    let latest = words[from].end_ms;
    for (let k = from; k <= to; k++) {
      latest = Math.max(latest, words[k].end_ms);
      const next = words[k + 1];
      if (k < to && next && next.start_ms - latest >= SPLIT_GAP_MS) {
        ranges.push([from, k]);
        from = k + 1;
        latest = next.end_ms;
      }
    }
    ranges.push([from, to]);
  }
  return ranges.map(([from, to], n) => {
    const slice = words.slice(from, to + 1);
    const end = Math.max(...slice.map((w) => w.end_ms));
    const next = ranges[n + 1] ? words[ranges[n + 1][0]] : undefined;
    return {
      id: `s${n + 1}`,
      start_ms: slice[0].start_ms,
      end_ms: end,
      word_from: slice[0].i,
      word_to: slice[slice.length - 1].i,
      text: slice.map((w) => w.w).join(' '),
      pause_after_ms: next ? Math.max(0, next.start_ms - end) : null,
      negations: negationsIn(slice),
    };
  });
};

// ---- Topic changes and board events ----

// The topic changes of the request on the source timeline: its chapters (not at the very start or end) or, with none, the
// `slide_change` markers. Sorted, one per instant.
export const chapterTimes = (request: Pick<EditRequest, 'chapters' | 'activity_map' | 'video'>): number[] => {
  const fromChapters = Array.isArray(request.chapters)
    ? request.chapters.filter((c) => c && Number.isFinite(c.start_ms)).map((c) => c.start_ms)
    : [];
  const times = fromChapters.length
    ? fromChapters
    : request.activity_map.filter((a) => a.type === 'slide_change').map((a) => a.start_ms);
  return Array.from(new Set(times))
    .filter((t) => t > 0 && t < request.video.duration_ms)
    .sort((a, b) => a - b);
};

// ---- Geometry of the ink against the face ----

// How the face circle (cx, cy of the frame, r of its width) meets an ink box (master fractions): the signed gap between the
// box and the circle's edge as a share of the frame width, and the verdict.
export const faceOverlap = (
  key: { cx: number; cy: number; r: number },
  box: { x: number; y: number; w: number; h: number },
  video: { width: number; height: number }
): { face: FaceOverlap; gap: number } => {
  const cx = key.cx * video.width;
  const cy = key.cy * video.height;
  const x0 = box.x * video.width;
  const x1 = (box.x + box.w) * video.width;
  const y0 = box.y * video.height;
  const y1 = (box.y + box.h) * video.height;
  const dx = Math.max(x0 - cx, 0, cx - x1);
  const dy = Math.max(y0 - cy, 0, cy - y1);
  const dist = Math.hypot(dx, dy);
  const radius = key.r * video.width;
  const gap = (dist - radius) / video.width;
  if (dist <= radius * (1 + COVER_GROW)) return { face: 'covers', gap };
  return { face: gap < NEAR_GAP ? 'near' : 'clear', gap };
};

const FACE_RANK: Record<FaceOverlap, number> = { clear: 0, near: 1, covers: 2 };

// ---- The brief ----

const round = (v: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

// A representative text for the free zone check: two short words in the plain boxed look.
const SAMPLE_TEXT = { type: 'text' as const, text: 'Two words', look: textLookById('solid_round') };

// Builds the brief of a recording. `words` are the SOURCE words, `request` the request as the phone sends it, `registry`
// the effect registry the menu is made from.
export const buildBrief = (
  request: EditRequest,
  words: EditWord[],
  level: EditLevel,
  registry: RegistryEntry[] = EFFECTS,
  sensors?: Sensors
): Brief => {
  const { video } = request;
  const duration = video.duration_ms;
  const face: PlanFacecamKey[] = request.facecam_track.map((k) => ({ t_ms: k.t_ms, cx: k.cx, cy: k.cy, radius: k.r }));

  // topic changes, board events and the backgrounds of the slides
  const times = chapterTimes(request);
  const titleAt = (t: number) =>
    Array.isArray(request.chapters) ? request.chapters.find((c) => c && c.start_ms === t) : undefined;
  const modeOf = (k: number): BackgroundMode => sensors?.background?.[k] ?? 'dark';
  const slideAt = (t: number) => times.filter((c) => c <= t).length;
  const chapters: BriefChapter[] = times.map((t, k) => {
    const c = titleAt(t);
    const note = c?.note ? c.note.trim().slice(0, NOTE_MAX) : undefined;
    return {
      id: `c${k + 1}`,
      at_ms: t,
      ...(c?.title ? { title: c.title.trim() } : {}),
      ...(note ? { note } : {}),
      background: modeOf(k + 1),
    };
  });
  const boardEvents = request.activity_map
    .filter((a) => a.type === 'board_show' || a.type === 'board_hide')
    .sort((a, b) => a.start_ms - b.start_ms);
  const boards: BriefBoard[] = boardEvents.map((a, k) => ({ id: `b${k + 1}`, at_ms: a.start_ms, shown: a.type === 'board_show' }));
  const boardShownAt = (t: number) => {
    const last = boardEvents.filter((e) => e.start_ms <= t).pop();
    return !!last && last.type === 'board_show';
  };

  // drawings: the ink and how the face circle sits against it
  const drawings: BriefDrawing[] = drawingMoments(request.activity_map).map((m) => {
    const region = m.region as { x: number; y: number; w: number; h: number };
    const keys = facecamKeysIn(face, m.start_ms, m.end_ms);
    const worst = keys
      .map((k) => faceOverlap({ cx: k.cx, cy: k.cy, r: k.radius }, region, video))
      .reduce<{ face: FaceOverlap; gap: number } | null>(
        (best, v) => (!best || FACE_RANK[v.face] > FACE_RANK[best.face] || (v.face === best.face && v.gap < best.gap) ? v : best),
        null
      );
    return {
      id: m.id,
      start_ms: m.start_ms,
      end_ms: m.end_ms,
      region: {
        x: round(region.x, 4),
        y: round(region.y, 4),
        w: round(region.w, 4),
        h: round(region.h, 4),
      },
      surface: boardShownAt(m.start_ms) ? 'board' : 'slide',
      face: worst ? worst.face : 'clear',
      gap: worst ? round(worst.gap, 3) : 1,
      background: modeOf(slideAt(m.start_ms)),
    };
  });

  // free text zones of each sentence on the source timeline: not over ink or a slide title, not over the face, not in the caption band
  const identity = buildMap(duration, [], []);
  const keepouts = contentKeepouts(request.activity_map, request.chapters, identity);
  const geometry = { video, outputs: request.outputs, facecam: face, keepouts };
  const sentences: BriefSentence[] = briefSentences(words).map((s) => ({
    ...s,
    free: ZONE_ORDER.filter((zone) => overlayFits(SAMPLE_TEXT, zone, s.start_ms, s.end_ms, geometry)),
  }));

  // the zones as the first output shows them
  const first = request.outputs[0];
  const zones = (Object.keys(ZONES) as ZoneId[]).map((id) => {
    const key = face[0];
    const box = first ? overlayBox(SAMPLE_TEXT, id, first) : null;
    const faceBox = first && key ? facecamBox(key, video, first) : null;
    const overlaps =
      !!box && !!faceBox && box.x0 < faceBox.x1 && faceBox.x0 < box.x1 && box.y0 < faceBox.y1 && faceBox.y0 < box.y1;
    return {
      id,
      x: round(ZONES[id][0], 2),
      y: round(ZONES[id][1], 2),
      face: (overlaps ? 'overlaps the face' : 'clear of the face') as 'overlaps the face' | 'clear of the face',
    };
  });

  const known = !!sensors?.background?.length;
  const slides = [0, ...times];
  return {
    video: {
      duration_ms: duration,
      language: request.language || 'unknown',
      level,
      budget: budgetFor(level, duration).features,
      width: video.width,
      height: video.height,
    },
    screen: {
      face: request.facecam_track.map((k) => ({ ...k, r: k.r })),
      outputs: request.outputs,
      zones,
      backgrounds: slides.map((from, k) => ({
        from_ms: from,
        mode: modeOf(k),
        ...(sensors?.luma?.[k] !== undefined ? { luma: sensors.luma[k] } : {}),
      })),
      background_known: known,
    },
    sentences,
    drawings,
    chapters,
    boards,
    sensors: sensors ?? null,
    menu: buildMenu(level, request.capabilities, registry),
  };
};

// ---- The brief as text ----

// Seconds with one decimal.
export const sec = (ms: number) => (ms / 1000).toFixed(1);

const pad2 = (v: number) => v.toFixed(2);

const KIND_ORDER = { s: 0, d: 1, c: 2, b: 3 } as const;

// The brief as the user message of the editor: SCREEN, TIMELINE (sorted by time), FREE ZONES, SENSORS and MENU.
export const briefText = (brief: Brief): string => {
  const out: string[] = [];
  const { video, screen } = brief;
  const minutes = video.duration_ms / 60000;

  out.push('VIDEO');
  out.push(`duration ${sec(video.duration_ms)} s · language ${video.language} · level ${video.level}`);
  out.push(
    `budget: up to ${brief.video.budget} effects per minute of video (text, face and screen effects together; transitions are free); fewer is better than weak. This video is ${minutes.toFixed(1)} min.`
  );
  out.push('All times are seconds on the recording.');
  out.push('');

  out.push('SCREEN');
  out.push(`frame ${video.width}x${video.height}; every position below is a share of the frame (0 to 1).`);
  for (const k of screen.face) {
    out.push(
      `face circle${screen.face.length > 1 ? ` from ${sec(k.t_ms)} s` : ''}: centre (${pad2(k.cx)}, ${pad2(k.cy)}), radius ${pad2(k.r)} of the width`
    );
  }
  if (!screen.face.length) out.push('face circle: not recorded');
  for (const o of screen.outputs) {
    const band = o.caption_band ? `captions at y ${pad2(o.caption_band.y0)}-${pad2(o.caption_band.y1)} of the output height; keep text off it` : 'no captions';
    out.push(
      `output ${o.ratio}: top crop ${pad2(o.crop.w)}x${pad2(o.crop.h)} of the frame; ${band}`
    );
  }
  out.push(
    'zones for text: ' +
      screen.zones.map((z) => `${z.id} (${z.face})`).join(', ')
  );
  out.push(
    'background per slide: ' +
      screen.backgrounds
        .map((b, k) => `${k === 0 ? 'start' : `c${k}`} ${sec(b.from_ms)} s ${b.mode}`)
        .join(', ') +
      (screen.background_known ? '' : ' (not measured: assume dark)')
  );
  out.push('');

  type Row = { kind: keyof typeof KIND_ORDER; at: number; line: string };
  const rows: Row[] = [];
  for (const s of brief.sentences) {
    const neg = s.negations.length ? ` [negation: ${s.negations.map((n) => `"${n.phrase}"`).join('; ')}]` : '';
    const pause = s.pause_after_ms !== null && s.pause_after_ms >= PAUSE_SHOWN_MS ? ` (pause after ${sec(s.pause_after_ms)} s)` : '';
    rows.push({ kind: 's', at: s.start_ms, line: `${s.id} ${sec(s.start_ms)}–${sec(s.end_ms)} "${s.text}"${neg}${pause}` });
  }
  for (const d of brief.drawings) {
    const r = d.region;
    rows.push({
      kind: 'd',
      at: d.start_ms,
      line: `${d.id} ${sec(d.start_ms)}–${sec(d.end_ms)} ink box (x ${pad2(r.x)}–${pad2(r.x + r.w)}, y ${pad2(r.y)}–${pad2(r.y + r.h)}) on ${d.surface} · face: ${d.face} (gap ${d.gap.toFixed(2)})`,
    });
  }
  for (const c of brief.chapters) {
    const title = c.title ? ` → "${c.title}"` : '';
    const note = c.note ? ` (note: ${c.note})` : '';
    rows.push({ kind: 'c', at: c.at_ms, line: `${c.id} ${sec(c.at_ms)} topic change${title}${note}` });
  }
  for (const b of brief.boards) {
    rows.push({ kind: 'b', at: b.at_ms, line: `${b.id} ${sec(b.at_ms)} board ${b.shown ? 'shown' : 'hidden'}` });
  }
  rows.sort((a, b) => a.at - b.at || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
  out.push('TIMELINE (sorted by time)');
  out.push('Legend: sN = sentence start–end; dN = drawing (ink) start–end; cN = topic change; bN = board shown/hidden.');
  out.push('Ink stays on screen after the stroke. face: gap = distance from the ink box to the face circle edge as a share of the frame width (negative = overlap).');
  for (const r of rows) out.push(r.line);
  out.push('');

  out.push('FREE ZONES (text zones not covered by ink, a slide title, the face or the caption band during the sentence)');
  for (const s of brief.sentences) out.push(`${s.id} free: ${s.free.length ? s.free.join(', ') : 'none'}`);
  out.push('');

  out.push('SENSORS');
  if (brief.sensors && (brief.sensors.stress || brief.sensors.eye_contact)) {
    for (const s of brief.sentences) {
      const bits: string[] = [];
      const stress = brief.sensors.stress?.[s.id];
      const eye = brief.sensors.eye_contact?.[s.id];
      if (stress !== undefined) bits.push(`stress ${stress.toFixed(1)}`);
      if (eye !== undefined) bits.push(`eye_contact ${eye.toFixed(1)}`);
      if (bits.length) out.push(`${s.id} ${bits.join(', ')}`);
    }
  } else {
    out.push('stress and eye contact: not measured');
  }
  out.push(
    screen.background_known
      ? 'background: see SCREEN (measured per slide)'
      : 'background: not measured (assume dark)'
  );
  out.push('');

  out.push('MENU (use only these ids; id · family · duration · max per min · use when · avoid when · anchor)');
  const anchorText: Record<AnchorKind, string> = { s: 'on s', d: 'on d', cb: 'on c or b' };
  for (const m of brief.menu) {
    out.push(
      `${m.id} · ${m.family} · ${m.min_ms}–${m.max_ms} ms · max ${m.max_per_min} per min · use when: ${m.use_when} · avoid when: ${m.avoid_when} · ${anchorText[m.anchor]}${m.lively_only ? ' · lively only' : ''}`
    );
  }
  return out.join('\n');
};

export { OUTPUTS };
