<!-- runner-config
REPOS=/home/haku/projects/Next.js/Social-Media-Manager
BRANCH=feat/ai-video-edit
-->

RULE: this PC hangs under load, so do not run `pnpm build`, tests, specs, the dev server or any other heavy command.
Write code only, and verify at code level (read the code against the guide and the sim code). Specs are still written
with every card; the owner runs them on a higher-RAM PC (they push, pull, run `pnpm build` and the specs there). If a
check genuinely needs a run, stop and ask the user. Exception: a card may run a tiny `python3 -I` script that only
prints golden vectors from the sim code (no network, no ffmpeg, under a second).

build one at a time.
and self track progress. you can update this file if needed.

OPEN (before the long-video release): the prompt caps (writer 6000, director 8000 characters) cut a long video's transcript; they need chunking.

TODO (lint): add a lint rule for `e2e/` that rejects text-based selectors, so a copy change can never break an E2E test.
Reject `getByText(...)` and `getByRole(..., { name: ... })` / `getByLabel` / `getByPlaceholder` with a string or regex on UI wording.
Allow `getByTestId`, `locator('input[name=...]')`, `locator('a[href=...]')` and assertions on seeded data.
The one allowed exception: text that is itself the thing under test (legal wording), marked with an explicit
disable comment that names the reason. Wire it into the root lint run (linting runs only from the root).

Earlier card sets (all done): Trust-first TS1-TS13, archived in `to-build/archive/tasks--trust-first-TS1-TS13-2026-11.md`.

-----------------

# AI edit flow v2: the accepted simulation, ported to production, SERVER side (cards TS2-01 to TS2-17)

Written 2026-12-03. The phone half is cards TA2-00 to TA2-14 in
`/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/to-build/tasks.md`.
Cards are paired: a TA2 card that needs a server route names its TS2 card in **Depends on**. Server cards come first.

One task card = one session (one sub-agent). Build exactly one card, tick it in **Progress**, commit, stop.

## Shared context

### Goal
Port the owner-accepted simulation (`video-editing-plan/partho-simulated-1/`, Python, one PC) to production: the phone
does ALL media work (measure, cut, check, render, mix); the server only calls models and APIs (Claude, Clef, IconScout,
Pexels), runs the pure plan code and answers decision JSON. The same inputs and the same model answers must give the
same plan as the sim. Nothing new is invented: the real implementation implements only the sim.

### The plan is already written: read it, do not re-derive it
- **The guide (the plan):** `/home/haku/projects/Next.js/Social-Media-Manager/to-build/AI_VIDEO_EDIT_SERVER_GUIDE.md`.
  ACCEPTED 2026-12-03. Shared section S0-S17 (identical in the app guide) + SERVER PART V1-V10. Each card names the
  sections it needs; read only those (open by `grep -n`, then by range).
- **Single source:** `/home/haku/projects/Next.js/Social-Media-Manager/to-build/SINGLE_SOURCE_OF_TRUTH_FOR_REAL_IMPLEMENTATION.md`
  (copy; the master is in the app repo `video-editing-plan/`, the master wins).
- **Sim code (the reference implementation):**
  `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/partho-simulated-1/`
  (file index: guide S17).
- **Sim proof runs (golden inputs and answers):** reference
  `.../partho-simulated-1/runs/20261202-225917-10-34-01-PM-2026-11-27-Face-haiku/`, newest
  `.../partho-simulated-1/runs/20261202-231411-01-48-48-PM-2026-12-02-Face-haiku/` (prefix
  `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan`).

### Owner decisions every card must follow (guide S4 rows 2026-12-03 and S15; all 32 questions answered)
- Q1 (a): ONE edit job, a new versioned workflow that waits for phone signals; the poll answer carries `phone_task`.
- Q2 (a): Basic runs without Clef (no round trip B at Basic).
- Q3 / Q13: phone encoders (MediaCodec) for Clef clips and B-roll cuts; nothing on the server.
- Q4 (a): Clef K2 control results are stored server data (copied from the sim), not re-run.
- Q5: only Step 1 (Clef) may run beside Steps 3-8; Q12 (b): variation and picture search run while the phone cuts
  B-roll. Every other step keeps the sim's order.
- Q6 (b): the server builds the trimmed inputs and TimeMap from cuts.json.
- Q7 (c): the icon search loop is batched for all pictures at once (same picks as the sim).
- Q8 (a): picture measures are a separate round trip G after the picks.
- Q9 (a): one server-wide asset cache (IconScout ids + art numbers only), seeded with the sim's 56 entries.
- Q10 (b): IconScout / pick-call failure: retry the same request, then leave that picture out (logged).
- Q11 (a): B-roll: one round trip per choice (the sim's `used` set exactly).
- Q14 (a): a failed model call is retried with the same request (3 tries), then the edit fails with a refund.
- Q15 (a): a failing gate before the render fails the edit, refunds, keeps the trace for the developer.
- Q16 (a): check-cuts runs on the phone; Q17 (a): self-tests are unit tests, not per job.
- Q18 (a) / Q22 (a): the mix and the duck envelope are the phone's (the server sends no envelope).
- Q19 (a): the server applies the music opening rule after round trip I. Q20 (a): sound seed = crc32(edit id) % 100000.
- Q21 (a): sound library data is server code files; the phone gets only the chosen files' URLs and numbers.
- Q23 (a): post-render check failures go into the render report; the user keeps the video.
- Q24 (b): K6 final mix check is NOT ported (no `mix-check` route, no round trip J).
- Q25: `request.switches` = every sim switch name in snake case plus `pictures`, `music_bed`, `sound_effects`,
  `clef_profile`, `text_overlays`. Q26 (a): the accepted levels table wins; contract `levels` / `min_level` are
  ignored; plan `level` = the job's level. Q27 (a): Basic's effects prompt has no picture parts; `still_text` keeps 4.5.
- Q28: one endpoint per stage, names as guide S6. Q29: each duration source as the sim. Q30: every new prompt and
  answer goes into the trace store, never into normal logs. Q32 (a) + owner 2026-12-03: one edit, rendered by the
  phone for EVERY aspect ratio selected in settings (the server plans once, on the 9:16 layout).
- Sounds are in R2: URL = `AI_EDIT_SOUNDS_BASE_URL` + `/` + the manifest item's `r2_key`
  (`AI_EDIT_SOUNDS_BASE_URL` = `https://cdn.nanybot.com`, set in the server env by the owner).
- Every other marked suggestion in the guide (S6 field names, V7 workflow name, V8 old code left in place for old
  builds, per-job caches) is accepted as written.

### Rules (guide S3, V9)
- Port each sim function line by line; cite it in a comment (`// sim: build-plan.py:band_size`). Keep every number.
- Prompts are byte-identical to the sim's for the same input (V2); never "improve" a prompt.
- Never decode, encode, cut or measure audio, video or pictures on the server. Every measured fact comes from the
  phone through its API.
- Never edit a workflow that is on origin/main (`ai.video.edit.workflow.ts`, `ai.video.edit.workflow.v1.0.1.ts`).
- Every POST is idempotent per (edit id, stage, task id): a repeat returns the stored answer, never a second job or
  charge.
- Never log transcript words, prompts, answers or credentials (traces only). Env names per V5.
- New code lives in `libraries/nestjs-libraries/src/ai-video-edit/v2/` (subfolders per card); data files in
  `libraries/nestjs-libraries/src/ai-video-edit/v2/data/`.
- Specs: every pure function gets a spec; golden specs use vectors printed by the sim (TS2-03 harness).
- Commit per card: `feat(ai-edit-v2): <card id> <what>`, ending with the `Co-Authored-By` line the session gives.
  Explicit paths only (`git add <files>`), never `git add -A`.

### Context hints for every card (keep the session small)
1. Read this **Shared context** once, then the card, then only the guide sections and sim functions the card names.
2. Open large files by range (`grep -n` the symbol first), never in full.
3. A card edits only what it names; if it needs another file, make the smallest change and add one line to the report.
4. Final report, short and fixed: files changed, decisions made where the card was silent, commit hash, what was not
   run, what the next card must know (one line each).

## Progress

| Card | What | Guide | Depends on | Status |
|---|---|---|---|---|
| TS2-01 | Flow v2 request fields, stage storage, poll answer, the new routes (validation + idempotence) | S6, S9, S8, D6.14 | - | ☑ |
| TS2-02 | Versioned workflow v2.0.0: stages, phone signals, retries, failures, refunds, traces | V7, S10, Q1/Q14/Q15/Q30 | TS2-01 | ☑ |
| TS2-03 | Python-exact helpers (MT19937, shuffle/choice/sample, crc32, number format) + golden/replay harness | D6.2, D6.13, S12 | - | ☑ |
| TS2-04 | Registry mirror and the effect menu (collection menu, levels, switches) | V3, S8, S9, Q26, Q27 | TS2-03 | ☑ |
| TS2-05 | Clef K2: clef-windows, profile, stored controls, map to output time | Steps 1, 9 | TS2-02 | ☑ |
| TS2-06 | Pause labels + warm-up (sync route) | Step 6 | TS2-01, TS2-03 | ☑ |
| TS2-07 | plan-request: trimmed inputs, TimeMap, abridge, transcript helpers | Steps 8, 10 | TS2-02, TS2-03 | ☑ |
| TS2-08 | Text call | Step 11 | TS2-07, TS2-05 | ☑ |
| TS2-09 | Effects call (plain + Clef second call + merge + check) | Step 12 | TS2-04, TS2-08 | ☑ |
| TS2-10 | B-roll call, Pexels pick, `cut_broll` task, broll-results | Steps 13, 14 | TS2-09 | ☑ |
| TS2-11 | Variation call | Step 15 | TS2-09 | ☑ |
| TS2-12 | build-plan part 1: start, effects step, texts, late guards, code variations, layout helpers | Steps 16, 18, 21, 22 | TS2-11 | ☑ |
| TS2-13 | Pictures: IconScout search loop, pick, Lottie fallback, asset cache, picture-measures, top band | Steps 17, 19, 20 | TS2-12 | ☑ |
| TS2-14 | build-plan part 2: B-roll placement, finish, picture-priority passes, plan.json | Steps 23, 24, S11 | TS2-10, TS2-13 | ☑ |
| TS2-15 | Gates on the plan + gate-results (go render / stop) | Steps 25, 26 | TS2-14 | ☑ |
| TS2-16 | Sound: library data, sound-request, moments + music calls, picks, openings rule, `sound` answer | Steps 29-31 | TS2-15 | ☑ |
| TS2-17 | Replay of both proof runs end to end: same prompts, same plan.json and sounds.json | D6.13 | TS2-16 | ☑ |
| TS2-18 | render-report accepts and stores the phone's `post_render_checks` (app TA2-13) | Steps 34-35, Q23 | TS2-17 | ☑ |

---

## TS2-01 Flow v2 request fields, stage storage, poll answer, new routes

**Goal.** The create request can ask for flow v2; every phone <-> server hand-over of guide S6 has a validated,
idempotent route; the poll answer carries `stage`, `phone_task`, `words`, `plan`, `sound`, `error`.

**Read first.** Guide S5, S6, S8, S9, D6.14. Existing: `apps/backend/src/public-api/routes/v1/public.integrations.controller.ts`
(the ai-edits routes), `libraries/nestjs-libraries/src/database/prisma/ai-video-edits/ai.video.edits.service.ts`
(create, get, render-report), `libraries/nestjs-libraries/src/database/prisma/schema.prisma` (the AI edit model).

**Do.**
1. Create DTO: accept `request.flow` (`"v2"` or absent), `request.switches` (object; names per Q25: every sim switch in
   snake case `silence_trim`, `clef`, `clef_mood_to_text`, `smooth_zoom`, `effect_variety`, `zoom_blur`,
   `effect_collection`, `ec_effects` (string list), `effect_variations`, `nonlinear_pace`, `first_second_guard`,
   `apply_broll`, plus `pictures`, `music_bed`, `sound_effects`, `clef_profile`, `text_overlays`; booleans except
   `ec_effects`), and `request.event_log_duration_ms` (int). Absent `flow` = today's path, unchanged (old app builds,
   D6.14).
2. Prisma: a new model `AiVideoEditStage` {id, editId (FK), stage (string), taskId (string, "" when none), request
   (Json), answer (Json, nullable), createdAt, updatedAt}, unique (editId, stage, taskId). A migration file.
3. Routes (all under `/public/v1/ai-edits/:id/`, auth and workspace as today): `clef-windows`, `pause-labels`,
   `plan-request`, `broll-results`, `icon-checks`, `picture-measures`, `gate-results`, `sound-request`,
   `music-openings`. Field names and types exactly as guide S6 items 1-9 (`mix-check` is NOT built: Q24 = b).
   Each route: validate, check the edit belongs to the workspace and is flow v2, store the request row; a repeat with
   the same (edit, stage, task id) returns the stored answer and does nothing else. Hand the work to the workflow by a
   signal (method stub `signalStage(editId, stage, taskId)`; TS2-02 wires it). `pause-labels` is synchronous: it calls
   a service method stub `pauseLabels(...)` (TS2-06 fills it) and stores its answer.
4. Poll (`GET /ai-edits/:id`): add `stage`, `phone_task` ({`task_id`, `kind` one of `cut_broll`, `check_icons`,
   `measure_pictures`, `measure_openings`, `items`}), `words` (phone subtitle-file shape, when the server transcribed),
   `plan`, `sound`, `error`, read from the stage rows. Old fields unchanged.

**Done when.** Specs: DTO accepts/rejects (unknown switch name rejected, wrong types rejected); a repeat POST returns
the stored answer and signals once; a flow-v1 edit refuses the new routes; poll shape for each stage. No old route
changes behaviour for old builds.

## TS2-02 Versioned workflow v2.0.0

**Goal.** One edit job (Q1 a) that runs the guide's step order, waits for phone results by signal, retries, fails with
a refund, and traces everything.

**Read first.** Guide V7, S7 overview table (the stage lines and round trips), S10, D6.1, D6.12, D6.15. Existing:
`apps/orchestrator/src/workflows/ai.video.edit.workflow.v1.0.1.ts` (read only, never edit), its activities, the trace
store and the credit settle code it calls.

**Do.**
1. New `apps/orchestrator/src/workflows/ai.video.edit.workflow.v2.0.0.ts`, started only when `request.flow = "v2"`.
   Stages in this order (activity stubs that later cards fill): transcribe (existing `transcribeStep`, answers `words`
   in the phone subtitle-file shape) -> wait `clef-windows` (skipped at Basic, Q2; may run beside the phone's Steps 3-8,
   Q5) -> wait `plan-request` -> plan (text, effects, [B-roll with `cut_broll` waits, Heavy only], variation + pictures
   while the phone cuts B-roll (Q12 b), [`check_icons` and `measure_pictures` waits, Standard and Heavy], build) ->
   gates -> answer `plan` -> wait `gate-results` -> wait `sound-request` -> sound calls -> `measure_openings` wait ->
   answer `sound` -> wait render-report -> settle credits.
2. A phone task: write `phone_task` to the stage row, wait for its signal with a give-up limit per stage (one constant
   table at the top of the file; start with 15 min each), then read the phone's stored request.
3. Retries (Q14 a): a failed model or API call is retried with the same request up to 3 tries; then fail the edit with
   a refund. Q10 (b) and the B-roll skips (S10) are the exceptions the later cards handle inside their activity.
4. Failure (Q15 a): any gate or stage failure -> status FAILED, `error` set (a short code, no words), credits refunded
   as today, trace kept.
5. Traces (Q30): every prompt and answer of every new step goes to the existing trace store with the stage name.

**Done when.** Workflow spec with mocked activities: the order per level (Basic: no Clef, no pictures, no B-roll, no
sound effects; Standard: pictures, no B-roll; Heavy: all); a phone signal resumes the right wait; retry 3 then refund;
give-up -> FAILED + refund; old workflows untouched (git diff shows no change to them).

## TS2-03 Python-exact helpers and the golden / replay harness

**Goal.** TypeScript gives the same numbers, orders and text as Python for every helper the sim uses, and later cards
can test against the sim's own outputs.

**Read first.** Guide D6.2, D6.13, S12 (seeds). Sim: `common.py` (number formatting in prompts), `run.py:collection_menu`
(`random.Random(0)` + `shuffle`), `sound.py:main` (seeds, `choice`, `sample`).

**Do.**
1. `v2/py/random.ts`: MT19937 with Python's `random.seed(int)` init (init_by_array), `random()`, `getrandbits`,
   `_randbelow`, `shuffle`, `choice`, `sample` exactly as CPython 3.12.
2. `v2/py/format.ts`: Python `round` (banker's), `repr(float)` shortest round-trip, `f"{x:.Nf}"`, `int()` truncation,
   `json.dumps` with the sim's arguments (key order as inserted, separators, `ensure_ascii` as the sim uses).
3. `v2/py/crc32.ts`: `zlib.crc32` of UTF-8 text.
4. `to-build/golden/print_vectors.py` (run with `python3 -I`, prints JSON): seeds 0, 1, 12345, 99999 -> first 20
   `random()`, shuffles of 10 and 40 items, `choice`, `sample(k=5)`; 200 floats through each format; crc32 of 10
   strings. Save the output as `v2/py/__fixtures__/python-vectors.json`; specs compare.
5. `v2/replay/`: a loader for a sim run folder copied into `v2/replay/__fixtures__/<run>/` (only the JSON / text files
   the later cards need: each card copies the files it names). `replayAnswer(stage, promptHash)` returns the saved
   model answer, so a spec can run a step with the sim's answers and compare the result.

**Done when.** Specs written against `python-vectors.json` (the owner runs them); the replay loader reads both proof
runs.

## TS2-04 Registry mirror and the effect menu

**Goal.** The server builds the same effect registry and menu the sim gave the model, per level and switches.

**Read first.** Guide V3, S8, S9, D6.19, Q26, Q27. Sim: `run.py` (`entries`, `limits`, `registry`, `collection_rows`,
`collection_menu`, `look_groups_text`, `still_text`), `common.py` (`EC_ROW_ORDER`, `EC_SECTIONS`, `EC_GROUP_LABELS`,
`EC_GROUP_NAMES`, `CONTENT`, `CODE_OWNED`, `CODE_OWNED_BY_EFFECT`, `SIZE_INTENT`, `COLOR_NAMES`, `EC_MENU_SEED`).
App contract: `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/app/src/main/assets/aiedit/contract.json`.

**Do.** `v2/registry/`: build the registry from the served contract + the request's `capabilities` exactly as V3;
constants copied verbatim; `collectionMenu(level, switches)` with one `Random(0)` and `shuffle` per section in order;
the still limit per level (Basic 8 s, Standard 6 s, Heavy 4 s, used where the sim reads `layout.IDLE_GAP_MAX_S`);
`still_text` keeps dividing by 4.5 (Q27); `EC_EFFECTS` default ON list of 17 ids (S9) unless `switches.ec_effects`;
contract `levels` / `min_level` ignored (Q26). Unknown params removed by the validator.

**Done when.** Golden spec: for the reference run's capabilities, the menu text equals the sim's (print it with a
`python3 -I` one-off from `run.py`, store it as a fixture); the Basic menu has no picture rows.

## TS2-05 Clef K2: clef-windows, profile, controls, map to output

**Goal.** From the phone's window clips the server asks Clef the sim's questions, builds the K2 profile, and maps it to
output time after the cuts.

**Read first.** Guide Steps 1 and 9, S12 (Clef cache per job), V4 (Clef client). Sim: `clef_profile.py`
(`window_state`, `questions_for`, `analyze`, `build_profile`, `families`, `on_moods_of`, `map_to_output`, `load`, `on`,
`usable`, `peaks`, `music_line`, `mood_peak_lines`, `known_mood_lines`, `known_mood_section`), `clef.py` (`ask`,
`ask_many`, `_transport`, `_valid`, `FAIL_LIMIT`), `build/clef-controls/` (stored control results). Existing:
`ai-video-edit/clef.omni.client.ts`.

**Do.** Activity `clefProfile`: read the stored `clef-windows` request (uploads by `upload_id`), call Clef per window
(timeout 90 s, one retry after 2 s on 429 / 5xx / network, 3 failures in a row -> Clef off, no profile; S10), per-job
cache keyed sha256(clip bytes + state + questions); controls from `v2/data/clef-controls.json` (a copy of the sim's
result, Q4 a); profile = `build_profile`. `mapToOutput(profile, timeMap)` for Step 9 (used by TS2-08, TS2-09). Skipped
at Basic or when `switches.clef` is false. Check `clef.omni.client.ts` matches V4 exactly; fix only what differs.

**Done when.** Golden spec: the reference run's saved Clef answers -> the same profile JSON as the run's; mapping equals
the sim's on the run's cuts.

## TS2-06 Pause labels and warm-up (sync route)

**Read first.** Guide Step 6, S6 item 2, S10 rows "Pause labels" and "Warm-up". Sim: `cuts.py` (`context`,
`labels_prompt`, `warmup_prompt`, `parse_labels`, the warm-up k rule in `run`).

**Do.** `v2/cuts/pauseLabels.ts`: build both prompts byte-identical from the request (`phantom_word_idx`, `pauses`)
and the edit's words; call the model (V4 Claude settings); `parse_labels` (unknown label -> `sentence_end`); no answer
-> `labels` null (the phone uses punctuation rules); warm-up: no valid answer -> `warmup_words` 0. Per-job prompt cache
sha256(prompt)[:16]. Wire into the TS2-01 route.

**Done when.** Golden spec: the reference run's pauses -> prompts equal the run's prompts; saved answers -> the same
labels and warm-up as the run used.

## TS2-07 plan-request: trimmed inputs, TimeMap, abridge, transcript helpers

**Read first.** Guide Steps 8 and 10, S6 item 3, Q6. Sim: `cuts.py:trimmed_inputs`, `timemap.py:TimeMap`,
`abridge-events.py:abridge`, `common.py` (`transcript`, `activity_text`, `word_time`, `find_anchor`, `norm`,
`model_text`).

**Do.** `v2/plan/inputs.ts`: from `cuts` (SRC ms) build the TimeMap and the trimmed words and event log in OUT ms
exactly as the sim (Q6 b); `abridge`; transcript helpers. `plan-request` stores cuts.json and starts the plan stage.

**Done when.** Golden spec: both proof runs' cuts.json -> trimmed words, event log and abridged text equal the run
files. Add a fixture `v2/plan/__fixtures__/timemap-vectors.json` (SRC ms in -> OUT ms out, both runs) that the app card
TA2-06 copies to prove `OutputTimeline` equals this TimeMap.

## TS2-08 Text call

**Read first.** Guide Step 11. Sim: `run-textovertlay-suggets.py` (`text_seconds`, `busy_text`, `mood_block`, `INPUT`),
`clef_profile.known_mood_section("text")`.

**Do.** `v2/text/`: prompt byte-identical (KNOWN MOOD section only when the profile exists and
`switches.clef_mood_to_text`), model call, parse as the sim; failure -> Q14 retry, then fail.

**Done when.** Golden spec: reference run -> the same prompt; saved answer -> the same parsed texts.

## TS2-09 Effects call

**Read first.** Guide Step 12, Q27. Sim: `run.py` (`effects_prompt`, `moment_rows`, `mood_section`, `clef_prompt`,
`parse_effects`, `transcript_line`, `anchor_in_line`, `merge_effects`, `check`, `gate_still_stretches`,
`no_picture_windows`), `layout.py` (`idle_context`, `idle_stretches`, `Layout.no_picture_windows`).

**Do.** `v2/effects/`: plain call, then the Clef second call when a profile exists (its failure keeps the plain
answer), merge, check. Basic: picture parts removed from the prompt (Q27 a).

**Done when.** Golden spec on both proof runs: the same prompts; saved answers -> the same merged effects.

## TS2-10 B-roll call, Pexels pick, cut task

**Read first.** Guide Steps 13 and 14, S6 item 4, Q11, S10 B-roll row. Sim: `broll.py` (`sentence_spans`, `chunks`,
`broll_max`, `fact_line`, `window_for`, `prompt`, `parse_answer`, `pexels_search`, `best_file`, `pexels_pick`,
`pick_for_choice`, `run`).

**Do.** `v2/broll/`: Heavy only and `switches.apply_broll`. Model call parallel to the effects call as the sim; per
choice (Q11 a): Pexels search (V4), pick, issue `phone_task` `cut_broll` with one item, wait `broll-results`, add the
Pexels id to `used` only when the cut is `ok`. Any failure -> skip that clip, the edit goes on.

**Done when.** Spec with the reference run's saved answers and a mocked Pexels: the same choices and task items;
`used` updated only on ok.

## TS2-11 Variation call

**Read first.** Guide Step 15, Q12. Sim: `run-variation.py` (all functions in V1 row 15).

**Do.** `v2/variation/`: prompt byte-identical, call, `validate`; started while the phone cuts B-roll (Q12 b).

**Done when.** Golden spec: the same prompt and validated result as both proof runs.

## TS2-12 build-plan part 1

**Read first.** Guide Steps 16, 18, 21, 22, S11. Sim: `build-plan.py` from `near_cut` to the end of the texts and late
guards (V1 rows 16-24 minus pictures and B-roll), `layout.py` (`Layout` and helpers), `variety.py`.

**Do.** `v2/plan/build/`: port line by line; seeds per S12; code variations per single source §13a (the server picks a
variation each use, never the same twice in a row in one video, from a logged seed).

**Done when.** Golden spec: with both runs' answers and no pictures / B-roll, the partial plan equals a fixture printed
by the sim at the same point (a `python3 -I` print hook in `to-build/golden/` only; never edit the sim).

## TS2-13 Pictures

**Read first.** Guide Steps 17, 19, 20, S6 items 5-6, Q7-Q10. Sim: `build-plan.py` (`queries`, `search` IconScout part,
`pick`, `find`, `asset_for` cache part, `band_size`, `band_plan`, `place_pictures`), `layout.py` band helpers,
`asset-cache.json`. Existing: `ai-video-edit/assets/iconscout.client.ts`.

**Do.** `v2/pictures/`: Standard and Heavy only (`switches.pictures`). Query tries per picture as the sim; all
pictures' tries searched at once (Q7 c), one `check_icons` task with every list (the phone stops a list at 8 visible);
pick call (Haiku with image URL blocks after their labels, V2); Lottie fallback; server-wide asset cache table (Q9 a)
seeded from the sim's 56 entries; then one `measure_pictures` task (Q8 a); top-band placement with the measured art.
Failure (Q10 b): retry the same request, then leave the picture out, logged.

**Done when.** Spec with the reference run's saved search hits, visibility and answers: the same picks and band plan.

## TS2-14 build-plan part 2 and plan.json

**Read first.** Guide Steps 23, 24, S11. Sim: `build-plan.py` (B-roll placement, finish, `build_with_picture_priority`),
`layout.py` (`broll_blockers`, `band_blockers`, `pictures_over_limit`).

**Do.** Finish the port; write plan.json exactly as `build-plan.py:main` (key order; `level` = the job's level, Q26).

**Done when.** Golden spec: both proof runs' answers -> plan.json equal to the run's plan.json except `session_id` and
paths (D6.13 d).

## TS2-15 Gates on the plan and gate-results

**Read first.** Guide Steps 25 and 26, S6 item 7, Q15, D6.12. Sim: `check-word-sync.py`, `check-layout.py`.

**Do.** `v2/gates/`: port both with the sim's thresholds; a fail -> Q15 (a). `gate-results`: `ok` -> answer
`go: "render"`; not ok -> `go: "stop"`, edit FAILED, refund, trace kept.

**Done when.** Spec: both proof runs' plans pass with the same lines the sim printed; a broken fixture fails.

## TS2-16 Sound

**Read first.** Guide Steps 29-31, S6 items 8-9, Q19-Q21, S12 seeds, D6.11. Sim: `sound.py` (V1 rows 30, 31),
`sound_library.py`. Data (app repo): `video-editing-plan/sounds/manifest_sfx.json`, `manifest_music.json` (each kept
item has `r2_key`, `sha256`, `bytes`), `review-decisions.json`, `clef_tags.json`.

**Do.** Copy the four data files unchanged into `v2/data/sound-library/v1/` (Q21 a). `v2/sound/`: `sound-request` ->
moments call (not at Basic; `switches.sound_effects`) and music call (`switches.music_bed`) in parallel as the sim;
`place_moments`, picks with `rng_fx = Random(seed)`, `rng_mu = Random(seed + 1)`, seed = crc32(edit id) % 100000
(Q20), stored in the trace; issue `measure_openings` with the ordered candidates; after `music-openings` apply
`pick_music` (first deficit <= 3.0 dB, else the closest); answer `sound` exactly as S6 item 9, every `url` =
`AI_EDIT_SOUNDS_BASE_URL + "/" + r2_key`, plus `sha256` per file so the phone caches by hash; no `envelope` (Q22 a).

**Done when.** Golden spec: the reference run's saved answers with its seed -> `sound` numbers equal the run's
sounds.json (D6.11 d).

## TS2-17 Replay of both proof runs end to end

**Goal.** Proof that the whole server pipeline equals the sim for the same inputs and answers.

**Do.** One spec per proof run: feed the run's phone-side facts (words, cuts.json, Clef answers, search hits,
visibility, picture measures, B-roll results, render length, voice LUFS, openings) and saved model answers through the
workflow activities in order; assert every prompt equals the sim's, and plan.json and sounds.json equal the run's
(except `session_id` and paths; run with the run's own seed).

**Done when.** Both specs written; the owner runs them on the higher-RAM PC; a failure goes back to the card that owns
the step.

## TS2-18 render-report accepts the post-render checks

**Goal.** The app (card TA2-13, commit ed978c1 in the app repo) now sends one new field in
`POST /public/v1/ai-edits/:id/render-report`: `post_render_checks` = `{ok: boolean, failed: number, checks: [{name: string,
ratio?: string, ok: boolean, value?: number}]}` (codes and numbers only, at most 60 entries). The receipt DTO uses
`forbidNonWhitelisted`, so today the server answers 400; the app then resends once without the field and the checks are lost.

**Read first.** App guide lines 170-180 (`to-build/AI_VIDEO_EDIT_APP_GUIDE.md` in the app repo) and the app's
`aiedit/measure/PostChecks.java` (`toJson`) for the exact shape. Server: `libraries/nestjs-libraries/src/dtos/ai-video-edits/ai.video.edit.render.report.dto.ts`,
`.../database/prisma/ai-video-edits/ai.video.edits.service.ts` (render-report handling), its spec `ai.video.edits.render.report.spec.ts`.

**Do.** Optional nested DTO with class-validator (`ValidateNested`, `Type`, `ArrayMaxSize(60)`, `IsIn`-free string
names up to 64 chars, `ratio` max 8 chars, finite numbers). Store it with the receipt where the receipt is stored today
(no new table if the receipt already lives in a JSON column; if a migration is needed, add it). A failed check never
fails or refunds the edit (Q23 a): store only. Old app versions without the field keep working. Update the guide note
in both guides' render-report line if the shared section mentions the field (keep the shared section identical).

**Done when.** DTO accepts the app's shape and rejects >60 entries / non-numbers; spec cases written (owner runs them);
commit `feat(ai-edit-v2): TS2-18 ...` on `feat/ai-video-edit`, tick here.
