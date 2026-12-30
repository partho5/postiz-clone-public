// AI edit flow v2 (TS2-04, guide V3): the sim's registry constants, copied verbatim. The sim keeps the menu constants in
// `common.py` / `run.py` and the variation constants in `run-variation.py` (used by TS2-11); every one is here so the registry
// has one home. Do not reword or reorder: the order of every list and the text of every heading end up in a prompt.

// sim: common.py:EC_DEFAULT_ON (the 16 ids ON by default, S9; `switches.ec_effects` replaces it, sim env EC_EFFECTS).
// v_reframe (EC7) is OFF: the owner eliminated Instant reframe (2026-12-02); its registry entry stays.
// tr_focus_in (EC5) is OFF: owner 2026-12-04 (FZ1), off the AI menu; the phone still renders it for old saved plans, its registry entry stays.
export const EC_DEFAULT_ON: readonly string[] = [
  'f_roll',
  'f_step_aside',
  'f_dodge',
  'f_hero',
  'y_face_grow_slide_shrink',
  'y_slide_grow_face_shrink',
  'tr_whip',
  'tr_push',
  'tr_dip_color',
  'tr_flash_cut',
  'v_spotlight',
  'l_rgb_glitch',
  'tr_zoom_blur',
  'tr_vwhip',
  'tr_mzoom',
  'tr_spin',
  'tr_cube_rotate',
  'l_light_leak',
];

// sim: common.py:EC_MENU_SEED (the shuffle of the rows inside a menu section: same seed, same prompt).
export const EC_MENU_SEED = 0;

// sim: run.py:EC_SECTIONS ((section key, heading line); the order of the sections in the menu).
export const EC_SECTIONS: ReadonlyArray<readonly [string, string]> = [
  [
    'face',
    'FACE MOVES (the round face is a lively tool. Prefer a face move when it fits the moment. You may use one at any calm ' +
      'moment, not only when the speaker draws. Keep the mix varied: face moves are only one part of the edit.)',
  ],
  ['trans', 'TRANSITIONS (a transition may also be used in the middle of a still stretch, not only on a slide change)'],
  ['cam', 'CAMERA MOVES'],
  ['look', 'LOOK'],
];

// sim: run.py:EC_ROW_ORDER (the order of the menu rows when no seed is given; an id not listed follows in the registry's order).
export const EC_ROW_ORDER: readonly string[] = [
  'f_roll',
  'f_step_aside',
  'f_dodge',
  'f_hero',
  'y_face_grow_slide_shrink',
  'y_slide_grow_face_shrink',
  'tr_whip',
  'tr_zoom_blur',
  'tr_vwhip',
  'tr_mzoom',
  'tr_spin',
  'tr_cube_rotate',
  'tr_push',
  'tr_dip_color',
  'tr_flash_cut',
  'l_light_leak',
  'tr_focus_in',
  'v_crash_zoom',
  'v_push_in',
  'v_reframe',
  'v_spotlight',
  'l_rgb_glitch',
];

// sim: run.py:EC_GROUP_LABELS (the order of the look-alike group lines).
export const EC_GROUP_LABELS: { [group: string]: string } = {
  zoom_in: 'zoom in',
  sideways: 'sideways',
  flash: 'flash',
  big_face: 'big face',
};

// sim: run.py:EC_GROUP_NAMES (a member's name inside a group line: the tested wording keeps the two face-and-slide names short).
export const EC_GROUP_NAMES: { [effectId: string]: string } = {
  y_face_grow_slide_shrink: 'Face grows + slide shrinks',
  y_slide_grow_face_shrink: 'Face leads then slide takes over',
};

// sim: run.py:EC_ACTIVITY_HEAD (used by the effects prompt, TS2-09).
export const EC_ACTIVITY_HEAD =
  'ACTIVITY (what already happens on screen; each of these keeps the screen alive while it lasts):';

// The still limit per level in seconds (S8, owner's accepted table). The sim reads one value, `layout.IDLE_GAP_MAX_S` (4.0),
// everywhere it matters: effects_prompt, still_text, gate_still_stretches, keep_motion_gaps, check-layout (idle WARN).
export const STILL_LIMIT_S: { [level: string]: number } = { basic: 8, standard: 6, heavy: 4 };

// sim: run.py:still_text divides by a fixed 4.5 s whatever the level's limit is (Q27).
export const STILL_EFFECT_SECONDS = 4.5;

// sim: run-variation.py:CODE_OWNED (params code sets from the recording, never the model; used by TS2-11).
export const CODE_OWNED: readonly string[] = ['x', 'y', 'w', 'h', 'fill_color', 'ease', 'curve'];

// sim: run-variation.py:CODE_OWNED_BY_EFFECT (code sets these per effect, never the model; used by TS2-11).
// tr_zoom_blur (FZ1, owner 2026-12-04): the look is fixed (the registry defaults), so the model picks nothing for it; the after-change
// params have no limits, so are never offered.
export const CODE_OWNED_BY_EFFECT: { [effectId: string]: readonly string[] } = {
  f_step_aside: ['direction', 'pace'],
  f_dodge: ['to'],
  tr_zoom_blur: ['scale_to', 'in_ms', 'blur'],
  tr_vwhip: ['blur'],
  tr_mzoom: ['blur'],
  tr_spin: ['angle_deg', 'spin_blur_deg', 'radial'],
  tr_cube_rotate: ['direction'],
  v_reframe: ['center_x', 'center_y'],
  l_light_leak: ['edge', 'pace'],
  tr_push: ['pace'],
  tr_dip_color: ['pace'],
};

// sim: run-variation.py:SIZE_INTENT: value -> (meaning, use when, avoid when). Used by TS2-11.
export const SIZE_INTENT: { [value: string]: readonly [string, string, string] } = {
  supporting: [
    'the visual backs up what is said',
    'it illustrates or reinforces the line',
    'the picture is the main message of this part',
  ],
  key: [
    'the visual IS the point of this part; at most one per section',
    "the picture carries the part's main message (its claim, reveal or result)",
    'the part already has a key visual, or the line is a side remark',
  ],
};

// sim: run-variation.py:COLOR_NAMES. Used by TS2-11.
export const COLOR_NAMES: { [hex: string]: string } = {
  '#FF3B30': 'red',
  '#FFD60A': 'yellow',
  '#34C759': 'green',
  '#32D7FF': 'sky blue',
  '#FF2D92': 'pink',
  '#000000': 'black',
  '#111111': 'near black',
  '#FFFFFF': 'white',
};
