// AI edit flow v2 (TS2-12, guide Steps 16, 18, 21, 22): the constants of build-plan, copied verbatim from the sim (`build-plan.py`, `cuts.py`). Do not
// change one. The sim's old (effects collection off) paths are not ported: the collection is always on (guide S9), so the filler constants (FILL_MOVES,
// FILL_MS, FILL_BY_FAMILY, LAST_RESORT_IDS), the E2 variety rules, PAIRS_OK and STRESS_MOVES have no home here.

// sim: cuts.py:CUT_PUNCH_SCALE, FACE_MOVE_CUT_GUARD_S: the facecam punch after a jump cut; no facecam move starts or ends this close to a cut.
// (ENTRANCE_CUT_GUARD_S is in the layout constants.)
export const CUT_PUNCH_SCALE = 1.1;
export const FACE_MOVE_CUT_GUARD_S = 0.3;

// sim: build-plan.py, E1 smooth zooms: the contract entries with param_enums.curve; a stretched zoom stops this long before the next camera, facecam,
// transition, time or layout item (ids with these prefixes).
export const SMOOTH_IDS: readonly string[] = ['v_punch_in', 'v_alt_crop', 'v_push_in', 'v_spotlight', 'f_hero'];
export const CAMERA_PREFIXES: readonly string[] = ['v_', 'f_', 'tr_', 't_', 'y_'];
export const SMOOTH_GAP_S = 0.2;

// sim: build-plan.py:CLEARS, TOGETHER_S: the moves that serve a drawing or the board.
export const CLEARS: readonly string[] = ['f_step_aside', 'f_dodge', 'v_spotlight'];

// sim: build-plan.py, texts (rule A): the text effect, the defaults, the gap after a picture, the params a text keeps from its variation, the shortest
// on-screen time of a text.
export const TEXT_EFFECT = 'x_pop';
export const DEFAULT_TEXT_LOOK = 'label_pill';
export const DEFAULT_ZONE = 'lower_center';
// sim: build-plan.py:TEXT_FIRST_ZONE (owner, 2026-12-04): the model never chooses where a text sits; code tries this zone first, then the zones
// nearest to it, and takes the first one clear of face, title and ink (textZone)
export const TEXT_FIRST_ZONE = 'upper_center';
export const GAP_AFTER_TEXT = 0.2;
export const TEXT_PARAMS: readonly string[] = ['entry', 'hold', 'exit', 'exit_dir', 'entry_ms'];
export const TEXT_MIN_S = 1.5;

// sim: build-plan.py:ARRIVE_FROM (section 13a): the new picture arrives smaller and grows / arrives zoomed in and shrinks.
export const ARRIVE_FROM: readonly number[] = [0.85, 1.15];

// sim: build-plan.py:ALTERNATING (EC6 / EC7, section 13a): the code alternates a param between two values per effect: [param, values, log tag].
export const ALTERNATING: ReadonlyArray<readonly [string, string, ReadonlyArray<number | string>, string]> = [
  ['v_reframe', 'center_x', [0.4, 0.6], 'reframe variation'],
  ['l_light_leak', 'edge', ['left', 'right'], 'light leak variation'],
];

// sim: build-plan.py:PACE, DIP_FLASH_MS (EC12, section 13a): the `pace` value per effect id and the dip colour's flash length.
export const PACE: { readonly [effectId: string]: string } = { tr_push: 'varied', f_step_aside: 'varied', l_light_leak: 'varied', tr_dip_color: 'flash' };
export const DIP_FLASH_MS = 200;

// sim: build-plan.py, size of pictures (plan V12): i_scale_pop's size limit (contract param_limits) and the card's padding (`IconOverlayPainter.CARD_PAD_SHARE`).
export const ICON_BOX_MAX = 0.62;
export const CARD_PAD_SHARE = 0.07;
