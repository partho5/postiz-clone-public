// AI edit flow v2 (TS2-09, guide Step 12): the layout's constants, copied verbatim from the sim (`layout.py`, `cuts.py`). Every number is used by
// the effects call's NO PICTURE windows and STILL STRETCHES, the top band's checks (TS2-12, TS2-13) or the gates (TS2-15). Do not change one.

// sim: layout.py:RATIOS (9:16 first) and 16:9 last (TSW-02: the sim lists three; print_layout.py adds 16:9 to its golden vectors).
export const RATIOS = ['9:16', '4:5', '1:1', '16:9'] as const;
export type Ratio = (typeof RATIOS)[number];

export const GRID_MS = 100; // time step of every check
export const INK_LEAD_MS = 300; // a stroke's box counts from this long before it starts
export const BOARD_PAD_MS = 200; // the board counts this long before it shows and after it hides
export const PULSE_STRENGTH = 1.0; // a brush entry below this strength is a pulse: not lasting ink

// sim: layout.py:FACE_MOVES, ZOOMS.
export const FACE_MOVES: readonly string[] = [
  'f_step_aside',
  'f_dodge',
  'f_hero',
  'f_roll',
  'y_face_grow_slide_shrink',
  'y_slide_grow_face_shrink',
];
export const ZOOMS: readonly string[] = ['v_punch_in', 'v_push_in', 'v_spotlight', 'tr_zoom_blur'];

export const OFF_MARGIN = 0.02; // FaceMove.OFF_MARGIN

// sim: layout.py, the top band (V9).
export const BAND_GAP_H = 0.025; // band bottom = the face's top minus this, share of the output height
export const BAND_MAX_H = 0.45; // a taller band reads as a black screen: the band stops here
export const SAFE_TOP_H = 0.1; // 9:16: the platform's header covers the output's top; the picture sits below this line
export const PICTURE_MIN_PX = 180; // at 1080 x 1920: a picture whose visible art is shorter is not shown
export const BAND_FILL = 0.7; // the picture's visible art is this share of the usable height (B - SAFE_TOP_H)
export const BAND_MIN_ART_W = 0.4; // gate: visible art at least this wide, unless it fills ~BAND_FILL of the usable height
export const BAND_FRESH_INK_S = 6.0; // a stroke drawn up to this long before the band is "fresh": the band never covers it
export const BAND_INK_GAP_H = 0.01; // the band stops this far above fresh ink
export const SLICE_TOL_H = 0.005; // a mark whose top and bottom both lie further than this from the band's edge is sliced by it
export const SLICE_MAX_STEPS = 10; // resolve the slicing marks in at most this many raise/lower steps, else block
export const TITLE_SPOKEN_WORDS = 2; // a title is "being spoken" when this many of its words are said near the band ...
export const TITLE_SPOKEN_MARGIN_S = 1.5; // ... within this much either side of it
export const BAND_PIC_MAX_W = 0.62; // the picture's visible art is at most this share of the output width (i_scale_pop's size limit)
export const SIZE_SIDE_MIN = 0.18; // i_scale_pop's smallest size (contract param_limits): the phone raises a smaller one
export const BAND_HOLD_MIN_S = 1.5; // the picture is fully visible at least this long ...
export const BAND_HOLD_MAX_S = 3.5; // ... and at most this long
export const BAND_FLICKER_GAP_S = 2.0; // anti-flicker: a band starts at least this long after the previous band ends
export const BAND_AFTER_SLIDE_S = 2.5; // no band this long after a slide change
export const BAND_FACE_MOVE_GUARD_S = 1.0; // no band within this of a face move
export const BAND_PULSE_GUARD_S = 0.5; // no band while a pulse is live, this much either side
export const BAND_START_GUARD_S = 3.0; // no band in the video's first ...
export const BAND_END_GUARD_S = 2.5; // ... or last seconds

// sim: layout.py:PICTURES_MAX_PER_MIN, PICTURES_WINDOW_S: at most this many pictures in any window this long.
export const PICTURES_MAX_PER_MIN = 3;
export const PICTURES_WINDOW_S = 60.0;

// sim: layout.py:EFFECT_FIRST_FREE_S: nothing starts in the first second of the video.
export const EFFECT_FIRST_FREE_S = 1.0;

// sim: cuts.py:ENTRANCE_CUT_GUARD_S: no band or text entrance this close to a cut.
export const ENTRANCE_CUT_GUARD_S = 0.4;

// sim: layout.py, C5 B-roll: no B-roll in the first / last seconds of the video (the hook, the payoff) and the clip's length (the registry's minimum and
// maximum duration), and the placement rules: no clip this long after a slide change, at least this long between one clip's end and the next one's start.
export const BROLL_START_GUARD_S = 3.0;
export const BROLL_END_GUARD_S = 5.0;
export const BROLL_AFTER_SLIDE_S = 1.5;
export const BROLL_GAP_MIN_S = 15.0;
export const BROLL_MIN_S = 2.0;
export const BROLL_MAX_S = 4.0;

// sim: layout.py, TS2-12 (text boxes): the gap kept between a visual and what it must not cover (the phone's TextPlacement.GAP, a share of the output
// width), the lowest edge a visual may reach without captions, and the half size of a one-line text box (shares of the output width).
export const PAD_W = 0.01;
export const LOW_EDGE_NO_CAPTIONS = 0.9;
export const TEXT_HALF: readonly [number, number] = [0.37, 0.065];

// sim: layout.py:VISUAL_BAND_TRANSITION, BAND_ENTER_MS, BAND_EXIT_MS, BAND_FADE_MS, band_ms: one band style per video (slide or fade) and its enter and
// exit times. The sim reads the style from its env (default slide); production always uses slide.
export const BAND_TRANSITIONS = ['slide', 'fade'] as const;
export const VISUAL_BAND_TRANSITION: (typeof BAND_TRANSITIONS)[number] = 'slide';
export const BAND_ENTER_MS = 300;
export const BAND_EXIT_MS = 220;
export const BAND_FADE_MS = 250;
export const bandMs = (transition: string): [number, number] => (transition === 'slide' ? [BAND_ENTER_MS, BAND_EXIT_MS] : [BAND_FADE_MS, BAND_FADE_MS]);
// sim: layout.py:VISUAL_BAND_COLOR: the flat band colour (brand colours later).
export const VISUAL_BAND_COLOR = '#000000';
