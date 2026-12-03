# Single source of truth for the real implementation (AI video edit)

The one file the real build (phone app + backend) follows. It describes every implementation mechanism and logs
every decision found in simulation.
- **Why** and the principles: `core_objectives.md`. Read it first; it wins on intent.
- **How:** this file. Where any other doc (handoffs, build plans, READMEs, RENDER_GUIDE) disagrees on a mechanism,
  this file wins.
- **Keeping it current:** every new decision or mechanism is added here the same day, with its date and status.
  Build plans hold tasks; working notes stay in their handoffs. A decision that lives only in a handoff or a chat
  doesn't count.

Status tags:
- **BUILT (sim):** working and judged in simulation.
- **DESIGN:** agreed but not built.
- **PENDING:** being built now.
- **OPEN:** waiting for the owner.

Simulation code lives in `partho-simulated-1/`, and the file named in each section is the reference implementation.
The app files named are the debug renderer. The backend contract is `Social-Media-Manager/.../contract/`
(`edit.registry.ts`, `edit.validator.ts`, `edit.geometry.ts`, `edit.moments.ts`).

---

## 1. Sources
- **Effects registry** (`app/src/main/assets/aiedit/contract.json`, filtered by the phone's `Capabilities`):
  - every renderable effect comes from it;
  - new effects are added as registry entries plus phone renderers, and the pipeline picks them up with no prompt
    change;
  - real build: the server registry must carry the same ids and params, because the server validator deletes
    unknown params (`edit.validator.ts:461-465`).
- **Allowed list:** generated from the registry. Each renderable id gets one-line `plain_name`, `use_when` and
  `avoid_when` fields, written once there and never hand-edited in prompts. DESIGN.
- **Icon:** IconScout static icon via its search API. **Animation:** IconScout Lottie, used as its mp4 preview.
  BUILT (sim).
- **Sounds:** the reviewed Mixkit library (§7). A model picks only from plain closed lists; code maps them to files.
- **Event log** (`aiedit/capture/EventLog.java`): the only source for what happens on screen. No vision step.
  - brush spans with each stroke's region box;
  - pulse (undo, clear, board text);
  - `board_show` / `board_hide`;
  - `slide_change`;
  - chapter `region` (the slide title box);
  - facecam `cx`, `cy`, `r` (fractions of the master frame).

  Recordings made before chapter regions were logged need a fixture (`sim-runs/staged/fixtures/*.extra.json`), or
  the title region counts as unknown.

## 2. Pipeline
### 2a. Simulation pipeline as built (`partho-simulated-1/run-all.py`). BUILT (sim)
1. Abridge the events: event log → short activity list.
2. Model calls, run side by side:
   - text overlays: what to say and when, anchored on a word;
   - effects: icons, clips, facecam moves and camera moves.
3. Variation call: how each item looks (look, colour, motion, speed, direction). For icons and animations it picks
   only `size` = `supporting` | `key` (§5).
4. `build-plan.py`: decisions → the phone's `plan.json`. It does word timing (§4), layout (§5) and asset trimming
   (§5).
5. Gates, each blocking the render:
   - `check-word-sync.py`;
   - `check-layout.py`;
   - after the mix, `check-sound.py`.
6. Phone render (`sim-runs/staged/render.sh`; it also pushes trimmed assets).
7. Sound post-mix (`sound.py`, §7).

The model is Claude Haiku 5.5, effort high (`common.py`).

### 2b. Agreed target staged design (S0–S8). DESIGN
| Step | Who | Input | Output |
|---|---|---|---|
| S0 Facts | code | event log, word times, contract | sentences, pauses, slide changes (title, notes), strokes (time, box, what they mark, whether the face covers them), board show/hide, face position, background brightness, free zones per aspect ratio; **beats** (one idea, ~5–15 s, cut at slide changes and sentence ends); **busy windows** (the speaker's own action) and **idle windows** (> `IDLE_GAP_MAX_S`) |
| S1 Understand | LLM, 1 call | sentences + slide titles/notes only | one line on what the talk is about; per sentence: **meaning** in plain words, **role** (hook, problem, claim, reason, example, contrast, rule, call to action, filler), **weight** (key / normal / filler) |
| S2 Suggest | LLM, 1 call per beat | talk line, this beat's sentences with meaning/role/weight/times, on-screen events, idle windows, what the last 2 beats used, the allowed list in plain editor words with when / when-not hints | 1–4 items `{time, suggestion, why}` in plain editing language |
| S3 Check | code + tiny LLM critic | each item | name allowed, time valid and snapped, no stacking, caps and cooldowns, idle windows filled, text fits; critic: shows what is meant, can't read as the opposite, connects in a second. A fail re-asks once; a second fail → code replaces it with motion |
| S4 Rhythm | code | whole edit | variety (no same effect 3× in a row), density within the level, first and last chapters clearest; nothing silently dropped. **BUILT (sim) as E2 (2026-12-02, §12f):** all zooms are one family (>= 8 s from one's end to the next's start), never 3 marks of one family in a row, the idle filler picks the family used least recently, and when only a zoom can fill a still stretch the slow push fills it and it is logged |
| S5 Translate | code + tiny LLM | approved items | plain name → registry id by lookup; geometry from code; only intent params (size, entry style, direction) from a tiny call |
| S6 Assets | tiny LLM + IconScout | icon/animation items | 1–3 English search words → search → pick by result name or "none"; on "none" one more query, then a text or motion |
| S7 Resolve | code | items | times → ms, per-ratio fit, protection rules, validator; code fixes failures with no LLM repair round |
| S8 Render + judge | phone + judge | plan | render, then a fixed-rubric judge (simulation only) |

## 3. Prompts
- **Same shape for every prompt:** a role line; the goal in two lines (always alive, always relevant); the single
  job; the input; the output format. 100–200 words of instruction.
- **Plain editor language** until S5. Closed lists wherever possible. No ms, no file names, no ids, no positions
  from a model.

## 4. Timing
- Everything is anchored on time in the source video. Models answer with times or with anchor words; code
  validates and snaps the times.
- **Text, icon and clip start:** the anchor word's start − 0.15 s (`common.word_time()`).
- **Text and picture on the same word:** rule A. The picture stays on the word, and the text follows it. A text that
  starts on its word before a picture is trimmed to end just before it, if ≥ 1.5 s remains. BUILT (sim),
  §4 of `SINGLE_SOURCE_OF_TRUTH_FOR_REAL_IMPLEMENTATION.md`.
- Transitions and drawing moves are not word-timed.
- **Sound** is placed from the measured hit point and the word times (§7).

## 5. Visuals: size and placement
### 5a. Layout facts (`layout.py`). BUILT (sim)
These are keep-out boxes over time, per output ratio:
- **Face:** at its actual position, i.e. the facecam track plus the plan's face moves, using the renderer's own
  easing. Camera zooms count both zoomed and unzoomed.
- **Title:** the chapter/title region.
- **Ink:** each stroke from 300 ms before it starts, kept until the slide changes. Board ink lasts until the board
  hides. Pulses count only while they last.
- **Board:** while it shows, ±200 ms. The board panel is a square of the screen width at the top, with the
  pencil/Clear bar inside it: 0.45 of the master height (`MainActivity.sizeDrawingBoard`).
- **Caption band:** kept out only when captions are on.

`best_box(t0, t1, min_w, max_w)` returns the biggest box that stays clear for the whole span, with its reason.

### 5b. Size and spot. BUILT (sim)
- **What decides what:** the model picks only `supporting` / `key` ("key" = the visual *is* the point of this part;
  at most one per section). Code does all geometry.
- **Width (visible art, share of output width):** supporting ≈ 0.36, key ≈ 0.55, never below 0.28.
- **Lowest edge without captions:** 0.90 of the 9:16 height (`LOW_EDGE_NO_CAPTIONS`).
- **Tie-break:** centred, straight below (or above) the face. Sizes within 0.02 W count as a tie.
- **Taking the stage:** when nothing big enough is free, the face slides out left or right, away from live ink
  (picked by code). The visual shows big where the face was, then the face slides back.
  - A stage visual must be ≥ 0.50 W (aim 0.55), or the stage is not taken.
  - It respects the step-aside cooldown.
- **When the face may leave the frame:** only while a drawing is in progress (brush or board), or while a stage
  visual of ≥ 0.50 W fills its place. A full cutaway with a purpose is fine; a face leaving for a small icon is
  not.
- **When nothing fits:** move the item within its sentence, or replace it with a text or motion. Every case is
  logged; nothing is dropped silently.
- **Texts:** same keep-out check for the position; text size unchanged. A text with no clean spot is dropped
  and logged.
- **Ratios:** placement serves 9:16 now. 4:5 and 1:1 are for the port; there the phone's face keep-out shifts or
  skips the visual.

### 5c. Asset trimming. BUILT (sim), `build-plan.py` `trim_asset`
- **Static icons:** cropped to the art's bounding box with 4% even padding.
- **Clip previews:** keyed exactly as the phone keys them (`AssetKeyer`: same colour key, 24 fps, ≤ 512 px,
  ≤ 6 s), then every frame is cropped to the box holding the art of all frames.
- Visible art goes from 50–85% of the picture to about 93%. Size, clearance and the phone's keep-out then all
  describe the visible art.
- **Real build:** do this once per asset at download time (server or app). The sim pushes trimmed files into the
  app's asset folder.

### 5d. Readability. BUILT (sim)
`card`: a soft light rounded card behind the icon. It is on when the asset is mostly dark line art, or when its key
leaves an opaque background. This is checked by code on the asset's pixels, not by a vision model.

### 5e. Top band for visuals (owner, 2026-12-01). BUILT (sim) (`OVERLAY_SIZE_PLACEMENT_PLAN.md` V8–V11; `layout.py` settings, `build-plan.py`, `check-layout.py`, `IconOverlayPainter.java`)
- **Default home:** icons and animations go at the top of the frame, on a full-width solid band from the top edge
  to just above the face (the face's top at that moment, minus a small gap).
- **The band:** hides the title and ink while it shows. The visual is centred in it, as big as the band allows
  (about 0.44 W in 9:16).
- **Settings:**
  - `VISUAL_BAND_COLOR` = `#000000` (other colours later, e.g. a brand colour);
  - `VISUAL_BAND_TRANSITION` = `slide` | `fade`, one style per video;
  - `VISUAL_BAND_MS` = 300.
- **Transition:** the band and the visual enter together (slide down from the top edge) and leave together (slide
  back up).
- **No band** during a drawing in progress, while the board shows, or within 1.5 s after a slide change (so the
  viewer reads the new title first). Then the visual falls back to §5b.
- **Scope:** icons and animations only; texts unchanged.
- **Viewer-pass refinements (2026-12-01, BUILT (sim)):** the full list with setting names is in
  `OVERLAY_SIZE_PLACEMENT_PLAN.md` ("Viewer-pass refinements").
  - **Band:**
    - band bottom = face top − 0.025 H;
    - height 0.22–0.45 H; below that range the visual falls back, above it the band is capped;
    - the height stays fixed while the band shows;
    - flat colour, no decoration.
  - **Picture:** about 70% of the band height, at most 0.62 W.
  - **Transition:**
    - slide in 300 ms ease-out, no overshoot;
    - slide out 220 ms ease-in;
    - fade 250 ms;
    - the picture settles from 95% to 100% on enter.
  - **Timing:** the picture is fully in place at its anchor word. Hold 1.5–3.5 s, and the exit lands in a gap
    between words.
  - **No band:**
    - within 2.5 s after a slide change (was 1.5 s);
    - within 1 s of a face move;
    - while a pulse is live, ±0.5 s;
    - in the first 3 s or the last 2.5 s;
    - less than 6 s after the previous band, or a 4th band in any 60 s.
  - **Sound:** the band never triggers a sound by itself.
  - **Not built:** merging two close pictures into one band.
- **One home for every picture (owner, 2026-12-01; BUILT (sim) 2026-12-01 as card C3, `OVERLAY_SIZE_PLACEMENT_PLAN.md`
  V12–V16):** this supersedes the "fall back to §5b" lines above and the 6 s / 3-per-minute placement spacing.
  - **One home (V12):** icons and animations show only on the band; a picture below the face (or taking the stage) is a
    mistake. The fallback code is gone: `find_box`, `stage_move`, `motion_instead`, `took_stage`, `home: fallback`,
    `SIZE_W`, `STAGE_*` and the old gate checks are deleted, and `check-layout.py` fails any picture that has no `band`.
  - **A conflict changes the moment, never the place (V13):** a moment the band may not show at goes first to the
    anti-flicker fix, then to repair by moment, else the picture is left out.
    - Anti-flicker spacing is the only band spacing: a band's enter starts ≥ `BAND_FLICKER_GAP_S` (2 s) after the previous
      band's exit ends. `BAND_MIN_GAP_S`, `BAND_MAX_PER_MIN` and `BAND_WINDOW_S` are removed. On a violation the
      earlier band is shortened first (`band_times` with the shortest hold, `BAND_HOLD_MIN_S` or more, the exit still
      in a word gap, the earlier band updated in place, logged).
    - Repair by moment: the candidate anchors are the word starts of the picture's own sentence (output timeline),
      nearest to the original first; the first where `band_plan` passes wins (logged "moved X → Y s"). With none, the
      picture is dropped and logged (time, picture, the first reason).
    - `fill_idle` runs after all drops, so idle gaps get a registry move. Its list is now `v_alt_crop`, `v_push_in`,
      `v_punch_in` (all rendered by the phone; `f_pulse` is not in the phone's capabilities).
  - **Band geometry (debate amendments):**
    - `B = min(face top − 0.025, 0.45)`, the face top taken as the minimum over the band's span (zooms and face moves
      included), then lowered to just above fresh ink (below).
    - New `SAFE_TOP_H = 0.10` (9:16: the platform header) and `PICTURE_MIN_PX = 180` (at 1080 × 1920).
    - The picture's visible art height = `BAND_FILL` (0.70) × (B − SAFE_TOP_H) × 1920 px, width ≤ `BAND_PIC_MAX_W`
      (0.62). An art under 180 px means no picture at that moment (the reason comes from `band_bottom`). This replaces
      `BAND_MIN_H`, which is removed. `band_size` sizes from (B − SAFE_TOP_H). The size never goes under the
      registry's 0.18 (the phone would raise it).
    - Renderer: optional `band.pic_top` (parsed to `band_pic_top`, output height share, default 0, registry limit
      [0, 1]); the picture is centred in [pic_top, band bottom] while the band colour still fills from the top edge.
      `build-plan.py` writes `pic_top = SAFE_TOP_H`. A plan without it renders as before.
  - **The band never covers what is being discussed (`layout.band_blockers` / `band_bottom`):**
    - Fresh ink: strokes (not pulses, not titles) whose end is ≥ t0 − `BAND_FRESH_INK_S` (6 s) and that are visible
      during the band. `band_bottom` lowers B to the ink box's top − `BAND_INK_GAP_H` (0.01) when the art still makes
      180 px, else it is blocked with "fresh ink at …".
    - Spoken title: a title with a real text, visible during the band, whose region top is above B, is blocked when ≥ 2
      distinct title words (lowercase, letters only, words of 2 letters or fewer dropped) are spoken within ±1.5 s of the
      band. A miss is accepted.
    - Cut entrance: the band's enter start within `ENTRANCE_CUT_GUARD_S` (0.4 s) of any cut's output time.
    - The existing blockers stay: drawing, board, pulse, after a slide change, near a face move, the first 3 s, the last
      2.5 s. Texts keep rule A (`place_texts` runs after the pictures).
  - **The band edge never slices a mark or a title (C3b, BUILT (sim) 2026-12-01; `layout.resolve_slices`, called by
    `band_bottom`; `check-layout.py`):**
    - The rule for the viewer: the band's bottom edge either clears a drawn mark or a title completely, or covers it
      completely. It never cuts one in half (the stroke's top half hidden, its bottom half peeking out below).
    - The boxes: every stroke (board ink included, not pulses) and every title region visible during the band, as
      output rects. A box straddles B when `y0 < B − SLICE_TOL_H` and `y1 > B + SLICE_TOL_H` (`SLICE_TOL_H` = 0.005).
    - Resolve the highest straddling box first, then check every box again, at most `SLICE_MAX_STEPS` (10) times:
      (a) raise B to `y0 − BAND_INK_GAP_H` when the art stays ≥ 180 px (the mark is then fully visible below the
      band); else (b) when the mark is not fresh, lower B to `y1 + BAND_INK_GAP_H`, only up to the face band bottom
      and never over a fresh mark (the mark is then fully covered); else (c) blocked, "the band edge would cut <label>
      in half". The band then tries other timings, V13 repairs by moment, else the picture is left out. A band that is
      shortened by the anti-flicker fix must keep its B (`make_room` checks it).
    - `check-layout.py` fails a picture when, at any 40 ms of its hold, a mark or title on screen is cut by the band's
      bottom; its `--selftest` has the negative case (the band's edge in the middle of a mark). `layout.py --selftest`
      has the raise, cover, blocked-fresh and stacked-boxes cases.
    - A left-out picture's reason in `pictures_table.md` names the first reason and the nearest other word's reason.
  - **Prevent at choice (V14):**
    - `Layout.no_picture_windows()` scans the output timeline in 100 ms steps with a nominal 2 s band
      (`band_blockers` + `band_bottom`), merges the blocked stretches and drops those under 0.3 s. `run.py` (the effects
      call) lists them as plain lines "no picture: a–b s" next to the activity list and adds two rules to its
      RULES (no picture may start there; at most 3 per 60 s). The prompt keeps the core §3 shape.
    - `PICTURES_MAX_PER_MIN` = 3 in any 60 s (`PICTURES_WINDOW_S`): enforced twice by `build-plan.py`, on the decisions
      (`cap_pictures`) and on the final band starts: a supporting picture is dropped before a key one, then the later
      one, logged.
  - **Texts are crop-safe:** a text zone whose landing box reaches below the face's top at any moment (every 40 ms) of
    the text's span is not used. With no zone left, the text moves to another word of its own sentence (rule A kept:
    no picture, other text or screen activity, clear of cuts), else it is left out (logged).
  - **Gate (V15), `check-layout.py`:** every picture needs `band_bottom`, `pic_top` ≥ `SAFE_TOP_H`, its box inside
    [pic_top, band_bottom], `band_bottom` ≤ face top − 0.025 at every 40 ms of its span and not lower than the
    fresh-ink limit, art ≥ 180 px, none of the band blockers, the anti-flicker gap, ≤ 3 pictures in any 60 s. Every
    text's box bottom must be ≤ the face's top at every 40 ms. `--selftest <run>` breaks copies of the run's plan (a
    picture below the face, a band down to the face, no `pic_top`, an art under 180 px, two bands 0.5 s apart, four
    pictures in 60 s, a text below the face's top) and each must FAIL.
  - **Output:** `placement.json` per picture (`band_pic_top`, `art_px`, `repaired_from`), `pictures.json` (every picture:
    placed, moved or left out, with why), and `pictures-sheet.py` makes `pictures_sheet.png` (enter, hold and exit frames
    per picture; band bottom line magenta, face top cyan, safe top yellow, drawn on copies) and `pictures_table.md`.
  - **Why the bottom is forbidden (owner):** users often crop the bottom before posting, and the app itself makes cropped
    versions (4:5, 1:1), so an overlay there gets cut.
    - This holds for **texts too**: no overlay box (picture or text) may reach below the face's top at that
      moment.
    - `check-layout.py` blocks any overlay below that line.
- **Supervisor decisions on the first band render (2026-12-01):**
  - **Ink tail under the band:** a stroke that reaches below the band bottom, beside the face, may show a small
    tail under the band. This is accepted: a flat band can't go lower without cutting the face, and falling back
    would cost the band.
  - **A text dropped behind a band:** a text pushed out by a band's hold is dropped and logged when it would run
    into the next event, especially when it repeats what the picture shows.
  - **Key visuals use the band too:** about 0.40 W (the band height sets the size) instead of taking the stage at
    0.55 W. The band is the home for every picture; the stage is only a fallback.
- **Pipeline:**
  - `run-all.py --from-decisions <run>` rebuilds a run from saved decisions with no model calls;
  - `--band-transition slide|fade`, or the environment variable `VISUAL_BAND_TRANSITION`;
  - `placement.json` logs `home`, `reason`, `band_bottom`, `enter_start`, `hold` and `exit_end` per visual;
  - `check-word-sync.py` counts a band item as on its word when it is fully in place within 0.3 s before the word.

## 6. Renderer contract additions (phone; mirror them in the server registry)
| Effect / item | Param | Range / values | Default (= old look) | Status |
|---|---|---|---|---|
| `i_scale_pop` | `size` (share of output width) | 0.18–0.62 | 0.26 | BUILT (sim) |
| `i_scale_pop` | `x`, `y` (box centre; override the zone) | 0–1 | absent | BUILT (sim) |
| `i_scale_pop` | `card` | bool | false | BUILT (sim) |
| `i_scale_pop` | `band: {color, transition, enter_ms, exit_ms, bottom}` (parsed to flat `band_*`) | bottom 0–1 H; ms 0–1000 | absent | BUILT (sim) |
| `i_scale_pop` | `band.pic_top` (parsed to `band_pic_top`): the picture is centred in [pic_top, bottom], the band still fills from the top | 0–1 H | 0 (centred in [0, bottom]) | BUILT (sim, C3) |
| `v_punch_in`, `v_alt_crop`, `v_push_in`, `v_spotlight`, `f_hero` | `curve` (`param_enums`; absent = `snap`, today's look) | `snap`, `smooth` | absent = `snap`; never in `default_params` | BUILT (E1, phone code + unit tests; render check pending) |
| the same five | `smooth_duration_ms` (registry entry, for punch / alt crop / push-in only; the server keeps a smooth zoom's length inside it; the phone does not enforce it) | punch [1600, 2500], alt crop [1600, 8000], push-in [2000, 4000] | none (spotlight and hero keep their own spans) | BUILT (E1) |
| `speed.zoom_curve` | `{in_ms, hold_min_ms, out_ms, ease}` for the server port; `ZoomCurve.java` pins the same numbers in a unit test | 400 / 600 / 600 / `in_out_cubic` | n/a | BUILT (E1) |
| `tr_zoom_blur` | `scale_to` (how far the old picture rushes in before the change) | 1.1–1.35 | 1.25 | BUILT (E3, phone code + unit tests; owner passed it on the frame sheet 2026-12-02) |
| `tr_zoom_blur` | `arrive_from` (how big the new picture is at the change: below 1 it arrives smaller and grows, above 1 it arrives zoomed in and shrinks to 1). A §13a variation: the server alternates 0.85 / 1.15 | 0.8–1.2 | 0.85 (the reference look) | BUILT (E3) |
| `tr_zoom_blur` | `blur` (the radial blur's pull: the farthest of the 12 taps reads this fraction of the way to the centre) | 0.02–0.1 | 0.06 | BUILT (E3) |
| `tr_zoom_blur` | `in_ms` (the rush; the change of picture lands at `start + in_ms`) | 100–200 | 150 | BUILT (E3) |
| `tr_zoom_blur` | registry entry: `min_duration_ms` 350, `max_duration_ms` 500 (the phone holds the item to it, not to `speed.transition_ms`), `max_per_video` 3, `cooldown_ms` 15000, `moments` `["chapter"]`, `describe` "The picture rushes forward with a blur into the new slide, an energetic change to a new part". An item is 400 ms: `start = change - in_ms` | | | BUILT (E3) |
| `VideoTransform` (phone, not in the contract) | `radialBlur` (0 = off, strongest wins), `radialX` / `radialY` (0.5), `underScale` (1 = off, smallest wins; unlike `zoom` it may go below 1) | | | BUILT (E3) |
| `Compositor` shader (phone) | `uRadial`, `uUnder`, `uRadialC`: a branch taken only when `uRadial > 0` or `uUnder < 1`; every other frame takes today's code path | | | BUILT (E3) |
| every effect in the collection menu | `best_use` (the hint the model sees; plain viewer words; never a block), `look_group` (`zoom_in`, `sideways`, `flash`, `big_face`, or absent: the groups the prompt lists as look-alikes), `menu_name` (the viewer name in the menu) and `menu_limits` `{max_per_video, cooldown_ms}` (the numbers the menu shows; the old `max_per_video` / `cooldown_ms` stay for old paths). An entry without `best_use` is not in the menu | text / enum / text / object | absent = not offered (`l_flash`, `v_punch_in`, `v_alt_crop`) | BUILT (EC1, with EC3-EC6: the four fields are in `contract.json` for the 17 menu effects; the owner named `best_use` and `look_group`; `menu_name` and `menu_limits` were added while writing the cards; `v_reframe` keeps its fields but is not in the menu) |
| `v_crash_zoom` (new entry; class `PunchIn`, `curve: crash`) | `scale_to` [1.15, 1.25] def 1.2; `rise_ms` [150, 250] def 200 (accelerating); `blur` [0, 0.03] def 0.015 (radial, only in the rush); hold to the end of the item; fall 600 ms; `min_duration_ms` 1200, `max_duration_ms` 3000, cap 3, cooldown 6000; `param_enums` `curve: [crash]`; `default_params` `{scale_to 1.2, curve crash, rise_ms 200, blur 0.015}`; collection fields `menu_name` Crash zoom, `look_group` `zoom_in`, `menu_limits` 2 / 6000, `best_use` "the word that carries a key claim: a sudden zoom in (0.2 s), held through the phrase, then a soft ease back"; `describe`. The rise is an in-cubic curve, the blur grows linearly with the rise progress (centre 0.5, 0.5, the E3 radial blur) and is 0 at the hold and both ends; the fall is an in-out cubic over the last 600 ms; the item's own length is used, held to 1.2-3 s. `PunchIn` reads `curve` as: the item's value, else the entry's default `curve`, else `snap`, so `v_punch_in` (no default curve) and any item with `snap` / `smooth` take today's paths | | n/a (new id) | BUILT (EC3: contract.json, `PunchIn`, `EffectFactory`, `CrashZoomTest`; APK installed; owner passed it on the frame sheet 2026-12-02, kept; in `Capabilities.DEVICE_PASSED_EFFECTS` since EC12) |
| `tr_zoom_blur` | collection fields (`menu_name` Zoom blur, `look_group` `zoom_in`, `menu_limits` 2 / 15000, `best_use`); no slide-change snap: it plays anywhere | | n/a | BUILT (EC4: in contract.json; phone code, tests, APK installed; owner passed it on the frame sheet 2026-12-02 ("zoom blur best"); in `DEVICE_PASSED_EFFECTS` since EC12; strength 0.06 was flagged weak on the sheet, passed anyway) |
| `tr_focus_in` (new entry; class `FocusIn`) | `scale_from` [1.15, 1.3] def 1.2; `blur` [0.02, 0.1] def 0.05 (a disc blur of the whole picture, radius as a share of the output width; 12 taps on 2 rings); `bw` bool def false (grey to colour; only built and tested, the sim never sets it, a §13a variation may later); `min_duration_ms` 500, `max_duration_ms` 900 (the phone holds the item to it, not to `speed.transition_ms`), cap 3, cooldown 12000, `min_level` heavy, `moments` `["chapter"]`, no `styles` (fits both); collection fields `menu_name` Focus-in, `look_group` `zoom_in`, `menu_limits` 2 / 12000, `best_use` "a new idea coming into view: the picture starts close and blurred, then pulls back and turns sharp", `describe` "The picture starts close and blurred, then pulls back and turns sharp". Over the whole item on the E1 in-out cubic: the zoom falls `scale_from` to 1 about the centre, the blur `blur` to 0, with `bw` the grey share 1 to 0. No slide-change snap: it plays anywhere | | n/a (new id) | BUILT (EC5: contract.json, `FocusIn`, `EffectFactory`, `FocusInTest`; APK installed; owner passed it on the frame sheet 2026-12-02 ("focus-in very good"); in `DEVICE_PASSED_EFFECTS` since EC12) |
| `l_light_leak` (entry completed; class `LightLeak`) | `intensity` [0.3, 0.8] def 0.55 (the glow's peak strength); `edge` `left` / `right` / `top` def `left` (`param_enums`; a §13a variation; the phone renders the plan's value and uses `left` when it is missing or not one of the three); `min_duration_ms` 400 (was 250), `max_duration_ms` 600 (was 400), cap 2, cooldown 15000 (was 12000), `min_level` heavy, `styles` `["lively"]`, `sound` `["swoosh"]` (both kept); collection fields `menu_name` Light-leak flash, `look_group` `flash`, `menu_limits` 2 / 15000, `best_use` "a warm, positive turn or a reveal; the picture glows and washes out softly", `describe` "A warm glow sweeps in and washes out to white". Over the item (held to 400-600 ms) on the E1 in-out cubic: warm light is laid on the picture with the SCREEN blend `1 - (1 - picture) * (1 - light)` (EC6b: never darker than the picture, also not while it fades; the first EC6 look, an orange mix at partial alpha, read as a dull brown band on dark frames). The light is a bright bloom hugging the edge (`0.9 * strength * exp(-7 d)`) plus a soft, wide falloff (`strength * 1.7 * (1 - smoothstep(0, front, d))`), colour yellow `#FFD24D` at the edge, orange `#FF8C26` at 35 % of the span, red-orange `#FF4A14` at the front, and a dimmer light is pushed toward red-orange (ramp position at least `0.6 * (1 - light)`), so it dims through warm red and not olive brown; its strength rises to `intensity` and its front moves across the whole frame, up to 65 % of the item; from 40 % to 65 % a warm-white wash of the whole frame (screen too; light orange where faint, white from 0.85 up) rises to `min(1, 0.55 + 0.6 * intensity)`; from 65 % to the end the glow and the wash both fade out (nothing remains after the item). It is a coloured, one-sided, soft-edged gradient before any white, not the white flash of `l_flash` / `tr_flash_cut` (those are unchanged) | | n/a (was no renderer) | BUILT (EC6, look fixed by EC6b: contract.json, `LightLeak`, `EffectFactory`, `LightLeakTest`; APK installed; owner passed it on the frame sheet 2026-12-02; in `common.EC_DEFAULT_ON` and `DEVICE_PASSED_EFFECTS`; EC11 added the `pace` param) |
| `v_reframe` (new entry, EC7; class `AltCrop`, the snap case, chosen by the item id) | `scale_to` [1.12, 1.25] def 1.18; `center_x` [0.35, 0.65] def 0.4 (a §13a variation: the sim alternates 0.40 / 0.60); `center_y` def 0.5; `switch_ms` [80, 120] def 100; `curve` enum `snap` only (def `snap`), no `ease` param; `min_duration_ms` 1500, `max_duration_ms` 5000, cap 3, cooldown 4000, `min_level` standard, no sound; collection fields `menu_name` Instant reframe, no `look_group`, `menu_limits` 2 / 4000, `best_use` "a calm stretch or a new point inside a long talk: the picture jumps to a closer, off-centre framing like a jump cut, and jumps back later", `describe` "The picture jumps to a closer, off-centre framing in a blink (no easing), holds, then jumps back, like a jump cut". The picture goes to `scale_to` about (`center_x`, `center_y`) in a straight line over `switch_ms` (no easing curve, 2 to 4 frames), holds, and steps back in ONE frame at the item end; `curve: smooth` and `ease` are ignored. `v_alt_crop` is unchanged (same class, its own eased entry and exit, `reframe` false) | | n/a | ELIMINATED by the owner 2026-12-02 (frame-sheet verdict: all pass except Instant reframe). Built in EC7 (contract.json, `AltCrop` `REFRAME_ID`, `EffectFactory`, `ReframeTest`) and kept in code, registry and tests, but NOT in `common.EC_DEFAULT_ON` (menu) and NOT in `Capabilities.DEVICE_PASSED_EFFECTS`. `Layout.reframe_side` (EC7 side check) is kept for it |
| `v_reframe` (new entry; class `AltCrop`, a hard one-frame step in and a one-frame step back: scale and centre are complete on the first frame at or after `start`, no ramp, no easing, no `switch_ms`) | `scale_to` [1.12, 1.25] def 1.18; `center_x` [0.35, 0.65] def 0.4 (a §13a variation: the server alternates 0.40 / 0.60); `center_y` 0.5; `min_duration_ms` 1500, `max_duration_ms` 5000, cap 3, cooldown 4000. Visible off-centre shift (measured on the phone render, 1080 px wide, not clamped away): the content sits (0.5 - `center_x`) x (`scale_to` - 1) of the width off the centred zoom, 19 px at 0.40/0.60 and 1.18, up to 40 px at the limits (0.35 or 0.65 at 1.25) | | n/a (new id) | ELIMINATED by the owner 2026-12-02 (see the row above): built in EC7/EC7b, kept in code, registry and tests, out of the menu and out of `DEVICE_PASSED_EFFECTS` |
| `VideoTransform` (phone, not in the contract) | `discBlur` (0 = off, strongest wins), `bwAmount` (0 = off, strongest wins) | | | BUILT (EC5); `leakAlpha` (0 = off, strongest wins, brings its own edge), `leakEdge` (0 left, 1 right, 2 top), `leakReach`, `leakWash` BUILT (EC6) |
| `Compositor` shader (phone) | `uDisc` (+ `uDiscAsp`), `uBw`: the disc-blur branch is taken only when `uDisc > 0` (after the radial branch), the grey mix only when `uBw > 0`; every other frame takes today's code path. `uLeak` (vec4: strength, front, wash, edge): the leak branch (screen blend, EC6b) is taken only when `uLeak.x > 0`, and `uOutSize` is then also set; BUILT (EC6, EC6b) | | | BUILT (EC5) |
| `Ease` (phone, EC11) | new curves `inQuint`, `outQuint`, `inOutQuint` (p^5 shapes: monotonic, 0 at 0, 1 at 1, no overshoot) and ids `in_quint`, `out_quint`, `in_out_quint` in `byName`; the old ids are unchanged | | n/a | BUILT (EC11) |
| `tr_push`, `f_step_aside`, `l_light_leak` | `pace` (`param_enums`: `standard` first = default, `varied`; also `default_params.pace` = `standard`). Only the SPEED changes (slow, fast, slow), never the path: no bounce, no overshoot, no pulses. `tr_push` varied: first half `inQuint`, second half `outQuint` (arrives fast, settles long). `f_step_aside` varied (class `FaceMove`, `FaceStepAside` only): the way out `inOutQuint`, the way back `outQuint`, hold unchanged. `l_light_leak` varied: the glow's rise and the front's reach `inOutQuint`, the white wash's rise `inQuint`, the fade out `outQuint` (peak at 65 %, colours, maxima and the 0 at both ends unchanged). A missing or unknown `pace` is `standard` = today's look exactly; `f_dodge` and the other moves ignore `pace` (not in their registry entries). `describe` of each got one appended sentence | `standard`, `varied` | `standard` (absent = today's look) | BUILT (EC11: contract.json, `Ease`, `TrPush`, `FaceMove`, `FaceStepAside`, `LightLeak`, `PaceTest` pins today's values at 20 sample points) |
| `tr_dip_color` | `pace` (`param_enums`: `standard` first = default, `flash`; `default_params.pace` = `standard`). `flash`: a short sharp dip: the colour rises over the first 35 % of the item with `outQuint` (peak 1.0 at 35 %), then falls over the rest with `inOutQuint`. `standard` keeps `sin(pi p)`. Registry `min_duration_ms` 150 (was 300), `max_duration_ms` stays 600 | `standard`, `flash` | `standard` | BUILT (EC11) |
| `b_roll` (new entry, C5; layer `video`, target `full_frame`; class `BRoll`, no `best_use`, so it is NOT in the effects menu and the effects call never sees it) | `asset` (the plan asset id of the clip, an mp4 in the plan's `assets` with `kind` `video`; the file on the phone is `files/aiedit/assets/<asset id>.mp4`); `clip_in_ms` [0, 600000] def 0 (where in the clip the item starts; the clip plays forward from there at its own speed and its last frame is held if it ends early); `fade_ms` [0, 300] def 150 (the opacity rises 0 to 1 over the first `fade_ms` and falls 1 to 0 over the last `fade_ms` of the item, in-out cubic, never longer than half the item); `min_duration_ms` 2000, `max_duration_ms` 4000, cap 12, cooldown 15000, level `standard`, no sound; `describe` "A stock clip fills the screen behind the speaker's face while the voice goes on". While the item plays, the recording is drawn as always, then the clip full-frame with "cover" scaling (centre crop of the clip to the output's aspect, nothing stretched) at the fade opacity, then the speaker's face circle ON TOP at its home place (`FacecamSource.circleAt`, drawn by the layout effects' facecam copy, so it carries the cut punch); a plan without a facecam track gets the clip without a face. The clip has no sound. Text and picture overlays still draw above. A missing or unreadable clip file leaves the item out (`RenderNotes.ASSET_MISSING`, the render goes on). The server registry must carry the entry; the sim (C5) never puts a `b_roll` item on a frame with a face move, a drawing, the board or a slide change inside it | | `asset` empty (the item is left out), `clip_in_ms` 0, `fade_ms` 150 | BUILT (C5: contract.json, `BRoll`, `ClipDecoder`, `Compositor` clip program, `RenderPipeline.withBRoll`, `Engine.bRolls`, `AssetCache` (a b-roll asset is stored as `<id>.mp4` and never keyed into frames); `b_roll` is in `Capabilities.DEVICE_PASSED_EFFECTS` since the phone render of the verification plan passed) |
| `VideoTransform` (phone, not in the contract) | `clipAlpha` (0 = no clip; the strongest of the effects active at once wins) | | | BUILT (C5) |
| `ClipDecoder` (phone, `render` package) | a second `MediaExtractor` + `MediaCodec` onto its own `SurfaceTexture` / OES texture in the same GL context. Opened at the item's first visible frame (seeking to the sync frame before `clip_in_ms`), decodes forward only: for output time t the texture shows the latest clip frame with time at or before `clip_in_ms + (t - start)` (the first frame when the clip starts later); an early end holds the last frame; released when the item is over (one clip at a time) and at the end of the render. Deterministic: the same plan and file give the same frames. Never reads the clip's audio | | | BUILT (C5) |
| `Compositor` (phone) | a small clip program (`CLIP_VERTEX_SHADER`, `CLIP_FRAG_SHADER`: the clip's texture coordinates are the cover crop of the clip, blended at `uAlpha`) made on the first b-roll frame; `coverRect` / `coverTexCoords` are its pure maths. Every frame outside a b-roll item takes today's code path | | | BUILT (C5) |

- **Zoom blur (E3):** the server registry must mirror the `tr_zoom_blur` entry above (params, limits, defaults, the 350-500 ms
  range, cap 3, cooldown 15 s, `moments`, `describe`). The phone renders `arrive_from` exactly as the plan gives it and uses 0.85
  when it is missing; the server writes the variation (§13a). `VideoTransform` and the shader fields are renderer internals.
- **Face keep-out:** for items placed by `x`/`y`, it follows the face's actual position during face moves.
  Zone-placed items keep the home-circle check.
- **Existing face moves:**
  - `f_step_aside` always leaves the frame completely, with direction down/left/right;
  - `f_dodge` keeps the circle inside the frame;
  - `f_corner_shrink` is in the contract but not rendered by the app.
- **Band items run up to ~4 s:** the registry's `i_scale_pop` `max_duration_ms` is 2500. The phone doesn't enforce it and `build-plan.py` skips the clamp for band items. The server registry must allow it in the port.
- **Server mismatch to fix in the port:** `edit.geometry.ts:58` assumes an icon width of 0.18, while the phone draws
  0.26 by default.

## 7. Sound
### 7a. Library. BUILT (sim)
- **Source:** Mixkit only; Pixabay was judged weaker by ear.
  - `sounds/manifest_sfx.json`: 761 short effects.
  - `sounds/manifest_music.json`: 569 tracks and 50 ambience beds.
- **Per item:** the tags `slot`, `moments`, `moods`, `clap_moods`, `intensity`, `settings` and `app_events`, plus
  measured `lufs`, `lead_silence_ms`, `hit_ms`, `audible_end_ms`, `shape`, fades, and for music `bpm`, `beat_ms`,
  `intro_end_ms`, `loop_start_ms`, `loop_end_ms` and `loop_crossfade_ms`.
- **Review:** the owner reviews by ear (`sounds/tools/review_server.py`). Discards go to `review-decisions.json`;
  anything not discarded is kept. `review.heard` marks whether the owner listened.
- **Hosting:** uploaded 2026-12-03 to R2 `nany-social`, key `ai-edit/assets/sounds/<file>`, public at
  `https://cdn.nanybot.com/ai-edit/assets/sounds/<file>`; `r2_key`, `sha256`, `bytes` per manifest item; ledger
  `sounds/r2-upload-ledger.json` (§10, 2026-12-03). Licence: the owner's responsibility.

### 7b. Effects (`sound.py`). BUILT (sim)
- **Choosing moments:** one small model call names the few moments that deserve a sound, each with a moment, mood
  and intensity from closed lists plus a why. Code snaps each one to its word or visual.
- **Density:** about 1 per 10 s on average at most (a ceiling, not a target); never 2 within 3 s; none in the
  first 0.5 s; none over the speaker's drawing.
- **Placement:** start = anchor − (`hit_ms` − `lead_silence_ms`); a rise ends on the word. The file is trimmed from
  `lead_silence_ms`.
- **Length:** ≤ 4 s. Over speech it plays at most 1.5 s with a 300 ms fade; full length only in a pause.
- **Level vs the voice, by intensity:** subtle −8, clear −5, big −3 dB, and 3 dB lower over speech.
- **Pick rules:**
  - The mood must fit (the file's mood or CLAP mood). Intensity only steps down, and "big" happens at most once,
    in a pause.
  - When nothing fits: no sound.
  - Prefer files the owner has heard and kept, and rotate files.
- **Excluded:**
  - glitch; horror, monster, war, weapons and blades, alarms, sirens, trailer/cinematic swells (a cinematic whoosh
    stays);
  - human voices (gasp, laugh, choir, crowd, applause) except in a pause;
  - object sounds (doorbell, camera, coins, clock, tech) unless the speaker names or acts out that sound.

### 7c. Music bed (`sound.py`). BUILT (sim)
- **Pick:** one tiny call picks mood, energy and setting. Code shortlists:
  - tracks only (no ambience) and no vocals;
  - energy ≤ 0.50 (low) or ≤ 0.62 (medium);
  - steady (loudness range ≤ 8 dB, ≤ 6 dB change within 3 s);
  - prefers tracks that are full from the first second.

  Unheard tracks are allowed. A remix keeps the last track while it still passes.
- **Start:** 0.0 s, with only a 0.3 s de-click and no fade-in.
  - **Start point in the track:** 0 when its first 2 s already reach 70% of its body; otherwise from where it
    does, on a beat.
- **Levels vs the voice:**
  - before the first word: −10 dB, dipping over 0.4 s so the dip ends as the first word starts;
  - under speech: −16 dB (`--music-db` moves the whole bed);
  - pauses of 1.5 s or more: −10 dB (up over 0.7 s after a 0.25 s hold, down in 0.1 s);
  - shorter gaps stay ducked, so the music never "breathes".
- **Ducking:** built from the word times (not a sidechain compressor).
- **Loop and end:** loops crossfade at the measured loop points; fade-out 3 s ending at the video end.

### 7d. Mix. BUILT (sim) as a PC ffmpeg post-mix; the real build moves it into the renderer
- **Voice:** passes through at unity; every version must match the plain render in speech within ±0.5 dB.
- **Mono sources** (voice, effects, duck envelope) are upmixed with `pan=stereo|c0=c0|c1=c0`. ffmpeg's default
  upmix puts mono at −3 dB per channel.
- **Levels** come from each file's measured `lufs`, not `gain_db` (that one is peak-capped).
- **Mix and limit:** `amix normalize=0`; limiter at −2 dBFS with auto-level off; true peak ≤ −1 dBTP.
- **Real build:** today's phone sound path is WAV only, one fixed level (0.35), 2/6 ms fades, no music bed and no
  ducking (`SoundTrack.java`, `WavClip.java`, `AudioPath.java`). It needs all of 7b–7d.

## 8. Gates (each must pass before a render is accepted)
- **`check-word-sync.py`:** every overlay on its word; no text and picture on screen together.
- **`check-layout.py`** (C3, one home for pictures, §5e):
  - a picture fails when it is not on the band, its box is outside [`band_pic_top`, `band_bottom`], `band_bottom` is
    under the face's top − 0.025 at any 40 ms of its span or lower than the fresh-ink limit, its art is under 180 px,
    a band blocker applies (drawing, board, pulse, after a slide change, face-move guard, start/end, a title being
    spoken, a cut entrance), the anti-flicker gap (2 s) is broken, or there are more than 3 pictures in 60 s;
  - a text fails when its box reaches below the face's top at any 40 ms of its span, or covers the face, a title or
    ink, or is outside the frame;
  - a second key visual in a section, an overlay missing its reason, overlapping overlays, or a step-aside with no
    drawing in progress fail too;
  - `--selftest <run>`: negative tests on copies of the run's plan (a picture below the face must FAIL, ...).
- **`check-sound.py`:**
  - effect timing;
  - music level under speech;
  - music audible within 0.5 s;
  - voice level unchanged;
  - true peak;
  - audio lag (C2): the plain render's and the final mix's audio against the source recording's (1 ms log-envelope
    cross-correlation, `lagprobe.py`; a trimmed run only over its first kept piece, 0 s to the first cut's output time
    minus 0.2 s) within ±15 ms;
  - talk fit (no effect over 1.5 s on speech, no voices over speech, at most one big);
  - no discarded or filtered file.

## 9. Settings
| Name | Default | Meaning |
|---|---|---|
| `IDLE_GAP_MAX_S` | 4 | longest stretch without an on-screen change before it must be filled |
| `LOW_EDGE_NO_CAPTIONS` | 0.90 | lowest edge for a visual in 9:16 when there are no captions |
| `VISUAL_BAND_COLOR` | `#000000` | top band colour (§5e) |
| `VISUAL_BAND_TRANSITION` | `slide` | `slide` or `fade` (§5e) |
| `BAND_ENTER_MS` / `BAND_EXIT_MS` | 300 / 220 | band slide in / out (fade: 250 both) |
| `BAND_AFTER_SLIDE_S` | 2.5 | no band this long after a slide change |
| `BAND_FLICKER_GAP_S` | 2 | one band's exit to the next band's enter (the only band spacing) |
| `PICTURES_MAX_PER_MIN` / `PICTURES_WINDOW_S` | 3 / 60 | pictures in any window (chosen at the effects call, enforced by code) |
| `BAND_MAX_H` / `BAND_FILL` / `BAND_PIC_MAX_W` | 0.45 / 0.70 / 0.62 | band height limit; art share of the usable height (B − `SAFE_TOP_H`); art width limit |
| `SAFE_TOP_H` / `PICTURE_MIN_PX` | 0.10 / 180 | 9:16 safe top (the picture sits below it); smallest visible art height at 1080 × 1920 |
| `BAND_FRESH_INK_S` / `BAND_INK_GAP_H` | 6 / 0.01 | strokes this recent stay uncovered; the band stops this far above them |
| `TITLE_SPOKEN_WORDS` / `TITLE_SPOKEN_MARGIN_S` | 2 / 1.5 | a title is "being spoken" at this many words within this margin |
| music under speech | −16 dB vs voice | `--music-db` |
| music before first word / in pauses | −10 dB vs voice | |
| effect max on speech | 1.5 s | |
| effect max length | 4 s | |
| `ZOOM_IN_MS` / `ZOOM_HOLD_MIN_MS` / `ZOOM_OUT_MS` | 400 / 600 / 600 | a smooth zoom rises over 0.4 s, holds at least 0.6 s, falls over 0.6 s (contract `speed.zoom_curve`; Java `ZoomCurve`) |
| `SMOOTH_ZOOM` (§13 `smooth_zoom`) | 1 (sim env) | 1 = every zoom is smooth and its length is set from `smooth_duration_ms`; 0 = every code path as before |
| `ZOOM_GAP_S` | 8 s | E2: from one zoom's END to the next zoom's START; every zoom (`v_punch_in`, `v_push_in`, `v_alt_crop`, `v_spotlight`, `v_pull_out`, `tr_zoom_blur`) is one family (`variety.py`) |
| `RUN_MAX` | 2 | E2: in start-time order of all marks (zoom, facecam, transition, camera), never 3 in a row of the same family |
| `ZOOM_BLUR` (§13 `zoom_blur_transition`) | 1 (sim env) | 1 = `tr_zoom_blur` is in the effects menu, snaps to a slide change and counts as a zoom for the layout; 0 = every code path as before |
| `ZOOM_BLUR_SNAP_S` / `ZOOM_BLUR_MS` | 0.5 / 400 | E3 (`build-plan.py`): a zoom blur snaps to the nearest slide change within 0.5 s (`start = change - in_ms`, `end = start + 400`); none near = dropped and logged |
| `EFFECT_VARIATIONS` (§13 `effect_variations`) | 1 (sim env) | 1 = the code picks a different variation of an effect each time (the zoom blur's `arrive_from` alternates 0.85, 1.15, 0.85, ...); 0 = every effect uses its registry default (no `arrive_from` in the plan) |
| `NONLINEAR_PACE` (§13 `nonlinear_pace`) | 1 (sim env) | EC12: 1 = the code sets `pace` `varied` (`tr_push`, `f_step_aside`, `l_light_leak`) or `flash` + 200 ms (`tr_dip_color`) on every such item, logged "pace variation: ..."; 0 = no `pace` set (registry default `standard`), plan as before |
| `EFFECT_VARIETY` (§13 `effect_variety`) | 1 (sim env) | 1 = the zoom family, the run rule and the least-recently-used filler; 0 = every code path as before |

## 10. Decisions log (owner, dated)
| Date | Decision |
|---|---|
| 2026-11-29 | Max idle gap 4 s, kept as a setting |
| 2026-11-29 | Icon = IconScout static icon via API; animation = IconScout Lottie mp4 preview |
| 2026-11-29 | Word-anchored overlays, rule A for a text and a picture on the same word |
| 2026-11-30 | Mixkit only; SFX and music are separate sets; effects ≤ 4 s, music unlimited; fades and auto-duck required |
| 2026-11-30 | The owner reviews sounds by ear; not discarded = kept |
| 2026-12-01 | Unheard music accepted |
| 2026-12-01 | Glitch sounds out |
| 2026-12-01 | A few effects only where a moment deserves one; music bed with auto-duck |
| 2026-12-01 | Music heard from the first frame, never intrusive |
| 2026-12-01 | Visual size: the model picks supporting/key; code sizes and places from the event log |
| 2026-12-01 | Lowest edge 0.90 without captions; 9:16 first; stage = face slides left/right; centre tie-break |
| 2026-12-01 | Visuals on a top band (colour setting, default black), entering and leaving with slide/fade |
| 2026-12-01 | Silence trimming after the viewer pass: ≥ 0.8 s pauses, protected activity/items/slide changes, ≤ 20% removed; cuts picked after placement and mapped to output time (§12a) |
| 2026-12-01 | Trimming must be intelligent: pause roles from the words, real-audio edges, the speaker's rhythm kept; every cut carries the facecam punch effect (§12a) |
| 2026-12-01 | Trimming has no quotas: no 2.5 s spacing, no caps; any pause length; cut when it saves ≥ 0.3 s; slivers ≥ 0.5 s (§12a) |
| 2026-12-01 | Cut first: all other edits are designed on the trimmed timeline (§12a) |
| 2026-12-01 | One home for pictures: the band only; conflicts move the moment or leave the picture out, never place it elsewhere; the gate enforces it (§5e) |
| 2026-12-01 | C3 built: one home for pictures (the band, art ≥ 180 px below the 0.10 H safe top); a conflict moves the moment within the sentence or leaves the picture out; texts crop-safe; anti-flicker gap 2 s only; ≤ 3 pictures per 60 s at choice (§5e) |
| 2026-12-01 | C3b built: the band's edge clears a drawn mark or title completely or covers it completely, never cuts one in half; a mark it can do neither with blocks the moment (§5e) |
| 2026-12-01 | Band: accept a small ink tail under it; key visuals use the band too (~0.40 W); a text that repeats the picture may be dropped (§5e) |
| 2026-12-01 | Band details after the viewer pass: restraint (≥ 6 s apart, ≤ 3/min), no band at start/end, near slide changes, face moves or pointing; picture in place on its word (§5e) |
| 2026-12-01 | Queued: silence trimming that protects screen activity; energy moments as hints + music lift after peaks (§12) |
| 2026-12-01 | Proposal: Pexels B-roll, few short clips per minute, counts set by settings (§12c) |
| 2026-12-01 | Simulation may change the renderer freely; the real app + backend are built later from this file |
| 2026-12-01 | Trimming made effective: speech end = 30 dB under its last peak, clicks under 60 ms ignored, a part-protected pause is cut around the protection, room tone matched at every cut (§12a) |
| 2026-12-02 | Clef mood reaches the text call and the picture choice only as extra information, in its own section after the transcript, never inside it. The section says these are KNOWN moods heard in the voice, not spoken words, and that other moods may be present but are unknown. Listed: only moods whose control passed, only at moments whose score is clearly above the video's usual level (the `peaks()` rule) and at least 0.3; calm only as a sudden calm moment (stands out from the rest of the video, at least 0.5, and dropped where another listed mood shares the moment), worded "calmer than the rest of the video", as Clef window times in whole seconds. Every text and picture is still decided from the transcript (and the event log) and needs its reason there; a mood alone never adds one (§12e) |
| 2026-12-02 | Every feature has its own on/off switch (e.g. `apply_broll=true`, `mood_detection=false`); the app may decide each from many factors; settled during the real implementation (§13) |
| 2026-12-02 | B-roll concept confirmed by the owner: five measurable signals per chunk, count set by code as a maximum, no B-roll in the hook (3 s) or payoff (5 s), own small model call parallel to the effects call, face stays on screen, face moves win clashes, no match means skip (no generic fallback); see §12c and `NEXT_SESSION_HANDOFF_2.md` §2b |
| 2026-12-02 | Every Claude call gets max_tokens 64000 (an upper limit; thinking and answer share it, and 16000 cut off the Clef effects answer after ~15,500 thinking tokens). Non-streaming calls need a 600 s HTTP timeout; the real build should stream |
| 2026-12-02 | Effect variations: the server picks a variation each time it uses an effect, never the same variation of an effect twice in a row in one video, from a logged seed; the phone never chooses and renders the plan exactly; a missing param = the registry default (§13a) |
| 2026-12-02 | The phone's effect rendering (`app/.../aiedit/engine/`, `contract.json`) is built as the real implementation even during the simulation, because the simulation is judged by what the phone renders; production quality, unit tests, contract changes listed in §6 for the server mirror. The Python pipeline stays simulation |
| 2026-12-02 | Effect questions Q1-Q7 (E-cards): the cut punch stays instant (Q1); when only a zoom can fill a still stretch, the slow push fills it and it is logged (Q2); the drawing spotlight and the zoom blur transition count as zooms for the 8 s spacing, and a spotlight that serves a drawing is never the one dropped (Q3); the zoom blur's new picture arrives smaller and grows, `arrive_from` 0.85 (Q4); watching the render and the frame strip counts as the device tick (Q5); reframe left/right is built last, in the zoom family (Q6); arrows, circles and underlines are not built, because an automatic mark on the slide could clash with or copy the speaker's own ink (Q7) |
| 2026-12-02 | Face moves (rolling, moving) are the most prioritized effects in the edit (owner) |
| 2026-12-02 | Effects collection (owner, confirmed restatement; spec in `NEXT_SESSION_HANDOFF.md` §3): the reference Shorts are ideas, not a copy; only their transition effects are taken (no text effects, no B-roll here); all existing effects stay unless one looks like a visual duplicate; the model chooses the mix from the full list, each effect's best-use description is a hint, never a block; transitions may also break a long still stretch, not only cuts and slide changes; nothing at the very first moment (the thumbnail); a long still screen is never allowed. E3 paused halfway; E4 to be rewritten from this |
| 2026-12-02 | E2 variety: all zooms are one family, at least 8 s apart (end to start), never 3 of a kind in a row; the idle filler picks the family used least recently; when only a zoom fits a still stretch, the slow push fills it and it is logged (owner Q2); the drawing spotlight and the zoom blur transition count as zooms, and a spotlight that serves a drawing is never the one dropped (owner Q3) (§12f) |
| 2026-12-02 | E3 zoom blur transition (`tr_zoom_blur`, from the owner's reference Short): the old picture rushes toward the centre with a radial blur (0.15 s), at the slide change the new picture arrives blurred and smaller (0.85) and grows to full while the blur clears (0.25 s); 0.4 s in all; max 3 per video, 15 s apart; it snaps to a slide change; it counts as a zoom for the 8 s spacing (Q3); `arrive_from` is a variation the server alternates 0.85 / 1.15 (Q4, §13a); the owner ticks it after watching the render and the frame strip, so it is not yet in `DEVICE_PASSED_EFFECTS` (Q5) (§12f) |
| 2026-12-02 | Every zoom eases in slowly, moves fast in the middle and settles softly (in 0.4 s, hold ≥ 0.6 s, out 0.6 s); this replaces `ai-video-editing-spec.md:367` "No slow ease in out" for zooms. The cut punch stays an instant step (owner answer Q1) (§12f) |
| 2026-12-02 | Effects collection plan (`partho-simulated-1/build/effects-collection-20261202/PLAN_DRAFT.md`) is approved, with the decisions in the next rows (§12g, cards EC1–EC10) |
| 2026-12-02 | Still gaps are filled in the SAME model call: the prompt gives the maximum still time (4 s) and the full effect list with best-use hints, and the model fills every gap. No second model call, no code gap filler, no code fallback, no code look-alike or repetition guard; the model's answer is used as given. Code only rejects or adjusts what the phone cannot render or would draw wrong: an unknown id or one with no renderer; a length or params outside the registry limits (clamp, log); a face move that does not fit the crop; a spotlight without geometry; an item outside the video; a face move within `FACE_MOVE_CUT_GUARD_S` of a silence cut; a step-out, move-aside or spotlight stretched over the whole drawing. The "two effects within 1 s" drop in `enforce` is a taste rule and is removed from code under the switch `effect_collection` (the prompt already says it) |
| 2026-12-02 | Busy level: keep the 4 s still rule, with a held move counting only its first 2 s (about 19 effects in 70 s). The owner judges it on the render |
| 2026-12-02 | Instant reframe (`v_reframe`) is kept; the frame sheet (EC8) decides if it is too close to the crash zoom |
| 2026-12-02 | Face moves: the prompt wording is softened. Face moves are preferred when they fit and may be used at any calm moment, not only for drawings, but the mix must stay varied. Target after the re-test: face moves are about 25–35 % of the effects (not 41 %). This replaces the earlier "face moves are the most important tools / when two effects fit equally, take the face move" wording; face moves stay the first section of the menu |
| 2026-12-02 | Focus-in (`tr_focus_in`) joins the "zoom in" look-alike group (it is a scale change) |
| 2026-12-02 | Zoom blur (`tr_zoom_blur`, the paused E3) is finished as one of the new transitions (EC4). It may play anywhere; there is no slide-change snap |
| 2026-12-02 | Building the EC-cards: Sonnet 5.5, effort high, coding subagents only, no verifier agents (the main session verifies); one gradle command at a time; no commits in the simulation |
| 2026-12-02 | Owner (option A): a pause inside a drawing is a still stretch like any other; the effects prompt says so in one line; no code change to the gate. |
| 2026-12-02 | Owner (option A): under the effects collection only the face moves (step-out, move-aside) are stretched back to the drawing start; a spotlight keeps the model's start and is only extended to the drawing end (a stretch back to the drawing start moved an in-drawing spotlight away and left a pause inside the drawing still) |
| 2026-12-02 | Owner verdict on the effects frame sheet (EC8): all effects pass except Instant reframe (`v_reframe`), which is ELIMINATED. It is removed from `common.EC_DEFAULT_ON` (the menu is now 17 effects) and is not in `Capabilities.DEVICE_PASSED_EFFECTS`; its code, registry entry and tests stay. This replaces the earlier row "Instant reframe is kept". Slow push-in, Crash zoom and Spotlight are kept. Best ones, in the owner's words: face rolls across "the #1 GOAT of my app's unique effect"; "Face leads, then the slide takes over" awesome; zoom blur best; focus-in very good |
| 2026-12-02 | Owner on pace: "non-linear" means the speed varies, it is not uniform; "wavy" is the same kind of non-linear. "Do not do anything funky": no bounce, no overshoot, no springs, no extra pulses; only slow-fast-slow speed changes. Wanted for slide push, light-leak flash and face steps out; fade through black should be a faster flash style. Built as EC11 (phone, `pace` param) and EC12 (sim, code sets it, the model never sees it, switch `NONLINEAR_PACE`) (§13a) |
| 2026-12-02 | The first second of the video has no effect (the app picks the thumbnail there). It is now enforced in code (EC13, switch `FIRST_SECOND_GUARD`, default 1): an early video, transition or face-move item is moved to 1.00 s, or dropped if it would then be shorter than its minimum, and `check-layout.py` fails an effect before 1.00 s. Before this the rule was only a prompt sentence (§13) |
| 2026-12-02 | EC9 full runs (all switches on, phone render, sound) are done and the owner is satisfied ("Now I am satisfied"). Runs: `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/partho-simulated-1/runs/20261202-210713-01-48-48-PM-2026-12-02-Face-haiku` (newest recording), `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/partho-simulated-1/runs/20261202-214442-10-34-01-PM-2026-11-27-Face-haiku` (reference), `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/partho-simulated-1/runs/20261202-221001-02-20-13-PM-2026-11-28-Face-haiku` (third). Paper table on the real plans: no effect twice in a row, no look-group pair in a row, longest still gap 3.4-3.7 s, face-move share 22-29 %. Open items are listed in `NEXT_SESSION_HANDOFF.md` §5 |
| 2026-12-02 | C5 Pexels B-roll built (sim + phone, switch `APPLY_BROLL`) on the owner-confirmed concept of handoff 2b; reference run `runs/20261202-225917-10-34-01-PM-2026-11-27-Face-haiku` |
| 2026-12-02 | Simulation accepted by the owner with its known limitations ("not core issues, can be fixed after production"); next is the real implementation from `REAL_IMPLEMENTATION_HANDOFF.md` |
| 2026-12-02 | Band transition: slide (fade not used). This closes the open item in §11 |
| 2026-12-02 | C4 energy moments: left out of v1; resume only if the owner asks after production |
| 2026-12-02 | Clef is ON in v1. The free Cloudflare quota runs out for one day only and the owner can pay for more access; a failed Clef call still leaves that video edited without Clef |
| 2026-12-02 | Real implementation split: the server thinks (all model calls, Pexels/IconScout search, plan building, validation, registry), the phone renders (recorder facts, audio analysis for cuts, render, sound mix); the phone never holds API keys |
| 2026-12-02 | ALL media processing runs on the phone (owner: "all kinds of video processing will be in the user device"): audio analysis, video frames, image and clip trimming, clip cutting, encoding the clips Clef hears. The server only calls APIs (models, Clef, Pexels, IconScout) and returns the decision JSON (the plan). No ffmpeg or other media processing on the server |
| 2026-12-02 | Edit levels: Heavy = the simulation's edit. Basic and Standard are the same pipeline with some work split off and fewer effects (Basic few, Standard more, Heavy most). The exact split is set with the owner before the cards are written |
| 2026-12-02 | Not ported: Clef K3 stress, K4 pause roles, K5 opening/ending, K6 mix check (their controls failed, so in the sim they never change the output), C4 energy moments, and every sim "switch = 0, old behaviour" code path. A feature switch that is off means the feature is skipped |
| 2026-12-02 | Sound files live in the owner's Cloudflare R2. The main session uploads them from this PC with credentials the owner provides, as external work done before coding. The server and app docs know only that the files are in R2 (the base URL), never how they were uploaded |
| 2026-12-02 | Server code is never built or tested on this PC (it hangs). Verification runs end to end on the real phone (the owner gives the ip:port), like in the simulation |
| 2026-12-02 | Server git: one working branch `feat/ai-video-edit` with all the latest work (rebuilt from the newest code); old branches kept only as `archive/*-20261202` tags |
| 2026-12-03 | The existing AI edit burns the transcript (captions) into the output: the user's own subtitle style over the recording's words (`aiedit/flow/SubtitleCaptionPainter`, `engine/captions/CaptionPainter`, `AiEditRunner.painterFor`, with the caption band the request reserves). DO NOT TOUCH IT: the real implementation keeps this caption burning exactly as it works today, at EVERY edit level (Basic, Standard, Heavy), and no card changes it |
| 2026-12-03 | Edit levels (owner accepted this table): Basic = silence cuts, texts, music bed; no pictures, no sound effects, no B-roll; still limit 8 s. Standard (medium) = Basic + pictures (icons, animations) + sound effects; no B-roll; still limit 6 s. Heavy = the simulation's edit (everything, B-roll included), still limit 4 s (`IDLE_GAP_MAX_S`). Caption burning as today at every level. The still limit is the sim's own count dial: the effects call fills every still stretch longer than it |
| 2026-12-03 | How phone and server work together (owner): the edit is a sequence of steps synchronised between the phone and the server. The phone does every kind of processing (ffmpeg-style work, audio analysis, cutting audio and video, trimming pictures, cutting B-roll clips, render, sound mix, caption burning, every measurement). Whenever a step needs a decision that an LLM or another API makes, the phone calls a backend API for it, then goes on processing, then calls the server again if needed, and so on. The server makes the API calls in several layers and answers with JSON. This step-by-step flow (every round trip, what the phone sends, what the server answers) is planned in full before any coding |
| 2026-12-03 | The test server's address changes every time: ask the owner for it before each phone test |
| 2026-12-03 | Transcript (owner's design, kept): if the recording already has a transcript, the edit uses it; if not, the server transcribes the recording first (today's `TranscriptResolver` paths). The silence cuts then run on those words |
| 2026-12-03 | B-roll download (owner delegated the decision): a B-roll clip does NOT go through the overlay `AssetCache` (its 12 MB limit stays for icons and animations). The phone streams the chosen Pexels file (the variant the sim picks, exactly 1920 high, never 4K) into its cache folder with resume, refuses a file over 100 MB or one that would leave less than twice its size free on the phone, makes the sim's cut right away (`broll.py cut_plan`: the middle after 0.5 s edges, window + 0.3 s, slowed up to 1.25x, else looped, 1080x1920, 30 fps, no audio), keeps only the cut clip and deletes the original. A refused or failed download or cut skips that clip and is logged, the sim's own rule for a failed cut. This is how mobile editors handle stock media: cache, trim right away, keep only what the edit uses |
| 2026-12-03 | Captions and layout (owner): users cannot move the subtitles (they stay at the bottom, `SubtitleStyle.DEFAULT_POSITION_Y` 0.95; `RecordSettings.setSubtitlePositionY` exists but nothing in the app calls it). Texts stay above the face's top and pictures on the top band (§5e), so they never meet the subtitles. The port runs the layout exactly as the sim did (`captions=False`); no caption switch is added |
| 2026-12-03 | Sound library hosting (owner): bucket `nany-social`, object key = `ai-edit/assets/sounds/` + the manifest item's `file` (e.g. `ai-edit/assets/sounds/sfx/mixkit-sfx-1489-air-woosh.wav`); public URL = `AI_EDIT_SOUNDS_BASE_URL` (`https://cdn.nanybot.com`) + `/` + `r2_key`; public for now (signed URLs may come later). The exact sim files are uploaded (no conversion), every `keep` item (691 effects + 619 music). Each manifest item carries `r2_key`, `sha256` and `bytes`; `sounds/r2-upload-ledger.json` records every verified upload. Sound metadata (manifests, review decisions, `clef_tags.json`) lives as code files in the server repo, loaded at start (Q21 = a). Licence: the owner's responsibility |
| 2026-12-03 | Open questions S15 of the two guides (owner): Q13 = (b) B-roll cuts with MediaCodec H.264 capped at 8 Mbit/s; Q1, Q4-Q12, Q14-Q23, Q25-Q32 = the guides' suggestions as written there. Q2 = (a) Basic without Clef; Q3 = (b) Clef clips with MediaCodec H.264 360p / 15 fps; Q24 = (b) K6 final mix check not ported in v1. All 32 answered |
| 2026-12-03 | The owner OKs both guides as written, including every remaining marked suggestion (S6 API names and fields, Step 36 only the full mix as the final file, per-edit caches for pause labels and Clef answers, the app package names, the actions of D6.1-D6.22). Aspect ratios (owner): whatever edit happens on the phone (cuts, texts, pictures, effects, B-roll, sound mix, captions) happens for every aspect ratio the user selected in settings (several selected = the edit is made for all of them): one edit, rendered once per selected ratio (Q32 = a). No separate plan file: the two guides are the plan; next are the paired cards |
| 2026-12-03 | Zoom blur transition (`tr_zoom_blur`), owner: the time the blur is visible is halved (e.g. 0.2 s -> 0.1 s); the same peak blur and curve shape, compressed in time; the zoom movement, the item length and the change point stay as they are. Card TA2-15 |

## 12. Queued designs (owner, 2026-12-01). DESIGN, to build after V8–V11
### 12a. Silence trimming. BUILT (sim) through T5 (`SILENCE_TRIM_PLAN.md` T1–T5; refined after the viewer pass, 2026-12-01)
- **What gets cut:** a silence between words of ≥ 0.8 s (`SILENCE_MIN_S`), trimmed to 0.2 s each side
  (`SILENCE_KEEP_S`).
  - **Kept longer:**
    - after a question: 0.7 s in total;
    - at a sentence end: ≥ 0.5 s;
    - before the anchor word of an overlay or sound effect (the edit's marked moment): up to 1.0 s;
    - 0.6 s before the first word, and 1.2 s after the last.
- **Never cut:**
  - screen activity ±0.3 s (stroke, board, pulse);
  - 1.5 s after a slide change;
  - any edit item's visible or playing span;
  - inside a word.
- **Restraint:** cuts ≥ 2.5 s apart, ≤ 12 per minute, ≤ 20% of the source removed (longest pauses first), no
  kept piece under 0.5 s.
- **Feel:** hard cuts with the renderer's short audio crossfade; no sound on a cut; music runs continuously.
- **Where (owner, 2026-12-01, final): cut first.** The cuts are chosen from the audio, the transcript, the event log
  and the pause labels only. Word times and the event log are mapped to output time. Every later step (model
  calls, layout, band, face moves, sounds, music) works on that trimmed timeline. There is no protection for edit
  items (they come after), and face moves keep 0.3 s clear of a cut. The line below is superseded.
- ~~**Where:** changed from "runs first".~~
  - Decisions and layout stay in source time.
  - A code step picks the cuts after placement, then every time is mapped to output time (`plan.structure.cuts`,
    the phone's existing format; `OutputTimeline`).
  - It can be switched off, giving today's plan.
- **Not built:** keeping pauses with a smile or reaction (needs vision).
- **Intelligent trimming (owner, 2026-12-01; BUILT (sim), `SILENCE_TRIM_PLAN.md` T6–T12):**
  - **Hear the real audio:** speech and silence come from the audio, with this recording's own noise floor.
    - Short non-word sounds mid-sentence (fillers) go with the pause.
    - Cut edges snap to the quietest frame and keep the inhale before the next phrase.
    - No speech energy is ever removed.
    - **Safety pad:** at least 0.1 s kept between a cut and the real audio edge of speech on each side (0.2 s with transcript times only); a floor inside the role's keep.
  - **Every pause gets a role:** one small closed-list model call labels it `word_search | breath | sentence_end |
    topic_change | emphasis | question | list_beat | self_correction`. Code maps the label to the kept length
    (0.25 / not cut / 0.45 / 0.7 / 0.9 / 0.7 / 0.4 / 0.25 s), falling back to the punctuation rules.
  - **The speaker's rhythm:** kept = base + 10% of the excess, at most +0.3 s.
  - **Seamless cut point:** the cut window slides inside the pause to the best facecam frame match (pixel
    arithmetic, not vision). A cut is skipped when the screen outside the face changes across it.
  - **Every cut carries an effect (owner's rule):** the facecam punches *inside* the circle (1.00 ↔ 1.10,
    alternating, instant, held until the next cut). The circle's size and place are unchanged, so the layout is
    unaffected. No sound on a cut.
  - **No quotas (owner, 2026-12-01):** no minimum time between cuts, no per-minute cap, no share cap. Every pause
    is judged on its own, any length (1 s or 15 s).
    - A pause is cut when that saves ≥ 0.3 s beyond its role's keep; gaps ≥ 0.5 s are scanned.
    - The only spacing is ≥ 0.5 s of kept material between cuts (no slivers).
    - This supersedes the "Restraint" line above.
  - **Debate outcome (2026-12-01; BUILT (sim), `SILENCE_TRIM_PLAN.md` Part 4 / T17, `OVERLAY_SIZE_PLACEMENT_PLAN.md`
    V12–V15 amendments).** Owner-proposed designer–critic debate, two rounds. The full rules are in those plan
    sections.
    - **Audio:** a sliding 10 s percentile floor, a +6/+3 dB hysteresis, the speech edge at floor + 3 dB, and a
      transcript fallback when the floor is below −80 dBFS.
    - **Fillers:** removed only when the sound is steady and the neighbours' ASR confidence is known and ≥ 0.6.
    - **Labels:** no `breath` label, a ±3 s token context, `sentence_end` as the default.
    - **Rhythm:** `STYLE` from the audio pauses (≥ 8, otherwise 1.0); inhale ≤ 0.2 s at −6 dB.
    - **False starts:** ≥ 2 words repeated, an acoustic cut-off, off for reduplicating languages.
    - **Start and end:** the opener warm-up is cut (yes/no call); the end is ≤ the recording's end − 0.3 s.
    - **Cover:** the punch is always 1.00 ↔ 1.10.
    - **Music:** the lift only in pauses ≥ 1.8 s.
    - **Entrances:** ≥ 0.4 s from cuts.
    - **Screen never dead:** a final step fills any stretch over 4 s with a move.
    - **Band:**
      - the picture sits in the safe-top-to-B area, at least 180 px at 1080 W;
      - it never covers strokes from the last 6 s or a title being spoken.
    - **Later:**
      - a room-tone bed;
      - denoise and de-click;
      - the voice chain;
      - retakes;
      - speed ramps;
      - punch-ins for meaning;
      - beat sync;
      - a dissolve for an empty circle;
      - the punch anchored on the brightness centre;
      - an unprocessed analysis audio track in the app.
  - **Clean mechanics (supervisor, 2026-12-01; BUILT (sim) T13–T16):**
    - cuts are frame-aligned (lip sync);
    - a 30 ms audio crossfade at cuts (both edges are silent);
    - the music lifts only in output pauses ≥ 1.0 s (no pumping);
    - transcript words with no speech energy count as silence;
    - a false start (`self_correction` plus the same 1–4 words repeated) is cut together with its pause. This is the
      only removal of spoken words, it never touches an anchor word, and it is gate-checked.

- **Effective trimming (C1, 2026-12-01; BUILT (sim), `cuts.py`, `check-cuts.py`, `check-sound.py`).** Fixes found on the
  reference, where trimming had cut only the recording's tail:
  - **Speech end vs the room's echo:** the end of a speech stretch (where the 0.1 s pad is measured from) is where
    the level is `TAIL_DB` = 30 dB under that stretch's own last peak (never nearer the floor than +3 dB). Echo
    below that is not voice, so it no longer swallows a real pause.
  - **Clicks and lip smacks:** a non-word sound under `SOUND_MIN_MS` = 60 ms is neither a kept sound nor a block; a
    cut may take it. `check-cuts.py` allows it by name.
  - **A protection that touches part of a pause:** the pause is not blocked. For each start the window takes the
    longest end that clears every protection, kept sound and half-filler, so the cut slides clear of it.
  - **Quiet points:** the cut points are the quietest half of the allowed window, plus every point within
    `QUIET_ABS_DB` = 6 dB of the local floor (a flat room has no loud point to dodge). Frame snapping may leave a
    cut `GAIN_TOL_MS` = 40 ms under the 0.3 s gain.
  - **Room tone at the cut (T13):** the level 60 ms either side of a cut (leaving 35 ms around the cut point out)
    must differ by at most `ROOM_TONE_STEP_DB` = 6 dB, with a side under `ROOM_AUDIBLE_DB` = -55 dBFS counted as
    that level (inaudible beside speech, and the phone's AAC reshapes it). The picker stays 1 dB under the limit
    (`ROOM_TONE_MARGIN_DB`) and drops any window pair that fails; `check-cuts.py` measures it again on the source
    audio, plus that nothing louder than the voice before it minus `TAIL_DB` is removed. `check-sound.py` measures
    it on the phone's own plain render (the voice track only: a music bed swings more than any room); the click
    check stays on both the plain render and the full mix.
  - **Window starts slide too (C1 follow-up):** a protection or kept sound inside the allowed part of a pause also adds
    its end as a start point and its start as an end point, so a protection over the front of a pause lets the cut take
    the back part. The keep-rule ("would save X s, under 0.3 s") uses the audio-edge pause length and STYLE, with no
    tolerance; `GAIN_TOL_MS` is only for the frame snap of a window.
  - **Render measure (T13):** `cuts.py --measure <run>` (also run by `--sheet`, i.e. by `run-all.py` after the
    render) measures every jump cut on the phone's plain render (voice only): the room step (60 ms windows, 35 ms
    either side of the cut, a side under `ROOM_AUDIBLE_DB` counting as that level) and the click (the peak within
    ±10 ms against the larger peak of the two windows, at most `CLICK_OVER_DB` = 6 dB over). The numbers go into
    `cuts.json` and the `room step dB (source / render)` column of `cuts_table.md`; `check-cuts.py` re-measures them and
    fails on a violation or a missing number. The picker stays `ROOM_TONE_MARGIN_DB` = 3 dB under the limit: on the
    reference the source-audio step (-2.2 dB) came out -5.6 dB on the render (the phone's AAC encode moves quiet room
    tone). The clamp is `ROOM_AUDIBLE_DB` = -55 dBFS, not -60: at -60 the real render stepped -8 dB.
  - **Music opens audibly (C1 follow-up; `sound.py` `opening_start`):** the bed's first 0.5 s (after the 0.3 s de-click)
    must sit within `OPENING_MAX_DEFICIT_DB` = 3 dB of its own body. The start in the track is nudged forward in
    quarter beats to the best opening, measured on the audio; among the top tracks the first that passes is used. A
    pulsing track started between two beats had failed "music from the first frame".
  - **Result on the reference (`10-34-01-PM-2026-11-27-Face`):** 3 cuts, 1.39 s removed (67.97 -> 66.57 s):
    27.44-27.79 s `topic_change`, 37.61-38.04 s `word_search`, and the tail 67.35-67.97 s `video_end`. The pauses
    still kept are inside the 1.5 s after a slide change (28.50, 54.70, 56.14 s) or under the gain rule.
    Fillers stay in: the transcript carries no ASR confidence.
- **Audio lag and the C2 full render (2026-12-01; BUILT (sim); `AudioPath.java`, `sound.py`, `lagprobe.py`,
  `check-sound.py`, `cuts.py --lipsync`).**
  - **The audio was 46 ms late in every phone render (trimmed or not).** `AudioPath` decodes the source and re-encodes
    AAC; MediaMuxer writes no edit list for the encoder's priming, so every sound played 2048 samples late (46 ms at
    44.1 kHz), the same all through a render (`lag_probe`: +46 ms in every 8 s window). Fix in `AudioPath.Sink`:
    `CODEC_DELAY_FRAMES` = 2048 frames at the encoder's rate ("AAC-LC priming, measured on 24117RN76G with
    lag_probe.py") are dropped from the start of the mixed output PCM, after the mix bus is added (voice, music and
    effects shift together), and the same number of silent frames is appended before the end of stream, so the length is
    unchanged and a plan without cuts keeps its frame count (`AudioPathPrimingTest`). Cuts need nothing else: the shift
    is uniform. Measured after the fix on the phone: source -> `render_9x16.mp4` 0 ms in every 8 s window and in
    every kept piece (the whole value 2048 held; no re-measure was needed).
  - **The +5 ms in `sound.py`:** the final mix's `alimiter` (attack 5 ms) delays the signal by its look-ahead. Now
    `alimiter ... latency=1`; render -> `render_9x16_sound.mp4` 0 ms, source -> final mix 0 ms (was +51 ms).
    The stems were already at 0 ms.
  - **Gate:** `check-sound.py` cross-correlates the source recording's audio with the plain render's and the final
    mix's audio (`lagprobe.lag_ms`) and fails when |lag| > `LAG_MAX_MS` = 15 ms. A trimmed run uses its first kept
    piece only: 0 s to the first cut's output time minus 0.2 s (a piece under 2 s fails as unmeasurable); an
    untrimmed run uses the whole file. The old renders measure 46 ms and 51 ms and would fail.
  - **C1 decisions kept (2026-12-01):** `ROOM_AUDIBLE_DB` stays -55 dBFS (the music bed plays from the first frame
    10-16 dB under the voice, so room tone below -55 dBFS is masked; at -60 the render stepped -8 dB because the AAC
    encode reshapes quiet room tone). `ROOM_TONE_MARGIN_DB` 1 -> 3 (the source predicted -2.2 dB, the render
    showed -5.6 dB). After the lag fix the render's step is -2.3 dB at the first cut and +0.0 dB at the second, the same
    as the source's prediction: the earlier -5.6 / -0.8 dB had been measured on audio 46 ms late (misaligned
    windows), so the margin is now larger than the render needs; it stays 3.
  - **Lip sync (`cuts.py --lipsync`, `lipsync_sheet.png`):** for two jump cuts (the first and the last), a strip of
    the face (a frame every 40 ms over ±240 ms around the cut's output time) with the final audio's waveform of the same
    520 ms under it, one cell per frame. Checked on the reference: the face video against the source (face-region
    motion cross-correlation, per kept piece) and the audio against the source (`lagprobe`, per kept piece) both
    measure 0 ms, so each piece keeps the source's own mouth-to-voice sync on both sides of both cuts.
  - **Full run (new model calls) on the reference:** same 3 cuts (67.97 -> 66.57 s; the render is 66.64 s long against
    the untrimmed 67.76 s), all gates pass.

### 12b. Energy moments
- **Finding them (code):** voice energy peaks from the audio, where loudness or speaking rate is clearly above the
  speaker's own average.
- **Peaks are a hint, not a trigger:** they are passed to the moment and effect calls as facts. The model still
  decides from the meaning (a loud warning shouldn't get a celebratory hit).
- **Music:** it never rises under the loud words (the voice is king). Instead it gets a gentle lift (~+3 dB, a
  setting) in the pause right after a peak, then settles back.
- **Accent candidates:** a peak may carry an accent (camera punch-in, sound effect or visual), within the usual
  density caps.

### 12d. Clef-omni as an extra sense. DESIGN (owner, 2026-12-01; plan `CLEF_OMNI_PLAN.md`, cards K0–K6)
- **What:** a cheap decision model that hears and sees.
  - It answers only closed questions about what the app can't log: how something is said, what the face and body
    do, how a sound file sounds.
  - Its answers are hints and thresholds; code keeps all times and geometry.
  - If it fails, skip: the output is byte-identical to today's.
- **API:** the live schema in `CLEF_OMNI_PLAN.md`. The server's `clef.omni.client.ts` request shape is wrong (it gets
  a 400); fix it in the real port.
- **Probe (2026-12-01, reference):**
  - works: 10 s windows (gesture, hesitation, key point), stressed word with the transcript in `state`, one music
    track at a time (mood, fit as a bed);
  - fails: clips ≤ 2 s, and comparing several candidates in one call;
  - mood/energy are untested on varied speech (the owner will provide videos).
- **Rule:** every question family passes its control test before use.
- **Client, BUILT (sim) 2026-12-01 (K0): `partho-simulated-1/clef.py`, stdlib only.**
  - **Request:** `ask(state, questions, videos, audio, images)` posts `{model: "clef-omni", state, questions}` plus the
    media lists (data URLs; at most 2 videos, 4 audio, 4 images) to the live endpoint with a Bearer token from `env.txt`
    (never printed or written; HTTP errors print only the code and a short message). Timeout 90 s; one retry after
    2 s on 429, 5xx or a network error.
  - **Answers:** each is checked against its question type (noul in [0,1]; choice: the choice and every probability key
    are criteria; score: a number plus probabilities). An invalid answer is dropped; if none is valid the call is a
    failure and returns None.
  - **Cache:** key = sha256 of the media bytes, `state` and `questions`; per-run files in `<run>/clef/<key>.json`
    (library tags will use `sounds/clef_cache/`). A hit makes no call and costs $0. Failures are never cached.
  - **Skip switch:** `CLEF=0`, missing creds, or 3 failures in a row -> `ENABLED=False` for the rest of the run (logged
    once); every `ask` then returns None, so callers skip and the output is as without Clef.
  - **Media:** `proxy(src, t0, t1)` = 360p, 15 fps, crf 32, AAC mono 48k, at most 60 s and 16 MiB; `audio_excerpt()` =
    mono 22.05 kHz mp3 48k.
  - **Parallel:** `ask_many(jobs)`, 6 threads, results in job order, None for a failed job.
  - **Controls:** `control(family, qid, pos_jobs, neg_jobs, option, min_gap=0.25)` passes when mean(positive) -
    mean(negative) >= min_gap and appends a row to `<run>/clef_controls.md`; a missing answer fails.
  - **Usage:** `write_usage(run)` -> `clef_usage.json` (calls, cache_hits, failures, input_tokens, usd at $0.15 per
    million, seconds).
  - **Gate:** `python3 clef.py --selftest` (fake transport, no network) is in `run-all.py` gates (step 4e) and the
    render guide. `python3 clef.py --probe` makes one live 10 s call on the reference.
  - Consumers: K1 below (library tags), K2 (the video profile) and K3 (stressed words) and K4 (pause roles) and K5 (opening and ending fumbles) and K6 (the final mix check) further down.
- **Library tags (K1), BUILT (sim) 2026-12-01: `partho-simulated-1/clef_tags.py`; consumers in `sound.py`.**
  - **Once, offline, resumable:** each item is heard in its own call (never several in one), through `clef.ask_many`
    (6 in parallel) with the cache in `sounds/clef_cache/` (`clef.set_cache_dir`), so a re-run costs nothing. 1,136
    items (569 music tracks, 50 ambience beds, 517 effects), 158 s, 653k input tokens, $0.098 (about $0.0001 per
    item). Output: `sounds/clef_tags.json` = `{version, questions, families_off, items: {id: {kind, answers}}}` with the
    full answers (probabilities included); a failed file is absent; the manifests are untouched; usage in
    `sounds/clef_tags_usage.json`.
  - **What Clef hears:** music and ambience, a 20 s excerpt from `start_point(item, 60)` (a copy of
    `sound.start_point`; no energy curve, which is every ambience bed, = 25 % in; clamped so the excerpt fits), state
    "A background music clip." / "A background ambience or sound bed."; effects, from `lead_silence_ms` for
    min(audible length, 4 s), at least 0.5 s, state "A sound effect.".
    - Music and ambience: `mood` choice (calm, uplifting, sad, tense, energetic, playful), `bed` noul ("would work as a
      quiet, unobtrusive background bed under someone talking"), `energy` score (4 levels), `vocals` noul.
    - Effects: `character` choice (soft, neutral, harsh), `cartoonish` noul, `professional` noul ("would fit a
      professional talk or presentation video").
  - **Controls (`clef_tags.py --controls`, rows in `sounds/clef_controls.md`; one cached call):** the horror heartbeat bed
    < 0.5 (0.31, PASS) and `mixkit-music-959-it-s-just-you` bed >= 0.6 (0.66, PASS). `vocals` (step 0, 2026-12-01): the
    control no longer uses a Clef-picked track; independent ground truth instead: a 20 s excerpt of the reference speech
    (`recordings/10-34-01-PM-2026-11-27-Face/source.mp4`, 10-30 s) asked with the same `vocals` question and state "A
    background music clip." must be >= 0.5, and the calm bed's stored `vocals` < 0.5. Result: speech 0.07, bed 0.00, so the
    positive FAILED and `vocals` stays in `families_off` (Clef does not hear a talking voice as "singing or speech"; the
    VOCALS regex still excludes its two tracks). `professional` (step 0): converted to a percentile rank within the SFX
    library; mean rank of the effects a talk video uses (manifest `slot` whoosh, click, ding, pop; n=197) minus the comic
    and reaction ones (`slot` comedy, reaction; n=63) must be >= 0.25: 0.57 - 0.26 = 0.31, PASS. A failing family goes into
    `clef_tags.json` `families_off`, which `sound.py` honours.
  - **Music pick (`pick_music`):** with tags, tracks with `vocals` >= 0.5 (family on) or `bed` < 0.5 are left out
    before the energy loop; each is logged (`clef_tags.excluded_music`: id and why). If fewer than 5 tracks remain at
    full widening, the bed exclusions are put back (vocals stay out) and a note says so. In the ranking,
    value += 3 * P(mood) + 2 * bed, with P(mood) = Clef's probability for the Haiku mood mapped to its options
    (funny playful, exciting energetic, inspiring uplifting, warm/serious/calm/sacred calm, sad sad, tense/scary
    tense, wonder uplifting); a track without tags keeps today's score. The reason says "Clef hears it as <mood> (p),
    bed x". Of 569 tracks: 384 have bed < 0.5, 104 >= 0.6, 28 vocals >= 0.5.
  - **Effects pick (`pick_effects`):** a file whose `professional` is below the library's 25th percentile
    (`CLEF_PRO_PCT` = 25; relative only, no absolute 0.3; 0.05 here) is skipped while the `professional` family is on (noted
    once per file, logged in `clef_tags.excluded_sfx`); a `character` of soft or neutral adds +1 to the score. The
    question's absolute values run low (median 0.10), so only a relative cut-off works; the bottom is cartoon creatures,
    yawns, laughs, crowds and party horns. The cut-off is in `sounds.json` as `clef_tags.sfx_professional_min`.
  - **Off switch:** `CLEF=0`, or no `clef_tags.json`, gives `TAGS = {}` and exactly today's code path; `sounds.json`
    gets no `clef_tags` key. Proof (reference remix, seed kept): `sounds.json` from the pre-K1 code and from the new
    code with `CLEF=0` is identical (ignoring the `made` time and the run folder name), and the voice, effects and music
    stems are byte-identical.
- **Video profile (K2), BUILT (sim) 2026-12-01: `partho-simulated-1/clef_bank.json`, `clef_profile.py`; consumers in
  `sound.py`, `run.py`, `build-plan.py`; wiring in `run-all.py` (step 0b).**
  - **Question bank (`clef_bank.json`):** `{version, questions: [{id, stage, family, type, instructions, criteria?, base?,
    control, last_control}]}`; the loader is generic (`questions_for(stage)`; K3/K4 add their own stages). Window stage, 25
    questions: `energy` (score: flat/normal/lively/very high), `gesture`, `key_point`, `hesitant`, `looks_away`, `smile`,
    `laugh` (noul), and 18 moods, each ONE noul (never a mood `choice`, which is biased to calm): calm, funny, tense,
    heated, serious, sad, inspiring, excited, sarcastic, mocking, playful, surprised, curious, confident, angry,
    emotional, awkward, defensive. Each mood is its own family `mood:<name>`, controlled on its own; `base: true` marks
    calm, funny, tense (the base `mood` family, on when all three pass, gates the video-mood line of the music prompt).
  - **Profile (`clef_profile.py --run <run>`):** on the SOURCE, before any cut (`common.SOURCE_VIDEO`, `SOURCE_SUBTITLES`).
    Windows 10 s, hop 5 s, the last one `[dur-10, dur]` when it starts at least 1 s after the previous (a video under 10 s
    gets one window, under 6 s none). `state` = `{"transcript_with_times_in_clip": ["<t in window, 0.1>s <word>"]}` or
    "A clip from a talk video." when nobody speaks (`--video <mp4> --out <dir>`: no transcript, "A clip from a video.").
    The whole bank goes in ONE call per window (`clef.ask_many`, 6 in parallel). Clef off, or every window failing:
    nothing is written.
  - **Signals:** per question the value per window (noul, or score), the video's median and MAD,
    `z = (v - median) / max(MAD, 0.05)` per window, and per whole second the mean z and mean v of the covering windows. A
    **peak window** needs z >= 1.0 AND an absolute floor: v >= 0.15 for moods, v >= 0.5 for the other noul questions, score
    >= 1.5 for energy (on a flat video MAD sits at its 0.05 floor, so a 0.06-vs-0.01 wiggle must not read as a peak).
    Overlapping peak windows merge into spans. A mood is present in a window at v >= 0.15 (calm at 0.7); the **video's
    mood** = the moods present in >= 30 % of the windows, counting only moods whose own control passed (calm, funny, tense,
    excited, sarcastic, mocking, playful; every other mood is stored, not used), with calm only when nothing else
    qualifies, else "mixed". **Voice energy** = the criteria label nearest the median energy score.
  - **Outputs:** `clef_profile.json` (`windows` with `src_s`, `out_s`, answers; `signals` with median, MAD, z, peaks in
    source and output seconds, per-second arrays in both; `video_mood`, `voice_energy`, `families_on`, `families_off` with
    their reasons), `clef_profile.md` (a row per window, then per signal its top 3 windows and peaks, then the families),
    `clef_controls.md`, `clef_usage.json`. After the cuts, `clef_profile.py --map <run>` adds the output times through
    `timemap.for_run` (no `cuts.json`: output = source). `run-all.py`: step 0b right after the fetch, `--map` after the
    cuts step, `$CLEF_PROFILE` set for the later steps, the four files in `REBUILD_COPY` (a rebuild sets it again);
    `CLEF=0` writes nothing and leaves it unset.
  - **Controls (`clef_profile.py --controls`, run by every `--run`; answers cached in `build/clef-controls/cache`, so $0
    after the first time; profiles of the reference and the three clips in `build/clef-controls/<name>/`; each result in
    `last_control` of the bank):** gesture: reference window 55-65 s minus 45-55 s >= 0.3; hesitant: reference window
    20-30 s in its top 2; key_point: reference window 0-10 s in its top 2; energy: elbrPXE6xKw has the highest mean of
    the 4 videos; calm: the reference has the highest mean; funny: > 0.15 on XAVZr-nXIMw and elbrPXE6xKw, < 0.05 on the
    reference; tense: iCXQW_3Xayw has the highest mean; heated: elbrPXE6xKw has the highest mean; excited, sarcastic,
    mocking, playful: elbrPXE6xKw windows minus reference windows >= 0.25. looks_away, smile, laugh and the other moods:
    stored only ("no control yet", off). A failing family is off for the run, logged, never loosened.
  - **First results (2026-12-01):** PASS gesture (0.90 vs 0.27), hesitant (rank 1), energy (1.84 vs 1.82, a thin margin;
    accepted: used only for the music-prompt label and the idle order, where a mistake is harmless), calm, funny, tense,
    excited, sarcastic, mocking, playful. FAIL `key_point` (the opening window 0.59 is rank 3 behind 0.68 and 0.63): no
    within-video discrimination on the reference, so it is off; it was not reworded to fit. FAIL `mood:heated` (elbr
    0.15, but the narration's closing fight scores 0.17: Clef is right, the rule was wrong; the rule was not rewritten
    after seeing the numbers, so heated is off alone and stored only; nothing uses heated directly). `vocals` stays off
    (step 0).
  - **Consumers (hints only; only families that are on; no profile or `CLEF=0` = byte-identical prompts and plan):** the
    time base is the output timeline when silence trimming ran (`TRIM_INPUTS`), else the source's, rounded to 0.1 s.
    - `sound.py` `music_prompt`: after THE TALK, `HOW THE SPEAKER COMES ACROSS (heard and seen): <mood with shares>; voice
      energy: <label>.` (the energy part only when energy is on). The Haiku mood it then picks feeds K1's tag filter as
      before.
    - `sound.py` `moments_prompt`: `HOW THE SPEAKER COMES ACROSS` lines `- a-b s: <mood>` for the peaks of excited,
      sarcastic, mocking, playful that are on, plus "Sound follows this tone: ..."; the density caps are unchanged.
    - `run.py` (effects): pictures stay independent of Clef BY CONSTRUCTION. With a usable peak of key_point, gesture or a
      mood peak, a SECOND prompt = the same input + `SPEAKER MOMENTS (heard and seen; for facecam, transition or screen
      moves only, never a reason for an icon or animated clip)` is sent in parallel (two `common.ask` threads).
      **Merge, ADDITIVE (K3 step 0, 2026-12-01; replaces the K2 "wholesale replace", which dropped a plain-answer
      step-aside and spotlight on a drawing): Clef hints may only add, never remove.** Base = the plain answer's FULL list
      (pictures and non-pictures), unchanged. A candidate from the Clef answer is a non-picture item whose start lies inside
      a SPEAKER MOMENTS span +-0.5 s (the spans that were in the prompt, same time base) and with no plain item of the same
      effect_id starting within 1.0 s (when the Clef answer only changes the times of an item the plain one also has, the
      plain one stays). Candidates go in Clef-answer order and are added only if, against the base plus those already
      added: nothing else starts within `TOGETHER_S` (unless the pair is in `PAIRS_OK`), the per-id cap and cooldown hold,
      `MAX_TRANSITION_STYLES` holds, and it does not overlap an ACTIVITY span unless it is a facecam move. Every added and
      skipped candidate is logged with its reason in `effects.log` and written as a `clef_merge` block
      (`{added, skipped}`) beside `effects` in the saved merged JSON (run-variation reads only `effects`).
      `python3 run.py --merge-only <plain> <clef> <profile>` re-merges saved answers with no model call. Proof on the K2
      run's saved answers: all 9 plain items kept (f_step_aside + v_spotlight at 9.89 included), 0 added, 4 skipped (2 the
      same tr_whip as the plain answer, 1 tr_whip 27.67 and 1 f_step_aside 45.03-53.9 outside every span). The merged JSON
      is saved (tokens summed), the raw answers to `output-effects-<provider>-plain.txt` and `-clef.txt` (run-all copies
      them into the run), and `check()` runs on the merge. A failed second call keeps the plain answer. Text overlays
      (`run-textovertlay-suggets.py`), the picture choice and the band get no Clef line.
    - `build-plan.py` `fill_idle`: with the profile and energy on, the idle stretch with the LOWEST mean energy z over its
      span (output seconds) is filled first instead of the first one; stretches that cannot be filled are remembered so the
      loop cannot spin. No profile: the first stretch, exactly as before.
  - **Off-switch proof:** prompts (`run.py` INPUT; `sound.py` music and moments prompts of a run) with `CLEF=0` are `cmp`
    identical to the pre-K2 code (`backup/sim-code-K2-pre-20261201.tgz`); a `--from-decisions --no-render` rebuild with
    `CLEF=0` gives a `plan.json` identical to the pre-K2 code's except for the `session_id`, which holds the run folder's
    own timestamp, and identical `placement.json` and `build-log.txt`.

- **Stressed words (K3), BUILT (sim) 2026-12-01: `partho-simulated-1/clef_stress.py`; stage `stress` in `clef_bank.json`;
  consumers in `sound.py` and `build-plan.py`; wiring in `run-all.py` (step 0c, `--map` after the cuts, gate 4g).**
  - **Question (bank stage `stress`, family `stress`):** one `choice`, "Which word does the speaker stress the most with
    the voice?"; the bank stores the wording, `clef_stress.py` builds the options per clip.
  - **Clips (`--run <run>`, on the SOURCE before the cuts):** per sentence (a copy of `build-plan.sentences`) the span
    +-0.5 s, clamped to the video, widened symmetrically to at least 6 s (the other side takes the rest at 0 or the end); a
    sentence whose clip would pass 15 s is split at its biggest word gap, recursively; a part is its own clip. Options =
    the clip's words with more than 3 letters (punctuation stripped) and not in `STOP` (small list; "only" is NOT a stop
    word), key `w<k>`, label `"<word>" at <t - clip start, 0.1> s`; fewer than 2 options: no call. `state` =
    `{"transcript_with_times_in_clip": ["<t>s <word>", ...]}` (all the clip's words), a 360p proxy of the clip as the
    video, one call per clip through `clef.ask_many`. The top word is KEPT at p >= 0.4 and p >= 2 x the second.
  - **Files:** `clef_stress.json` `{version, family_on, controls, sentences: [{src_s, clip_s, text, top: {word, src_ms,
    out_ms, p, p2, second, kept}, probs}]}` and `clef_stress.md`; `--map <run>` adds `out_ms` through `timemap.for_run` (a
    word inside a removed span, a filler or false start, gets null and is never used). Its calls ADD to `clef_usage.json`
    (K2's counts stay); `CLEF=0`, Clef off or every call failing writes nothing. Both files are in `REBUILD_COPY`.
  - **Controls (every `--run`, rows in `clef_controls.md`, result in the bank's `last_control` with per-control `parts`):**
    the clip with "if you show your face" must have `face` as its top word with p >= 0.4, the clip with "only one core
    topic" a top word in {core, only, topic}; both must pass, else `family_on` is false and the consumers ignore the file
    (logged). A video without these sentences uses the last stored result. Never loosened.
  - **First result (reference, 2026-12-01): face FAIL, core PASS, so the family is OFF.** In the 4.26-14.5 s clip of the
    sentence the top word is "genuinely" 0.32 and "face" 0.13; "only" 0.52 in the core clip (PASS). The probe's 0.60 was
    a 0-10 s window where the face sentence is nearly all of the options; the same question on a window moved by 2, 3, 4,
    5 or 6 s gives face 0.39, 0.31, 0.20, 0.21, 0.19 (always among the top 3), so one choice over the many content words of
    a long clip dilutes the answer. Not tuned: no options, clip length or wording was changed after the result.
  - **Consumers (timing only; only with the file and `family_on`; otherwise byte-identical; never a text, a picture, V13,
    the band or a prompt):**
    - `sound.py place_moments`: a moment tied to no visual (`visual` none, or one over 1 s from its word) whose word has a
      kept stressed word starting within +-0.5 s (nearest) uses that word's start as its hit; a note "snapped to stressed
      word" with before and after goes to `sounds.json` notes. A moment tied to a visual keeps the visual's time.
    - `build-plan.py snap_to_stress` (after `fill_idle`): a `v_punch_in` or `v_push_in` starting within +-0.5 s of a kept
      word moves (start and end by the same amount) to start AT it, only when it stays in [0, duration], starts and ends
      `FACE_MOVE_CUT_GUARD_S` or more from a cut, keeps its registry cooldown to the others of its id, has no other item
      starting within `TOGETHER_S` (unless the pair is in `PAIRS_OK`), covers no picture or text it did not cover, and
      leaves no new idle stretch. Both outcomes are logged in `build-log.txt` ("stress: ..."). Cut punches and facecam
      moves never move. A file whose family is off logs one line, "ignored, its control failed".
  - **Proof:** `python3 clef_stress.py --selftest` (43 checks, no network; gate 4g). With `CLEF=0`: a `--from-decisions
    --no-render` rebuild of the K2 run, pre-K3 code vs new code, gives identical `placement.json`, `build-log.txt` and
    `pictures.json`, and a `plan.json` identical except `session_id`; a `--remix` of the K2 run's sound gives an identical
    `sounds.json` (ignoring `made` and the run folder's parent). The consumers were exercised on a scratch copy with the
    family forced on: a moment 0.5 s from "unknown" snapped to it (22.64 -> 23.14 s); a push-in 0.32 s from "focused" moved
    +0.32 s; a push-in 0.3 s from "trust" was not moved ("another item would start within 1 s"). That copy is not a result.
  - **Cost (reference run):** 13 calls, 18,697 tokens, $0.0028 for the stress step.
  - **Standing decision (owner's orchestrator, 2026-12-01): stress: unstable across clip framing (face 0.60 → 0.19 with a
    2–6 s shift); off.** The K3 code and gate stay as they are; the family stays OFF and nothing snaps to a stressed word.

- **Pause roles (K4), BUILT (sim) 2026-12-01: `partho-simulated-1/cuts.py` (`clef_pause_roles`, `clef_merge`, `clef_control`);
  stage `pause` in `clef_bank.json` (families `pause_role`, `pause_reaction`).**
  - **Questions (bank stage `pause`):** `role` choice "What is this pause?" (deliberate: pauses on purpose to let a point
    land; searching: hesitates, looking for the next word; breath: a normal breath between phrases; topic_change: moving on
    to a new point) and `reaction` noul "The speaker reacts visibly during the pause: a smile, a nod, a look or a gesture."
  - **Asking (`run()`, after the probe `find_pauses`):** for each inner pause of `CLEF_PAUSE_MIN_S` (0.5 s) or more, a clip
    = the pause +- `CLEF_CLIP_PAD_S` (3 s), clamped to the video, widened to at least `CLEF_CLIP_MIN_S` (6 s; the side with
    room takes the rest), at most 60 s (`clip_bounds`); `clef.proxy(video, a, b)`; `state` = `{"transcript_with_times_in_clip":
    ["<t in clip, 0.1>s <word>", ...], "pause": "the pause is from <a> s to <b> s in this clip"}`; all jobs through
    `clef.ask_many`; the calls ADD to the run's `clef_usage.json`. Each result is keyed by the pause's SOURCE span (edge0,
    edge1), never by its number. No video, `CLEF=0`, Clef off, or every call failing: `clef_roles` is None and `pick()`
    runs exactly as before.
  - **Merge (`pick(..., clef_roles=None)`, right after a row's label is set, never for start/end rows):** a row takes the
    Clef answer whose span covers at least 50 % of the row. With `pause_role` on: role `deliberate` p >= `CLEF_ROLE_P` (0.6)
    and the label not `question` / `topic_change` -> `emphasis`; role `searching` p >= 0.6 and the label `sentence_end` ->
    `word_search`; the label_source becomes `<source>+clef` and the keep is recomputed from `LABEL_KEEP_S` x the style.
    `reaction` >= 0.6 would keep the pause whole (the whole span added to the protections, reason "protected: a visible
    reaction"), but only with `pause_reaction` on: it has no control yet, so it is OFF (the answer is stored in `cuts.json`,
    logged "reaction: no control yet", never used).
  - **Files:** with roles asked, `cuts.json` gets `clef` (families, per-pause answers, controls, notes) and
    `clef_settings` (`CLEF_K4`, defined BELOW `SETTINGS` so `SETTINGS` and a `CLEF=0` `cuts.json` stay byte-identical), every
    answered row a `clef` block, and `cuts_table.md` a "Clef (role, p, reaction)" column plus notes; without them the table
    and `cuts.json` are byte-identical.
  - **Control (reference only; rows in `clef_controls.md`, result in the bank's `last_control` with `parts`):** the pauses at
    27.26 s and 28.50 s (matched by overlap, only on the reference recording) must each get `searching` >= 0.4 AND their mean
    `searching` must be above the mean over the other probed pauses; and, asked again with the clip shifted +1.5 s and -1.5 s
    (4 more calls), the top role must be the same in all three framings for both pauses, else "unstable across clip framing".
    Either fails: `pause_role` is off for the run (the roles are still written, no label changes). A video without those
    pauses uses the last stored result. Never loosened.
  - **First result (reference, 2026-12-01): searching FAIL, framing PASS, so `pause_role` is OFF.** Clef calls every one of the
    7 pauses of 0.5 s or more "breath" (0.41-0.57): `searching` 0.27 (27.26 s) and 0.28 (28.50 s), mean 0.28 against 0.21 over
    the other 5 pauses; the top role is `breath` in all three framings (stable, but not what the card wants). Not tuned: no
    wording, threshold or clip length was changed after the result. Nothing changes in the cuts; the Clef column shows the
    roles. Cost: 11 calls, about 16k tokens, $0.0024.
  - **Proof:** `cuts.py --selftest` (28 new K4 checks: None -> identical rows, deliberate 0.7 on sentence_end -> emphasis, on a
    question / topic_change unchanged, searching 0.7 on sentence_end -> word_search, thresholds, family off, span matching,
    reaction protection with the family forced on in a test only, clip bounds, the control and the framing check). With `CLEF=0`
    `cuts.py --run` on a scratch folder with the K3 run's cached Haiku answers: `cuts.json` and `cuts_table.md` `cmp` identical
    to the pre-K4 code (`backup/sim-code-K4-pre-20261201.tgz`).

- **Opening and ending fumbles (K5), BUILT (sim) 2026-12-02: `partho-simulated-1/cuts.py` (`clef_edges`, `clef_edge_bounds`,
  `clef_edge_state`, `clef_edge_controls`, `clef_edge_judge`, `clef_edge_decide`); stages `opening` and `ending` in `clef_bank.json`
  (families `opening_setup`, `ending_done`, `ending_facing`).**
  - **Questions (all noul):** opening `setup` "The speaker is not yet addressing the viewer: setting up, adjusting, looking at the
    phone or away."; ending `done` "The speaker has finished and is ending the recording: looking down, reaching towards the
    camera."; ending `facing` "After the last word, the speaker still looks at the viewer with a smile or a nod."
  - **Asking (`run()`, after the probe, BEFORE the warm-up call):** opening clip = 0 -> max(first spoken word + `CLEF_EDGE_PAD_S`
    (3 s), `CLEF_CLIP_MIN_S` (6 s)); ending clip = min(last word end - 3 s, duration - 6 s) -> the duration; both clamped to the video
    and 60 s, a video under 6 s or without words asks nothing; `clef.proxy` of the SOURCE, `clef.ask_many`; `state` =
    `{"position": "this is the start/end of the raw recording, before any editing", "transcript_with_times_in_clip": [...],
    "first_word"/"last_word": "...at <t> s in this clip"}`. The calls ADD to the run's `clef_usage.json` (`clef_stress.add_usage`
    now adds only the calls made since its last call in the same process, so K4 + K5 in one `cuts.py` do not count twice). No video,
    `CLEF=0`, Clef off, no words, or both calls failing: `clef_edges` is None and everything runs exactly as before.
  - **Use:** (1) `setup` >= `CLEF_SETUP_P` (0.7) with `opening_setup` on: the warm-up call gets one more line "FACT: The speaker looks like
    they are still setting up." (`warmup_prompt(first, setting_up)`; the text without the argument is unchanged, so the cached answer
    stays valid); the lead-in already keeps only `START_KEEP_S` before the first word. (2) `done` >= `CLEF_DONE_P` (0.7) with `ending_done`
    on: the tail after the last word is `END_DONE_KEEP_S` (0.4 s) instead of `END_KEEP_S` (1.2 s; `END_TRIM_S` still caps it), but only
    when the viewer guard allows it: with `ending_facing` on, `facing` must be < `CLEF_FACING_P` (0.6) (a closing smile or nod at the viewer
    is the best last frame, a reach for stop the worst; an unanswered `facing` keeps today's tail); with `ending_facing` off, `done`
    alone never shortens the ending (K5b, below). Everything is logged as "Clef edges" notes in `cuts_table.md`; `cuts.json` gets `clef_edges` (families, the three
    values, windows, notes, controls) and `clef_settings`.
  - **Constants:** `CLEF_K5` is defined BELOW `SETTINGS` (like `CLEF_K4`), so a `CLEF=0` `cuts.json` stays byte-identical.
  - **Controls (`clef_edge_controls`, run in a run of the reference or of `02-20-13-PM-2026-11-28-Face`; rows in `clef_controls.md`;
    result and detail in the bank's `last_control`; another video uses the stored result):** a family passes only when every positive
    is >= its threshold, every negative is < it, and the weakest positive is 0.25 above the strongest negative; no positive or no
    negative clip = FAIL (off, never loosened). Truth from the frames (checked by looking): `setup` negatives = the reference
    opening and the 02-20-13 opening (both look at the camera and speak from frame 0), NO positive exists, so `opening_setup`
    stays off; `done` positive = the 02-20-13 ending (the eyes drop in the last 0.7 s after the last word, no reach: the only
    candidate), negatives = the reference ending and the last 6 s of each of the 3 edited Shorts; `facing` positive = the reference
    ending (a smile at the camera at 66.85-67.7 s), negative = the 02-20-13 ending (eyes lowered, no smile or nod).
  - **First result (2026-12-02, reference run): all three families FAIL, so all are OFF and the cuts are unchanged.** setup: no
    positive; negatives 0.23 (reference) and 0.20 (02-20-13). done: positive 0.08 (02-20-13 ending) vs negatives 0.07 / 0.10 / 0.08 /
    0.08; the positive is far under 0.7 and the gap is -0.02. facing: positive 0.14 (reference ending, which has a real smile) vs
    negative 0.12: Clef gives every ending clip a near-zero `done` and `facing`. Not tuned. On the reference itself `setup` 0.23,
    `done` 0.07, `facing` 0.14: the end keeps END_KEEP_S as today. Cost of the K5 calls: 7 calls (the two reference clips of the controls are the run's own
    cached calls), about 8k tokens, about $0.0013.
  - **Proof:** `cuts.py --selftest` (K5 checks: None -> identical rows, the done/facing guard table, the end cut moves only when
    on, the setup fact line, windows, state, the control judge) and `clef_stress.py --selftest` (add_usage twice in one process). With
    `CLEF=0` `cuts.py --run` on a scratch folder with the K4 run's cached Haiku answers: `cuts.json` and `cuts_table.md` `cmp` identical
    to the pre-K5 code (`backup/sim-code-K5-pre-20261202.tgz`). The ON path (all families passing) was exercised once with a mocked
    `ask_many` (not committed): the control rows, the families and the tail decision flow as designed.
  - **K5b, BUILT (sim) 2026-12-02: the ending guard.** `cuts.py` `clef_edge_decide` uses `END_DONE_KEEP_S` only when `ending_done` is on AND done >= 0.7 AND `ending_facing` is on AND facing is answered and < 0.6; in every other case (including `ending_facing` off) the tail stays `END_KEEP_S`, so `done` alone never cuts a closing smile. Today nothing changes (all three K5 families are off); `--selftest` passes, and the K5 run's cached answers give the same `cuts.json` as the pre-K5b code (backup `backup/sim-code-K5b-pre-20261202.tgz`).
- **Final mix check (K6), BUILT (sim) 2026-12-02: `partho-simulated-1/clef_mix.py` (new), `sound.py` (mix fix), `run-all.py` (step 6a),
  `check-sound.py` (soft gate), `clef_bank.json` (stage `mix`).**
  - **What it asks:** after `sound.py`, 10 s windows with a 10 s hop over `render_9x16_sound.mp4` (the last ends at the end; a tail under
    6 s joins the window before it). Per window, in one call with the proxy of the window and its transcript: `music_loud` noul (the
    background music makes the speech harder to follow) and `sfx_jarring` noul (a sound effect sounds out of place or jarring).
  - **Self-control per run and per family (never loosened):** the window with the highest `music_loud` is remixed with its music +10 dB, and
    the window holding the loudest placed effect with that effect +10 dB, in a scratch folder (`sound.py --mix-fix <f> --scratch <dir>`: the
    run is only read), and Clef is asked again. A rise under 0.25 puts that family OFF for the run (logged in `clef_mix.json`, a row in
    `clef_controls.md`, `last_control` in `clef_bank.json`). No placed effect: `sfx_jarring` is OFF (nothing to control or drop).
  - **Action, only for a family that is ON, one retry:** `music_loud` >= 0.6 puts -2 dB on the music in that window, `sfx_jarring` >= 0.7
    drops the effect placed in it. The decisions are `<run>/mix_fix.json` `{"music_extra_db": [[t0, t1, dB]], "drop_effects": [file_id],
    "sfx_extra_db": {file_id: dB}}` (the last only for the control mixes). `sound.py` reads it: `duck_envelope(extra=...)` multiplies the gain in
    (0.3 s slides in and out; a boost is scaled down by its own size so the int16 envelope never clips, and `mix()` puts it back on the music
    volume), and `main()` drops the named effects AFTER the picks, so every other pick is what it was. Then `sound.py --remix` and one re-check
    of every window (`clef_mix_table.md` shows before and after; the previous video is kept as `render_9x16_sound_before-mixcheck.mp4`).
  - **Off means absent:** with no `mix_fix.json` (or `CLEF=0`, which ignores it) `sound.py --remix` gives byte-identical videos, stems and
    `sounds.json` (apart from its `made` stamp). `run-all.py` deletes a stale `mix_fix.json` before every sound step and skips the check when
    Clef is off or fails.
  - **Soft gate:** `check-sound.py` prints the per-window table as `note` lines and windows over a threshold, the changes and any family that
    is OFF as `WARN` lines; never a fail. Gate: `python3 clef_mix.py --selftest` (windows, controls, the fix plan, the gain curve, the
    table, the bank), step 4h of `run-all.py`.
  - **First result (2026-12-02, reference, run `runs/20261202-054040-10-34-01-PM-2026-11-27-Face-haiku-K6`, a remix of the K4 run): both
    controls FAILED, so both families are OFF and the mix is unchanged.** music_loud: real 0.19 in 50-60 s, +10 dB 0.39, rise +0.19 (needs
    0.25). sfx_jarring: real 0.06 in 30-40 s (the "Home standard ding dong"), +10 dB 0.13, rise +0.08. Clef hears the real mix as fine in
    every window (music_loud 0.07-0.19, sfx_jarring 0.03-0.08). The +10 dB mixes were measured to be +10.00 dB (music) and +10.0 dB (effect)
    over the real stems, so the mix side of the control is right. Not tuned. Cost: 9 calls, about 17k tokens, about $0.0026.
  - **Proof:** `cmp` of the new `sound.py --remix` with `CLEF=0` against the pre-K6 `sound.py` (`backup/sim-code-K6-pre-20261202.tgz`) on a copy
    of the run: all three videos, the four stems, `duck.wav` and `mix.ffgraph` identical, `sounds.json` identical but `made`; with
    `CLEF=0` an existing `mix_fix.json` is ignored (same stems). The action path was exercised once in a scratch copy with forced controls and
    thresholds (not committed): -2 dB measured at exactly -2.00 dB in its window and 0 elsewhere, the effect dropped, the re-check and table written.

### 12c. B-roll stock clips from Pexels (owner proposal, 2026-12-01; build later)
**Source of the mechanism:** copied from the owner's earlier pipeline,
`github.com/partho5/faceless-cinematic-video-production-pipeline`:
- `planning/07-build-readiness.md` (Pexels section);
- `planning/04-json-schema.md`;
- `src/vp/pipeline/script_gen.py` (prompt fields);
- `src/vp/pipeline/pexels.py` (search and pick).

The search and decision steps are kept as they are there. Only how the clip is shown is adapted to talking-head
videos.

**Counts (settings):**
- `BROLL_LONG_VIDEO_S` = 180 (from this length on, the long-video values apply);
- `BROLL_PER_MIN` = 1 short / 2 long;
- `BROLL_CLIP_S` = 2–4 short / 3–6 long;
- `BROLL_GAP_MIN_S` = 15.

**Step 1: LLM decision (one call, closed shape).** For each moment that deserves B-roll, the model emits:
- `time`: the anchor (word-snapped by code);
- `clip_query_primary`: a concrete, visual, stock-searchable phrase for what the viewer should *see*, in English
  (the earlier pipeline's example: "shadow figure observing watching dark");
- `clip_query_backup`: a broader alternative (example: "silhouette behind glass");
- `why`: how it ties to what the speaker means;
- for a rapid enumeration, a montage `montage_clips: [{query, duration}]` instead of one clip.

Rules for this call:
- Restraint: most moments get none.
- B-roll only where a concrete image helps (an example, a story, a place or object), never on abstract claims.
- No ms, no clip ids.

**Step 2: search (code, `pexels.py` `_resolve`).** Try in order and stop at the first usable result:
1. `clip_query_primary`;
2. `clip_query_backup`;
3. a generic mood term from the moment's role (the earlier pipeline's `_GENERIC_BY_BEAT`, re-made for our roles as a
   settings table).

If all three fail, skip the moment and log it. The earlier pipeline's procedural texture filler is not used: these
videos have real content.

**Step 3: pick the clip (code, `_search_pexels`).** First match wins; there is no LLM pick among the results.
- Call the Pexels video search with `query`, orientation (portrait for 9:16, landscape for 16:9), `size=large`,
  `per_page=15`.
- Walk the results in order. Skip a video when:
  - it has the wrong orientation;
  - it is below the output resolution (≥ 1080×1920 for portrait);
  - its id was already used in this video.
- Prefer a duration ≥ the moment's length.
- Take the highest-resolution file variant ≤ the output height.
- Cache the download on disk by Pexels id.

**Step 4: cut (code).**
- Trim to the moment's length, plus ~150 ms handles for the transition.
- Take the clip's mid-section, skipping its first and last 0.5 s (fades, branding).
- If the clip is shorter than needed: slow-motion stretch up to 1.25×, or loop with a subtle crossfade.
- Montage: fetch and trim each `{query, duration}` on its own, then join them.

**Variety and logging:**
- No Pexels id is reused within a video. Aim for variety across face, texture, environment, object and slow-mo.
- Log the source ids. Pexels needs no attribution; check the current terms before the real build.

**How it shows (adapted to our videos):**
- A full-frame cutaway while the voice continues. This fits §5b's rule that the face leaves only for something worth
  looking at.
- A short cut or fade in and out.
- No clip audio; the music bed is unchanged.

**When it's not allowed:** never during a drawing in progress, while the board shows, or within 1.5 s after a
slide change. It counts toward the density caps.

**Owner-confirmed concept, 2026-12-02 (supersedes the text above where it differs; full wording in `NEXT_SESSION_HANDOFF_2.md` §2b):**
- B-roll is chosen by five measurable signals per 8–12 s chunk (visual repetition, abstract against concrete, emotion drop,
  novelty drop, pace drop), each scored 1–10, chunk score = their average, below 5 means `needs_broll`. The model also
  returns which signal dropped, why, and a 3–4 word English visual description (plus a broader backup).
- The maximum count is set by code: 1 up to a minute; over a minute 1–2 per minute (default about 1.5, rounded, at least 1).
  It is a maximum, never a target; the model may return 0.
- Never in the hook (first 3 s) or the payoff (last 5 s), output time. Less than about 6 s of middle: none.
- Its own small model call, parallel to the effects call; it sees only the transcript, the allowed chunks, the maximum and a
  short code-made fact line per chunk (screen changes, drawing, face moves); the effects call never mentions B-roll.
- The face stays on screen (face circle over the clip; fallback: the existing small-face layout). A face move wins over a clip;
  other effects, texts and pictures under a clip are removed.
- No match: primary search, then backup search, else skip and log; the generic mood-term fallback is removed; no LLM pick.
- Abstract claims are now a reason for B-roll (old rule "never on abstract claims" is replaced); the long-video threshold
  is 1 minute (old 180 s).

**BUILT (sim + phone), C5 design (2026-12-02):** phone: the `b_roll` effect (§6 rows) with a second decoder; sim: `broll.py` (chunks of 8-12 s in the middle, its own model call with code-made fact lines, Pexels search `show` then `show_backup`, cut with ffmpeg to `<run>/broll/broll_<n>.mp4`), `build-plan.py place_broll` (anchor snapped to its word, start = word - LEAD_S to the sentence end held to 2-4 s; rejected on a face move, drawing, board, 1.5 s after a slide change, first 3 s, last 5 s or less than 15 s from another clip; every video, transition, text and picture item under a clip is dropped and logged; `broll_placed.md`), `check-layout.py` gate 13, switch `APPLY_BROLL` (§13). The next-best chunk has no clip of its own, so a rejected clip is skipped. Maximum count rounds half up.

### 12e. Known mood as extra information for texts and pictures (owner, 2026-12-02). DESIGN (card K7, after K5/K6)
- **What decides a text:** the text call decides every text from the transcript and the event log, exactly as today:
  whether there is a text, its words, its time and its place. Every text must have its reason in the transcript.
- **What the mood is:** extra information only. Clef's mood is given to the text call in its own section, clearly
  separate from the transcript. The model may take it into account when it writes a text that the transcript already
  gives a reason for. A mood alone never creates a text.
- **Never inside the transcript (owner):** the mood is never written into the transcript block, because a model may
  then take it for part of what was said. It goes in its own section, placed after the transcript.
- **Which moods may be listed:** only moods whose quality control passed (today: funny, tense, excited, sarcastic,
  mocking, playful).
- **Calm** (owner, 2026-12-02): calm is the normal state, so a video that is calm all
  through is never listed. Only a SUDDEN calm moment counts, judged by comparison with the rest of the same video, not
  by a fixed high score. It is listed when it stands out by the same rule as the other moods (see below), its calm
  score is at least 0.5 (calm often scores high), and no other listed mood shares that moment (then only the other
  mood is shown). The line reads "<a>–<b> s: calmer than the rest of the video".
- **"Stands out" (the `peaks()` rule, the same for every mood):** take the mood's scores for all the 10 s pieces of the
  video; find the middle score (median) and the usual distance of the scores from it (median absolute deviation,
  counted as at least 0.05); a piece stands out when it is at least one usual distance above the middle (z ≥ 1).
  Example: the reference's calm is 0.76–0.86 everywhere (middle 0.83), so its highest piece is only 0.8 usual distances above and
  nothing stands out; the bear Short's calm piece at 0.52 (middle 0.25, usual distance 0.10) is 2.7 usual distances above.
- **Which moments are listed:** a moment is listed only when both of these hold:
  - its mood score is clearly above this video's usual level for that mood, and above the fixed minimum (the
    `clef_profile.peaks()` rule);
  - its mood score is at least 0.3 (owner, 2026-12-02). On the 4 test videos, true moods scored 0.36–0.63 (the owner confirmed the bear Short's ending is
    playful at 0.41) and clearly wrong scores 0.22 or lower. Re-check on new clips.

  Nothing else is listed. When no moment passes, the section is left out.
- **"Known", not "the only" mood (owner):** the section says that these moods are KNOWN, heard in the voice, and are not
  spoken words. It also says that only the clear ones are listed and that other moods may be present but are unknown, so
  the model does not think a listed mood is the only one.
- **Times:** the real Clef window ranges. Clef hears 10 s pieces, one starting every 5 s. Neighbouring pieces with
  the same listed mood are merged (e.g. 20–30 s and 25–35 s give 20–35 s). Times are shown in whole seconds, on the
  same timeline as the transcript in the prompt, never as finer times than Clef heard.
- **One example of how the section could look** (the wording is a rough idea, to be refined, owner):
  ```
  TRANSCRIPT (times in seconds):
  ...

  KNOWN MOOD (heard in the voice, not spoken words; only the clear ones are listed, other moods may be present but are unknown):
  20–30 s: excited
  ```
  The model is also told never to copy a mood line into `script_reference`.
- **Pictures** (icons and animated clips, chosen in the effects call; default rule, the owner did not decide otherwise):
  the same rule as texts. The mood is extra information in its own section, after the transcript. A picture still needs
  its reason in the transcript. A mood alone never adds a picture.
- **Switch:** like every feature, this has its own on/off switch (§13).
- **BUILT (sim) 2026-12-02 (card K7): `partho-simulated-1/clef_profile.py` (`KNOWN_MOOD_MIN` = 0.3, `KNOWN_CALM_MIN` = 0.5, `known_mood_lines`, `known_mood_section`, selftest cases),
  `run-textovertlay-suggets.py` (`mood_block`), `run.py` (`mood_section`, `clef_prompt`, `transcript_line`, `anchor_in_line`, `merge_effects(..., pictures)`).**
  - **Switch:** env `CLEF_MOOD_TO_TEXT` (1 on, 0 off; default 1 in the sim). Off, `CLEF=0`, no profile, or no clear moment: no section, both prompts byte-identical to before.
  - **Lines:** every usable mood (its control passed); a window counts when it is a `peaks()` peak (z >= 1.0, value >= 0.15) AND its value is >= 0.3 (`KNOWN_MOOD_MIN`); times = the
    window's `src_s`, or `out_s` when `TRIM_INPUTS` is set; overlapping windows of one mood merged (`merge_spans`); whole seconds; one line `<a>–<b> s: <mood>` per span in time order; no scores.
    **Calm** (owner, 2026-12-02) only as a sudden calm moment: calm must be `usable()` like the others, a `peaks()` peak (z >= 1 against the video's own median/MAD), value >= 0.5 (`KNOWN_CALM_MIN`), and
    a calm window that overlaps any listed mood's span is dropped (the other mood stays); its line is `<a>–<b> s: calmer than the rest of the video`; times, merge and rounding as for the moods.
    window's `src_s`, or `out_s` when `TRIM_INPUTS` is set; overlapping windows of one mood merged (`merge_spans`); whole seconds; one line `<a>–<b> s: <mood>` per span in time order; no scores.
  - **Text prompt:** the section is in INPUT directly after the TRANSCRIPT block, before BUSY, one blank line each side. **Picture choice:** the Clef-hinted prompt gets the same section
    directly after its TRANSCRIPT block (before ACTIVITY); SPEAKER MOMENTS stays before OUTPUT FORMAT. The text reads: `KNOWN MOOD (heard in the voice, not spoken words; only the
    clear ones are listed, other moods may be present but are unknown):`, the lines, then `Each <text | icon or animated clip> still needs its reason in the TRANSCRIPT; a mood alone is never a
    reason. Never copy a line of this section into script_reference.` (the noun is the only difference between the two prompts).
  - **Pictures:** the Clef effects call (owner-approved, 2026-12-02) also runs when only a KNOWN MOOD section exists (no SPEAKER MOMENTS); when neither exists there is no extra call and the prompt is byte-identical to today's. `merge_effects` keeps dropping the Clef answer's pictures, unless the prompt carried the
    section: then such a picture is added when its `script_reference` is a real transcript line (with or without the `sN [a-b]:` prefix), its `anchor` is in that line, it has a `visual`, and it passes the
    same checks as other added items (1 s apart, cap, cooldown, ACTIVITY) and the picture checks (length, no picture overlap, no NO PICTURE start, max per minute). Without the section: as today.
  - **Reference:** its only mood peak is sarcastic 0–10 s at 0.22, so the section is absent and the prompts are unchanged (`cmp`, switch on and off, `CLEF=0`, no profile; `run.py --merge-only` on the K6 answers identical).
  - **Control clips** (`build/clef-controls/known_mood_lines.md`; their profiles carry no control status, so the reference's `families_on` was used): elbrPXE6xKw mocking 10–20, sarcastic 10–20, excited 13–23 s;
    XAVZr-nXIMw playful 0–10 s (its calm 0–10 s, 0.59, is dropped: playful is listed there); iCXQW_3Xayw tense 0–10 and 20–30 s, playful 45–55 s, excited 45–59 s (its calm 15–25 s, 0.52, is dropped: the tense 20–30 s span overlaps it; calm 20–30 s, 0.49, is under 0.5). The reference has no calm peak (flat 0.76–0.86).

## 11. Open
- On-screen text language: **the speaker's language** (default). Search words are always English.
- Captions (`c_*` family): **out of this pipeline** (default).
- Text colour palette: A paper card / B dark glass / C one brand colour (old handoff, in backup/old-handoffs-20261201/).
- Mixkit licence for serving to app users.

### 12f. Effects: smooth zooms, variety, new effects (owner, 2026-12-02; cards E1–E4)
**E4 ("more effects from the list") is SUPERSEDED by §12g (2026-12-02); E3 (zoom blur) is continued as EC4 (§12g).** E1 and E2 below stay as built; the parts of E2 that fill gaps and space zooms are switched off under `effect_collection` (§12g).

The owner's words (2026-12-02): "in that video, look around 3 second. sudden zoom in and zoom out, and this happens a
lot of times across the video. First, of all, this animation effect should be more smooth and not uniform. But
exponential appearing disappearing." Meaning: every zoom starts slowly, moves fast in the middle, settles gently; the
way back out is even softer; no frame-to-frame jump. Until now every zoom used fast-out curves (the punch-in reached
1.15x in about 2 frames, held 0.17 s and snapped back), from the old spec rule "fast out curves ... No slow ease in out".

**E1 Smooth zoom curve. BUILT (sim + phone code) 2026-12-02; switch `smooth_zoom` (§13), sim env `SMOOTH_ZOOM`, default 1.**
- **Owner answers:** Q1 the cut punch stays an instant step (`CutPunch.java` untouched). For the next cards: Q2 the filler
  uses a slow push, Q3 spotlight and zoom blur count as zooms (E2), Q4 `arrive_from` 0.85 (E3).
- **Phone (`app/.../aiedit/engine/effects/`):**
  - `ZoomCurve.java`: `IN_MS` 400, `HOLD_MIN_MS` 600, `OUT_MS` 600, `PUNCH_MIN_MS` 1600, `PUNCH_MAX_MS` 2500,
    `PUSH_IN_SHARE` 0.7; `smooth(item)` = param `curve` is `"smooth"`; `strength(t, start, end, inMs, outMs)` = 0 outside,
    `Ease.inOutCubic` rise over `inMs`, 1 held, `inOutCubic` fall over the last `outMs`; when `inMs + outMs` is longer than the
    span both shrink in proportion. `Ease` is untouched (its comment now says zooms use `ZoomCurve`).
  - Each of `PunchIn`, `AltCrop`, `PushIn`, `VSpotlight`, `FaceHero` picks the smooth branch once, in its constructor. An item
    without `curve` takes exactly the old code path. Punch-in: duration held to [1600, 2500] ms (not `beat_ms`). Alt crop: in
    400 / out 600, `switch_ms` and `ease` ignored. Push-in: in over 70 % of the item, out over the rest, at least 600 ms.
    Spotlight: 400 / 600, the dim follows the same strength. Hero: 400 / 600, the grow and the shrink on the same curve.
    Not touched: `CutPunch`, `Whip`, step aside, dodge, roll, `FaceMove`.
  - Tests: `ZoomCurvePinTest` (+ `ZoomCurvePinData`) pins today's values of the five effects for items without `curve`
    (recorded from the code BEFORE the change, every 40 ms, tolerance 1e-9); `ZoomCurveTest` (strength 0 / 0.5 / 1 at
    0 / 200 / 400 ms; the first two and last two 40 ms steps of the rise < 5 % together; no 40 ms step above 26 % on the item's
    own 40 ms grid; the way out's largest step below the way in's; a smooth punch holds >= 600 ms; the Java constants equal
    `speed.zoom_curve` and `smooth_duration_ms`). The existing effect tests pass without edits.
  - Note for the port: off the item's grid, one 40 ms window across the middle of the rise can reach 27.1 % (a 33 ms frame 25 %).
- **Sim (`partho-simulated-1/`), only with `SMOOTH_ZOOM=1`:**
  - `common.SMOOTH_ZOOM` (read once). `run.py` `limits()` shows `smooth_duration_ms` as the lengths for the three ids, so the
    model picks lengths the phone keeps (the effects prompt with the switch off is byte-identical to before). `run-variation.py`
    `CODE_OWNED` gains `curve`.
  - `build-plan.py` step 1: the five ids get `curve: smooth`; for punch / alt crop / push-in `smooth_length()` sets the length
    inside `smooth_duration_ms` keeping the start (a 0.3 s punch becomes 1.6 s), stretching only up to 0.2 s before the next
    camera, facecam, transition, time or layout item (`v_`, `f_`, `tr_`, `t_`, `y_`) or the video end; less than the minimum
    left = `smooth zoom: no room before <item>`, the zoom is dropped and the filler may fill the stretch. The registry's
    `min/max_duration_ms` clamp does not apply to these ids (the smooth range does).
  - Idle filler: `FILL_MS` = alt crop 2000, push-in 2500, punch 1600 and `curve: smooth`; `fill_lengths()` tries the preferred
    length first, then the contract's smallest smooth length (a slow zoom needs room, a shorter one still keeps the screen
    alive); `fill_starts()` adds starts snug against a text, a picture or the stretch's ends after the 250 ms grid (a 2 s
    push fitted a 2.2 s gap only that way). `FILL_MOVES` unchanged (E2 changes it).
  - `layout.is_zoom()`: a smooth `v_alt_crop` counts as a zoom for the layout (it holds zoomed >= 0.6 s), using its own centre
    `center_x` / `center_y`; a snap crop never did and still does not.
  - **Pictures keep priority:** `build-plan.py` builds once with the smooth zoom off (the reference), then with it on; a picture
    the reference places and the smooth build leaves out gets the nearest stretched zoom shortened to its minimum, then dropped
    (one step per build, up to 12 builds), logged in `build-log.txt`. The picture never yields. `smooth_zoom.json` (run folder,
    smooth builds only) lists every smooth zoom and the placed-picture counts with the switch on and off.
  - Cooldowns (`cooldown_ms`) count from the model's length; a stretched zoom's end to the next same-id start can be shorter than
    the cooldown. The phone enforces no cooldown; the server port must decide whether to count it from the stretched end.
- **Off proof (switch 0):** against the pre-card code (`backup/sim-code-E1-pre-20261202.tgz`, unpacked in a scratch folder) on the
  K7b baseline decisions: `plan.json` identical except `session_id`; `placement.json`, `build-log.txt`, `pictures.json` and the
  effects prompt text `cmp`-identical.
- **Reference run (decisions of the K7b run, no render):** the punch 2.73 s is 1.6 s (400 / 600 / 600), the push-in filler 7.67-9.67 s,
  alt crops 2 s, push-in 2.5 s, spotlights 400 / 600; 10 zooms on and off; pictures placed 2 of 3 on and off (the third is left
  out by the 5 s rule).
- **Phone render and frame strips:** pending until the phone is reachable (see tasks.md Progress).

**E2 Variety: zooms are one family. BUILT (sim) 2026-12-02; switch `effect_variety` (§13), sim env `EFFECT_VARIETY`, default 1.**
- **Why (owner):** "Why this effect repeats too much? Why not other effects? What causes this?" A skilled editor varies the moves;
  look-alike zooms are the same trick to the viewer, whoever added them. Causes found: the idle filler placed 6 of the 9 whole-frame
  zooms in the K7b run (three crops in a row at 16.1, 20.1, 25.6 s); texts dropped leave more still time to fill; the model's SCREEN MOVE
  menu is only zooms; count and spacing limits applied per effect id, so each look-alike had its own budget.
- **Owner answers:** Q2 when only a zoom can fill a still stretch, the gentle slow push (`v_push_in`) fills it and it is logged (the
  screen never goes dead); Q3 the drawing spotlight (`v_spotlight`) and the zoom blur transition (`tr_zoom_blur`) count as zooms, and a
  spotlight that serves a drawing is never the one dropped (the other zoom yields).
- **`variety.py` (pure, no network, no import of `run.py`/`build-plan.py`; layers read from `contract.json`):** `ZOOM_FAMILY` =
  `v_punch_in, v_push_in, v_alt_crop, v_spotlight, v_pull_out, tr_zoom_blur`; `family(eid)` = `zoom` | `facecam` | `transition` |
  `camera` (other `video`-layer ids) | None (texts, captions, pictures, the cut punch, unknown: not marks); a mark is `(id, start s,
  end s)`, adapters `from_decision` / `from_item`; `ZOOM_GAP_S` 8 (one zoom's end to the next zoom's start), `RUN_MAX` 2 (never 3
  marks of one family in start-time order); `check(marks)` (violation strings naming both items, `zoom gap: a@16.10 -> b@20.10 (2.1 s
  < 8 s)`), `allowed(candidate, marks)` -> (ok, why in plain words; the run check puts the candidate at its time order, neighbours
  before and after), `serves_drawing`, `oldest_first` (least recently used family first). `--selftest` 16 cases.
- **Where the rule holds (all behind `EFFECT_VARIETY`):**
  1. `run.py` effects prompt RULES: two lines built from `ZOOM_FAMILY` and the ids in the menu ("All zooms (...) count as one kind of
     move: leave at least 8 s between two zooms." / "Never use the same kind of move 3 times in a row."); off = byte-identical.
  2. `build-plan.py` `enforce()`: after the per-id checks, `variety.allowed` in time order (earlier wins); drawing spotlights are
     reserved first (an earlier punch within 8 s of one is dropped, not the spotlight; between two drawing spotlights the earlier wins).
  3. `variety_prune()` right after step 1's E1 smooth stretch and before pictures, texts and the filler: `enforce` saw the model's short
     lengths, the stretch (0.4 s punch -> 1.6 s) can break the gap; same rules on plan items, logged `variety: <id> <t> s dropped after
     stretching: <why>`; a dropped item leaves `placement.json` and the smooth-zoom table.
  4. `run.py` `merge_effects()`: a Clef candidate must also pass `variety.allowed` against the plain items plus the ones already
     added, else it is skipped with `variety: <why>`.
  5. `snap_to_stress()`: a move may not break the family spacing ("it would be closer than 8 s to another zoom").
  6. `fill_idle()`: `FILL_BY_FAMILY = {"zoom": (v_push_in, v_punch_in)}` (the snap crop is no longer a normal filler; `FILL_MOVES` stays
     for off); families tried least recently used first (time of the last mark before the stretch; never used = oldest); every
     candidate passes `variety.allowed` and all old checks.
  7. **Last resort (Q2):** when nothing passes, `fill_last_resort()` places the push (E1 smooth lengths from `fill_lengths`) at the start
     inside the stretch farthest from every other zoom, still clear of pictures/texts and of cuts, within the per-video count (then
     `v_punch_in`; then, only when both are at their count, `v_alt_crop`, so the stretch is not left idle: an addition of this card);
     the registry cooldown is not asked. `reason` contains "variety last resort" and the log has `variety: zoom spacing broken, no other
     move fits <g0>-<g1> s (<id> <t> s)`. If even that cannot fit, the old "left idle" path runs.
  8. `check-layout.py` gate 11: fails a plan that breaks the gap or the run rule unless one item of the pair is a last resort with its
     log line; prints `ok variety: N marks, Z zooms, ...`; `--selftest` case: two crops 3 s apart must FAIL (`zoom gap`).
- **`run-all.py`:** gate step `4i variety selftest`; new `--no-fetch` (skip step 0 when the recording's files are already in
  `recordings/`, no phone needed).
- **Limit until E4:** with only zooms to fill still stretches, the idle rule and the 8 s gap cannot both hold, so most filler zooms are
  logged last resorts (the reference: 5 of 8 zooms). More families (E4) remove them; the table shows how many remain.
- **Reference runs (no render, phone disconnected):** same decisions as K7b (`runs/20261202-104255-...-rebuild-slide-trim`): the model's
  punch 2.73 s is dropped (8 s from the drawing spotlight at 9.89 s), 8 zooms (K7b: 9), 5 last resorts (0.00, 5.67-9.89, 14.35-22.35,
  54.5-58.9, 62.48-66.6 s stretches), all gates pass. Full run (`runs/20261202-104657-10-34-01-PM-2026-11-27-Face-haiku`): 8 zooms,
  4 last-resort lines, all plan-level gates pass. Marks tables: `marks_table.md` in each run. Two earlier full runs failed gates: the
  first (`20261202-103824-...`) left 3 stretches idle because the push and the punch were both at their per-video count (fixed: the last
  resort then tries `v_alt_crop`); the second (`20261202-104311-...`) failed `check-word-sync.py` on a text (t8, "rule-A move does not
  follow a picture on the same word"), which fails identically with `EFFECT_VARIETY=0` on the same decisions: a text/picture placement
  bug, not caused by E2 and not fixed here (texts are outside this card).
- **Render and the sound/cuts gates:** pending until the phone is reachable.
- **Off proof (switch 0):** against `backup/sim-code-E2-pre-20261202.tgz` (scratch copy) on the K7b baseline decisions: `plan.json`
  identical except `session_id`; `placement.json`, `build-log.txt`, `pictures.json` (and `smooth_zoom.json`) `cmp`-identical; the effects
  prompt `cmp`-identical; `run.py --merge-only` on the saved plain + Clef answers `cmp`-identical (full output).

### 12g. Effects collection (EC1–EC13) (owner, 2026-12-02). BUILT (sim and phone; the owner is satisfied with the full runs; cards `partho-simulated-1/build/tasks.md` block "EC-cards"; reviewed plan and paper proof: `partho-simulated-1/build/effects-collection-20261202/PLAN_DRAFT.md`)
**Intent (owner, `NEXT_SESSION_HANDOFF.md` §3, in full):** the reference Shorts are ideas, not a sample to copy; we build a collection of effects (the transitions
seen in the references plus the effects we already have) and the model decides when to use which, with nothing fixed to a place. Transitions may also break a long
still stretch. No existing effect is removed unless it looks like a duplicate to the viewer. Face moves are the most prioritized effects (softened, decision 5 below).
The first moment of the video has no effect (the thumbnail). Only the transition effects of the references are taken: no text effects, no B-roll. The model chooses from the
full list; each effect's best-use description is a hint and never forbids a choice. A long still screen is never allowed.

**Status 2026-12-02 (EC10): the menu has 17 effects. The frame-sheet verdict of the owner passed every effect except Instant reframe (`v_reframe`), which is ELIMINATED: removed from `common.EC_DEFAULT_ON`, not in `Capabilities.DEVICE_PASSED_EFFECTS`; its code, registry entry and tests stay. The table below is the design list of 18 and still shows it; read it with this line.**

**The collection (18 effects in the design; 17 in the menu; viewer name | id | status | best use (hint) | look group).** Order of the menu sections = face moves, transitions, camera moves, look; inside a section the order is shuffled per call and means nothing.
"Exists" = the phone renders it today.

| Viewer name | id | Status | Best use (hint, never a block) | Look group |
|---|---|---|---|---|
| Face rolls across | `f_roll` | exists | a lively beat that marks a change of topic or mood; wakes up a calm stretch | none |
| Face steps out | `f_step_aside` | exists | the speaker draws or shows the board (stay out the whole drawing); in a calm stretch 1–3 s | none |
| Face moves aside | `f_dodge` | exists | room for a drawing; or a short sideways move (1–3 s) in a calm stretch | none |
| Face grows big | `f_hero` | exists | a personal, eye-to-eye line, or a key claim told to the viewer | big face |
| Face grows, slide shrinks | `y_face_grow_slide_shrink` | exists (no best-use text before EC1) | a short personal line or a pause where the speaker takes the stage | big face |
| Face leads, then the slide takes over | `y_slide_grow_face_shrink` | exists (no best-use text before EC1) | when the talk turns from the speaker to what is shown | big face |
| Whip pan | `tr_whip` | exists | a fast, lively switch to the next slide or topic; a quick jolt in a calm stretch | sideways |
| Zoom blur | `tr_zoom_blur` | E3 paused, finished as EC4 | a big, energetic turn into a new part | zoom in |
| Slide push | `tr_push` | exists | a calm page-turn; step-by-step or list talk | sideways |
| Fade through black | `tr_dip_color` | exists | a calm or serious change; a breath before something important | none |
| White flash | `tr_flash_cut` | exists | a sharp "now" moment, a punchline; also inside a still stretch | flash |
| Light-leak flash | `l_light_leak` | entry exists, renderer new (EC6) | a warm, positive turn or a reveal | flash |
| Focus-in | `tr_focus_in` | new (EC5) | a new idea coming into view (starts close and blurred, pulls back and turns sharp) | zoom in (decision 6) |
| Crash zoom | `v_crash_zoom` | reshape of punch-in (EC3) | the word that carries a key claim: sudden zoom in (0.2 s), held through the phrase, soft ease back | zoom in |
| Slow push-in | `v_push_in` | exists | a sentence that builds up; a serious, quiet line | zoom in |
| Instant reframe | `v_reframe` | reshape of crop zoom (EC7) | a calm stretch or a new point inside a long talk: a jump to a closer, off-centre framing and back | none. ELIMINATED by the owner 2026-12-02 (not in the menu) |
| Spotlight | `v_spotlight` | exists | a drawing | zoom in |
| Colour glitch | `l_rgb_glitch` | exists (no best-use text before EC1) | a surprise, or something that goes wrong | none |

**The prompt mechanism (one call, no repair call).** `run.py` builds the menu from `contract.json` (fields `menu_name`, `best_use`, `look_group`, `menu_limits`, the length fields), by kind; an effect
appears only when its renderer and its switch exist (`effect_<id>`, §13). The prompt states the still limit (`IDLE_GAP_MAX_S` = 4 s) and what counts as a change (ACTIVITY, or a menu move during its first 2 s; a held move counts only
those 2 s; the gap is measured from the END of one change to the START of the next), prints a STILL STRETCHES block of facts (times with nothing happening and the least number of effects each needs; code chooses
no effect), and asks the model to fill every stretch from the full menu with the fewest effects. It also says: nothing starts in the first 1 s; no fixed opener, closer or rhythm; use the whole menu; never the same effect twice in a row;
never two effects of one look-alike group in a row (groups: zoom in, sideways, flash, big face); no effect more than twice in a video (three for step-out and move-aside); a slide change is a natural place for a transition and may stay a plain
cut; face moves are preferred when they fit and may be used at any calm moment, but the mix must stay varied (decision 5: wording softened; target 25–35 % face moves). One line says that a pause inside a drawing (the speaker stops drawing for a while) is also a still stretch and is filled like any other (decision 2026-12-02, option A; the STILL STRETCHES block already lists it by the gate's definition; the gate is unchanged). The lines that biased repetition are removed (the zoom-only SCREEN MOVE guide, "punch and push both say key claim",
"keep one style: one transition, two at most", face moves tied to drawings, roll "only new topic", hero "rare", "when unsure, leave it out"). The icon / animated-clip block is unchanged. The menu order inside a section is shuffled per call with a seed saved in the run log (same input = same prompt, §13a).
Paper proof (Claude Haiku 5.5, effort high, 60 calls, both test recordings): 0 of 10 calls with a gap over 4 s (old prompt 5 of 5, up to 13.7 s), 0 effects in the first second, 0 same or look-alike back to back; face moves were 41 % (hence decision 5); about 19 effects per 70 s (decision 3).

**What code may still reject (each logged; only what the phone cannot render or would draw wrong, decision 2):** an unknown id or one with no renderer; a length or params outside the registry limits (clamped, logged); a face move that does not fit the crop (`FaceMove.fits`, `FaceLayout.fits`);
a spotlight without geometry; an item outside the video; a face move within `FACE_MOVE_CUT_GUARD_S` of a silence cut; a step-out or move-aside that touches a drawing (stretched over the whole drawing, `CLEARS`: the face must clear fresh ink); a spotlight keeps the model's start and is only extended at its END to the end of the drawing, never shortened (owner, option A, 2026-12-02; logged "spotlight keeps its start, end set to the drawing end"); icons and clips on screen activity or in a NO PICTURE time (picture rules, unchanged).
**Switched off under `effect_collection`:** the per-id count and cooldown drops for motion effects, the "two effects within 1 s" drop in `enforce`, the E2 zoom-family drops (`variety.allowed` in `enforce`, `variety_prune`, `merge_effects`, `snap_to_stress`), the zoom-only filler (`fill_idle`, `fill_last_resort`) and `snap_zoom_blurs`.
The idle check in `check-layout.py` becomes a report (`WARN idle`, a move counts its first 2 s). If the model leaves a gap or repeats, only the prompt changes. With the switch off every path is byte-identical to today.

**Not in the menu on purpose (the phone still renders them for old plans):** `l_flash` (the same white pulse as `tr_flash_cut`); the smooth punch-in `v_punch_in` and the smooth crop zoom `v_alt_crop` (the same look as the slow push-in: whole frame, toward the centre, same curve, 1.6–2.5 s; replaced by the crash zoom and the instant reframe).
Also out: the plain hard cut (not an effect), the cut punch (code-owned, part of silence trimming), a "crash zoom into a cut" (one more way to place the crash zoom), `v_pull_out`, `v_shake`, speed ramp and looks the phone does not render; text effects and B-roll are out of scope.

**Cards and status (all 2026-12-02; tick list in `partho-simulated-1/build/tasks.md` Progress):**
- EC1 menu and prompt (+ the code changes above): DONE.
- EC2 face moves outside drawings survive: DONE.
- EC3 crash zoom: DONE; kept by the owner.
- EC4 zoom blur (finishes E3): DONE; the owner called it the best of the transitions; strength 0.06 was flagged weak on the sheet and passed.
- EC5 focus-in: DONE; the owner called it very good.
- EC6 light-leak flash: DONE; passed.
- EC7 instant reframe: DONE, then ELIMINATED by the owner (frame-sheet verdict). Code, registry and tests stay; out of `EC_DEFAULT_ON` and `DEVICE_PASSED_EFFECTS`.
- EC8 frame sheet: DONE; the owner's verdict: all pass except Instant reframe; slow push-in, crash zoom and spotlight are kept.
- EC9 full run and render: DONE; all switches on, phone render, sound; the owner: "Now I am satisfied".
- EC10 docs: DONE (this file §6, §10, §12g, §13; `tasks.md`; `NEXT_SESSION_HANDOFF.md`).
- EC11 varied pace (phone): DONE. `pace` param (`standard` | `varied`; `tr_dip_color`: `standard` | `flash`), `Ease` quint curves, §6 rows.
- EC12 varied pace (sim), the passed list and a pace video: DONE. Switch `NONLINEAR_PACE`; `DEVICE_PASSED_EFFECTS` got 10 ids; the owner has not yet reviewed the pace video.
- EC13 first-second guard in code: DONE. Switch `FIRST_SECOND_GUARD` (default 1): the first second has no effect (the app picks the thumbnail there). The code moves an early video, transition or face-move item to 1.00 s (and drops it if it would then be shorter than its minimum), and `check-layout.py` has a gate. Before EC13 the rule was only a sentence in the prompt.
Order: EC1, EC2, EC3–EC7 (the paper test is re-run with the generated prompt after each), EC8, EC9, EC10. Building: Sonnet 5.5 high coding subagents only, no verifier, no commits in the simulation, one gradle command at a time (decision 8).
**Phone code is real implementation:** unit tests, old plans render unchanged, contract changes listed in §6, no `Capabilities` entry before the owner ticks the effect.


## 13. Feature switches (owner, 2026-12-02). DESIGN (settled during the real implementation)
Every feature is controlled: each feature has its own on/off switch, and each task runs only after its switch is
checked. For example:
```
apply_broll=true
mood_detection=false
```
The app may decide each switch from many factors. How the switches are set is settled during the real implementation.

Effect switches so far: `smooth_zoom` (E1, sim env `SMOOTH_ZOOM`), `effect_variety` (E2, sim env `EFFECT_VARIETY`, default 1: the zoom
family with its 8 s gap, the run rule and the least-recently-used filler; 0 = every code path as before), `zoom_blur_transition` (E3, sim
env `ZOOM_BLUR`, default 1: `tr_zoom_blur` in the menu, snapped to a slide change, a zoom for the layout; 0 = as before),
`effect_variations` (§13a, sim env `EFFECT_VARIATIONS`, default 1: the code alternates a variation param; 0 = registry defaults).
`apply_broll` (C5, sim env `APPLY_BROLL`, default 1: `broll.py` makes its own small model call and fetches and cuts the Pexels clips, `build-plan.py` lays them in as `b_roll` items, the phone draws them; 0 = no B-roll model call, no Pexels call, no `b_roll` item, `plan.json` byte-identical to the plan before C5; the real app decides it per user, §12c).
`nonlinear_pace` (EC12, §13a, sim env `NONLINEAR_PACE`, default 1: the code sets `pace` `varied` on every `tr_push`, `f_step_aside` and `l_light_leak` item and `flash` on every `tr_dip_color` item, which also gets a length of 200 ms; 0 = no `pace` is set, the registry default `standard` applies, the plan is as before).
`first_second_guard` (EC13, sim env `FIRST_SECOND_GUARD`, default 1: the first second of the video has no effect, because the app picks the thumbnail there; the code moves an early video, transition or face-move item to 1.00 s and drops it if it is then shorter than its minimum, and `check-layout.py` fails an effect before 1.00 s; 0 = the rule is only the prompt sentence, as before EC13).

Collection switches (2026-12-02, BUILT, §12g): `effect_collection` (sim env `EFFECT_COLLECTION`, default 1: the new menu and prompt, no gap filler, no taste drops, the idle check as a report; 0 = every code path as before), and one switch per new effect named `effect_<id>`: `effect_v_crash_zoom`, `effect_tr_zoom_blur`, `effect_tr_focus_in`, `effect_l_light_leak`, `effect_v_reframe` (sim env `EC_EFFECTS`, a comma list of the ids that are ON; default = `common.EC_DEFAULT_ON`, the 13 effects that rendered when this was planned plus each id a card finished; after the owner's verdict of 2026-12-02 the default list has 17 effects and does not contain `v_reframe`). An effect that is not ON is not in the menu, is dropped from a plan (logged) and is not planned by the server.

### 13a. Effect variations: who chooses (owner, 2026-12-02). DESIGN
The owner's goal: the same effect should not always look the same.
1. A variation is a visibly different value that the registry allows for an effect's param. Examples: a value from
   `param_enums`, or one of a few fixed, clearly different steps inside `param_limits`, such as the zoom blur
   transition's `arrive_from` 0.85 (the new shot arrives smaller and grows) or 1.15 (it arrives zoomed in and shrinks).
2. The server chooses the variation every time it uses an effect, and writes it into `plan.json` as a param.
3. The server never uses the same variation of the same effect twice in a row in one video. Where code sets a param
   for layout reasons (e.g. the side `f_step_aside` moves to), code's choice wins.
4. When the server chooses at random, the choice starts from a seed. The seed and each choice are saved in the run
   log, so the same input gives the same plan.
5. The phone never chooses a variation. It renders exactly the param the plan gives, so a preview, an export and a
   re-render of the same plan look the same.
6. When a param is missing, the phone uses the registry default. Old plans render unchanged.
7. The gates check the plan with its variations already filled in.
8. Variety is kept inside one video. Carrying it across a user's videos is not part of this (owner: "variety inside
   one video first").
9. It has its own switch, `effect_variations`. When it is off, every effect uses its registry default.

**First built variation (E3, 2026-12-02):** the zoom blur transition's `arrive_from`. `build-plan.py` `vary_zoom_blurs()` runs on the
finished plan items (after every drop, so the alternation holds for the items that survive): in time order they get 0.85, 1.15,
0.85, ... (the first is the reference look). It is deterministic, so there is no random choice and no seed: the run log says
"zoom blur variation: seed: none, alternation" and lists each `arrive_from`. The model never picks it (`run-variation.py`
`CODE_OWNED_BY_EFFECT["tr_zoom_blur"]` = `arrive_from`, `in_ms`, `blur`; `scale_to` stays its call). With `EFFECT_VARIATIONS=0` the plan
has no `arrive_from` and the phone uses the registry default 0.85.

**Varied pace (EC12, 2026-12-02, switch `nonlinear_pace`, sim env `NONLINEAR_PACE`, default 1):** owner: "non-linear pacing, more engaging for the
brain", "do not do anything funky". The pace is a variation param the CODE sets, never the model (`pace` is not in any prompt or menu: the
variation prompt skips it through `CODE_OWNED_BY_EFFECT` and `common.model_text` removes the registry's "With pace ..." sentence from every
`describe` the sim shows a model). `build-plan.py` `vary_pace()` runs on the finished plan items, right after `vary_alternating`: every
`tr_push`, `f_step_aside` and `l_light_leak` item gets `pace` `varied`; every `tr_dip_color` item gets `pace` `flash` and a length of
200 ms (clamped to the registry's 150-600 ms) around its centre; when it was shorter than 200 ms and the longer item would overlap a neighbour of
the same layer it keeps its start and is shortened to the gap. Each change is logged: "pace variation: 28.30 s tr_dip_color pace flash,
length 450 -> 200 ms (...)". It is the same value for every item of that effect (no alternation: the variation is the speed curve itself, and
the phone's `standard` look stays available through the switch). With `NONLINEAR_PACE=0` nothing is set and the rebuild of a run is identical to
the rebuild before EC12 (`json` diff without `session_id`). The owner-ticked list of the device (`Capabilities.DEVICE_PASSED_EFFECTS`) got the ten ids
of the frame sheet of 2026-12-02 (not `v_reframe`).
