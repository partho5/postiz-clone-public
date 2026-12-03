# AI video edit: SERVER GUIDE (Social-Media-Manager)

ACCEPTED (2026-12-03): the owner answered all 32 open questions (S15) and OKed this guide. Next: the paired cards.

This file is one of two guides. Its partner is the app guide:
`/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/to-build/AI_VIDEO_EDIT_APP_GUIDE.md`.
Both guides carry the same SHARED SECTION, byte for byte (between the markers `SHARED SECTION START` and
`SHARED SECTION END`). Never edit the shared section in one guide only: change both, then check with
`diff <(sed -n '/^<!-- SHARED SECTION START -->$/,/^<!-- SHARED SECTION END -->$/p' <server guide>) <(sed -n '/^<!-- SHARED SECTION START -->$/,/^<!-- SHARED SECTION END -->$/p' <app guide>)`
(the result must be empty).

What this guide is for: the server half of porting the owner-accepted simulation to production. After the shared
section comes the SERVER PART: every server step to port, prompts, registry, API clients, caches, seeds, gates, the
new workflow, what existing server code is kept or replaced, env vars, DO / DON'T, verification.

Repo: `/home/haku/projects/Next.js/Social-Media-Manager`, branch `feat/ai-video-edit` (the only working branch).

<!-- SHARED SECTION START -->
## SHARED SECTION (byte-identical in the server guide and the app guide)

### S0. Owner's words (2026-12-03), read first

> "Multiple turns of phone <-> server communication may be needed. No audio or video processing is done on the
> server. So even for a small decision that needs a measured fact, the server calls back / the phone calls an
> intermediate API: the phone processes, calls the server API, the server answers, the phone processes again, calls
> again if needed."

In this guide every place where the server needs a measured fact is an explicit round trip with its own API
(section S5 and S6).

### S1. Purpose and goal

- Goal: port the owner-accepted simulation to production (server + phone) with the SAME output quality. No
  degradation. The real implementation implements only what the simulation tested, and decides nothing.
- The simulation (Python, on one PC): `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/partho-simulated-1/`
  (below "sim/"). Its order is `run-all.py main()`. It is the reference implementation, not code to ship.
- The rules of every mechanism and every decision: the single source
  `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/SINGLE_SOURCE_OF_TRUTH_FOR_REAL_IMPLEMENTATION.md`
  (a copy is in `/home/haku/projects/Next.js/Social-Media-Manager/to-build/SINGLE_SOURCE_OF_TRUTH_FOR_REAL_IMPLEMENTATION.md`; the master wins). Read §2, §5, §6, §7, §8, §9, §10, §12a-§12g, §13.
- The why: `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/core_objectives.md`.
  Read it before any work.
- Status: ACCEPTED 2026-12-03 (S15 answered). No separate plan file: these guides are the plan. Next: paired cards (server `TS*` in
  `/home/haku/projects/Next.js/Social-Media-Manager/to-build/tasks.md`, app `TA*` in
  `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/to-build/tasks.md`). Server
  first.

### S2. Philosophy in short (from core_objectives.md)

- Viewer first: every edit helps the viewer connect with what the speaker MEANS at that moment. Never edit for the
  sake of editing. The bar is a skilled human editor.
- Meaning, not keywords: a text or picture is anchored on the meaning, never on a keyword. A weak link gets motion,
  not a content visual.
- The screen never goes dead: a stretch longer than the still limit gets a visible change.
- Voice is king: sound and music never compete with the speaker; music ducks under the voice.
- Small steps for weak models: each model call does one small job with a small input and output, closed lists where
  possible.
- Code does times, positions, limits, ids and checks; models never compute them.
- Time is the anchor: everything is anchored on time; models answer with times or anchor words; code snaps them.
- The app is the recorder: slide titles and notes, strokes, the board and the face come from the event log. Never a
  vision step for what the app logs.
- Uncertain signals (Clef) drive only abstract effects (music, sound effects, transitions, camera moves, pacing);
  never a text or a picture.
- The edit's own content lives at the top (pictures on the top band, texts above the face's top), so a crop never
  cuts it.

### S3. Standing working rules (for every session and every coding subagent)

- The real implementation implements only what the simulation tested, and decides nothing. If something is missing
  or unclear: stop and ask the owner; log the answer in the single source §10.
- Check the sim code before any statement and cite `file:function`.
- A suggestion is allowed only when it is clearly marked ("SUGGESTION (not decided)" / "RECOMMENDATION (not
  decided)") and asked.
- Owner decisions are kept, never skipped. Decisions are made with the owner directly in the conversation. No
  decision, viewer, critic or designer subagent. Subagents only write code (unless the owner asks otherwise).
- Never build or test the server on this PC (it hangs). Verify end to end on the real phone.
- Ask the owner for the phone's `ip:port` each time (`export ANDROID_SERIAL=<ip:port>`), and for the test server's
  address before each phone test (it changes every time).
- One gradle command at a time (`./gradlew --offline :app:assembleDebug` or a targeted `--tests`).
- Never delete with a glob under `runs/`, `backup/`, `recordings/`. Back up before big changes.
- Replies: short, plain English (the owner is not a native speaker), absolute paths.
- Model for every Claude call: Claude Haiku 5.5, effort high (owner choice).
- Every feature has its own on/off switch; the app decides it (single source §13).
- Credentials: `/home/haku/projects/AndroidStudioProjects/env.txt`. Never print values.

### S4. Owner decisions (dated)

From the single source §10 (rows 2026-12-02 and 2026-12-03) and
`/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/REAL_IMPLEMENTATION_HANDOFF.md` §7:

| Date | Decision |
|---|---|
| 2026-12-02 | The simulation is accepted with its known limitations ("not core issues, can be fixed after production"); next is the real implementation. |
| 2026-12-02 | The real implementation only implements what the simulation tested; it decides nothing. |
| 2026-12-02 | Band transition: slide (fade not used). |
| 2026-12-02 | C4 energy moments: left out of v1. |
| 2026-12-02 | Clef is ON in v1. A failed Clef call leaves that video edited without Clef, never a failed edit. The owner provides a paid Cloudflare plan. |
| 2026-12-02 | The server thinks (all model calls, Pexels and IconScout search and links, plan building, validation, registry); the phone renders. The phone never holds API keys. |
| 2026-12-02 | ALL media processing runs on the phone (audio analysis, video frames, image and clip trimming, clip cutting, encoding the clips Clef hears). No ffmpeg or other media processing on the server. |
| 2026-12-02 | Not ported: Clef K3 stress, K4 pause roles, K5 opening/ending, C4, every sim "switch = 0, old behaviour" path. A switch that is off means the feature is skipped. K6: listed "not ported" then, but on a wrong premise; now OPEN (Q24). |
| 2026-12-02 | Sound files live in the owner's R2. The main session uploads them from this PC before coding; the server and app docs know only the R2 base URL (`AI_EDIT_SOUNDS_BASE_URL`). |
| 2026-12-02 | Server code is never built or tested on this PC; verification runs end to end on the real phone. |
| 2026-12-02 | Server git: one working branch `feat/ai-video-edit`; old branches kept only as `archive/*-20261202` tags; backup bundle `/home/haku/projects/Next.js/backups/social-media-manager-20261202/all-refs.bundle`. |
| 2026-12-02 | Every feature has its own on/off switch, decided by the app (§13). |
| 2026-12-02 | Every Claude call: max_tokens 64000; non-streaming calls need a 600 s HTTP timeout; the real build should stream. |
| 2026-12-02 | Effect variations are chosen by code on the server (never the model, never the phone); the phone renders the plan exactly; a missing param = registry default (§13a). |
| 2026-12-02 | The phone's effect rendering (`app/.../aiedit/engine/`, `contract.json`) is already real implementation (production quality). |
| 2026-12-03 | Caption burning stays exactly as today at EVERY level (`aiedit/flow/SubtitleCaptionPainter`, `engine/captions/CaptionPainter`, `AiEditRunner.painterFor`). No card changes it. |
| 2026-12-03 | Levels (accepted table): Basic = silence cuts, texts, music bed; no pictures, no sound effects, no B-roll; still limit 8 s. Standard = Basic + pictures (icons, animations) + sound effects; no B-roll; still limit 6 s. Heavy = the sim's edit (everything, B-roll included); still limit 4 s (`IDLE_GAP_MAX_S`). |
| 2026-12-03 | Phone and server work step by step: the phone processes, calls a backend API whenever an LLM / API decision is needed, processes again, calls again. The server answers JSON. Every round trip is planned before coding (this guide). |
| 2026-12-03 | Long server work is a background job: the server returns a job id and the phone polls (today: every 3 s for the first minute, then every 5 s). |
| 2026-12-03 | The test server's address changes every time: ask the owner before each phone test. |
| 2026-12-03 | Transcript: if the recording has a transcript, the edit uses it; if not, the server transcribes the recording first (today's `TranscriptResolver` paths). The silence cuts run on those words. |
| 2026-12-03 | B-roll download: a B-roll clip does NOT go through `AssetCache` (its 12 MB limit stays for icons and animations). The phone streams the chosen Pexels file (the variant the sim picks, exactly 1920 high, never 4K) into its cache folder with resume; it refuses a file over 100 MB or one that would leave less than twice its size free; it makes the sim's cut right away (`broll.py cut_plan`); it keeps only the cut clip and deletes the original. A refused or failed download or cut skips that clip, logged (the sim's rule). |
| 2026-12-03 | Captions and layout: users cannot move the subtitles; they stay at the bottom (`SubtitleStyle.DEFAULT_POSITION_Y` 0.95; `RecordSettings.setSubtitlePositionY` exists but nothing in the app calls it). Texts stay above the face's top and pictures on the top band (§5e), so they never meet the captions. The port runs the layout exactly as the sim did (`captions=False`); no caption switch. |
| 2026-12-03 | Credits and charging stay as today. |
| 2026-12-03 | The deliverables: two guides (server, app) in each repo's `to-build/`, consistent with each other; then `REAL_IMPLEMENTATION_PLAN.md` and paired TS*/TA* cards; server first. The old `/home/haku/projects/Next.js/Social-Media-Manager/AI_VIDEO_EDIT_BACKEND_PLAN.md` is deleted (owner: the new plan replaces it); a copy is in `/home/haku/projects/Next.js/backups/social-media-manager-20261202/`. |
| 2026-12-03 | Sound library hosting (owner): bucket `nany-social`, object key = `ai-edit/assets/sounds/` + the manifest item's `file` (e.g. `ai-edit/assets/sounds/sfx/mixkit-sfx-1489-air-woosh.wav`); public URL = `AI_EDIT_SOUNDS_BASE_URL` (`https://cdn.nanybot.com`) + `/` + `r2_key`; public for now (signed URLs may come later). The exact sim files are uploaded (no conversion), every `keep` item (691 effects + 619 music). Each manifest item carries `r2_key`, `sha256` and `bytes`; `sounds/r2-upload-ledger.json` records every verified upload. Sound metadata (manifests, review decisions, `clef_tags.json`) lives as code files in the server repo, loaded at start (Q21 = a). Licence: the owner's responsibility |
| 2026-12-03 | Open questions S15 of the two guides (owner): Q13 = (b) B-roll cuts with MediaCodec H.264 capped at 8 Mbit/s; Q1, Q4-Q12, Q14-Q23, Q25-Q32 = the guides' suggestions as written there. Q2 = (a) Basic without Clef; Q3 = (b) Clef clips with MediaCodec H.264 360p / 15 fps; Q24 = (b) K6 final mix check not ported in v1. All 32 answered |
| 2026-12-03 | The owner OKs both guides as written, including every remaining marked suggestion (S6 API names and fields, Step 36 only the full mix as the final file, per-edit caches for pause labels and Clef answers, the app package names, the actions of D6.1-D6.22). Aspect ratios (owner): whatever edit happens on the phone (cuts, texts, pictures, effects, B-roll, sound mix, captions) happens for every aspect ratio the user selected in settings (several selected = the edit is made for all of them): one edit, rendered once per selected ratio (Q32 = a). No separate plan file: the two guides are the plan; next are the paired cards |
| 2026-12-03 | Zoom blur transition (`tr_zoom_blur`), owner: the time the blur is visible is halved (e.g. 0.2 s -> 0.1 s); the same peak blur and curve shape, compressed in time; the zoom movement, the item length and the change point stay as they are. Card TA2-15 |

Known runner-config mismatch (to fix when the cards are written): the app runner config in
`/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/to-build/tasks.md` says
`BRANCH=feat/ai-video-edit`, but the app works on `feat/instant-video-plan`. The server runner config
(`/home/haku/projects/Next.js/Social-Media-Manager/to-build/tasks.md`) says `BRANCH=feat/ai-video-edit` (correct).

Accepted limitations of the sim (handoff §5; "not core issues"): a 0.7 dB voice-first miss once at pause edges;
text pills over slide titles when the log has no title regions; a Clef daily-quota 429 once; about 7-8 min of
processing per 50 s of video in the sim; no fresh old-plan PSNR proof for EC3/EC5/EC6; a rejected B-roll moment has
no replacement clip; no noise removal.

Sim proof runs (all gates pass; the owner accepted them):
- reference `10-34-01-PM-2026-11-27-Face`:
  `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/partho-simulated-1/runs/20261202-225917-10-34-01-PM-2026-11-27-Face-haiku/`
- newest `01-48-48-PM-2026-12-02-Face`:
  `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/partho-simulated-1/runs/20261202-231411-01-48-48-PM-2026-12-02-Face-haiku/`

### S5. Who owns what

- SERVER thinks: every model call (pause labels, warm-up, text, effects plain + Clef, B-roll, variation, icon pick,
  sound moments, music), every Clef call (it forwards the phone's clips), Pexels search, IconScout search, all pure
  plan code (time map, abridge, prompts, parsing, word timing, build-plan, layout, gates on plan data), the registry,
  credits, traces. It never decodes, encodes, measures or cuts audio, video or pictures.
- PHONE processes and measures: the recorder facts (event log, words), the source audio analysis, the source frames,
  the cut picking, the Clef clips, every picture check (visible_on_dark), the Lottie length, art_of, trim_asset, the
  B-roll download and cut, every check that needs media (check-cuts, check-sound, audio lag), the render (captions as
  today), the sound measurements (render length, voice loudness, music opening), the duck envelope and the mix.
- Every hand-over between them is an API in S6. Every server wait for a phone fact is a `phone_task` in the poll
  answer.

Words used:
- **SRC ms**: time in the source recording, ms. **OUT ms**: time in the edited output (after the cuts), ms.
- **Round trip**: the phone sends, the server works, the server answers, the phone goes on.

### S6. Every phone <-> server API (names: SUGGESTION, not decided, see Q28; the same names are used everywhere)

All paths start with `/public/v1/ai-edits`. All bodies are JSON. Time fields say their base. The workspace header and
auth are as today (`AiEditApi.send`).

Existing, kept:
- `POST /public/v1/ai-edits` (create; holds the credits as today). Request as today (`AiEditRequestBuilder.build`):
  `sessionId`, `level`, `aiCaptionId` or `audioUploadId`, `proxyUploadIds` (not used by the new flow, see Q3),
  `request` {`contract_version`, `video` {`duration_ms`, `width`, `height`, `fps`, `source`}, `outputs` [{`ratio`,
  `crop` {x,y,w,h}, `caption_band` {y0,y1}}], `facecam_track`, `activity_map`, `chapters`, `text_colors`, `language`,
  `capabilities`, `options` {`sound_effects`}}. New fields (SUGGESTION, not decided): `request.flow` = `"v2"`,
  `request.switches` (object, S9), `request.event_log_duration_ms` (int, the event log's `video.duration_ms`).
  Response as today: `id`, `status`.
- `GET /public/v1/ai-edits/:id` (poll). Response as today plus (SUGGESTION, not decided): `stage` (string, the
  current step name of S7), `phone_task` (object or null), `words` (when the server transcribed: the phone's
  subtitle-file shape `{words:[{text,startMs,endMs,type}], segments:[...], language}`), `plan` (when READY),
  `sound` (when the sound answer is ready), `error`.
  `phone_task` = {`task_id` (string), `kind` (`"cut_broll"` | `"check_icons"` | `"measure_pictures"` |
  `"measure_openings"` | `"mix_check"`), `items` (list, per kind below)}.
- `POST /public/v1/ai-edits/:id/render-report` (as today; new fields for the post-render checks, step 34-35).
  Built in TA2-13 (the app's name, the server's receipt DTO has to accept it): one new field `post_render_checks` = {`ok`, `failed`,
  `checks` [{`name` (a code), `ratio`? (per-file checks run once per selected ratio), `ok`, `value`? (number)}]} (codes and numbers only,
  at most 60 entries). A server that refuses the field is sent the receipt again without it.
- `GET /public/v1/ai-edits/contract`, `GET /public/v1/ai-edits/quote` (as today).

New (SUGGESTION, not decided):
1. `POST /public/v1/ai-edits/:id/clef-windows` (round trip B). Request: `task_id`, `source_duration_s` (float, ffprobe
   format duration of the SOURCE), `windows` [{`t0_s`, `t1_s` (SRC seconds, 3 decimals), `upload_id` (string)}].
   Response: `accepted` (bool). Then poll: `stage` = `"clef_profile"` until done.
2. `POST /public/v1/ai-edits/:id/pause-labels` (round trip C, sync). Request: `phantom_word_idx` [int] (index into
   the transcript's words of type word), `pauses` [{`n` int, `kind` "start"|"pause"|"end", `before` int|null,
   `after` int|null (index into the SPOKEN words), `edge0_ms`, `edge1_ms` (SRC ms), `length_ms` int}].
   Response: `labels` ({"<n>": label} or null), `label_notes` [string], `warmup_words` (int, 0 = none),
   `warmup_note` (string).
3. `POST /public/v1/ai-edits/:id/plan-request` (round trip D, background job). Request: `cuts` (the whole cuts.json,
   S7 step 8, SRC ms), `trimmed` (Q6: the trimmed words and event log in OUT ms, or absent when the server maps them).
   Response: `accepted`. Then poll until `phone_task` or `plan`.
4. `POST /public/v1/ai-edits/:id/broll-results` (round trip E). Request: `task_id`, `clips` [{`chunk` string,
   `asset_id` "broll_<n>", `ok` bool, `why` string (when not ok), `cut` {`start` s, `take` s, `speed`, `loop` bool},
   `cut_ms` int}]. Response: `accepted`. Then poll.
   (`phone_task.kind` `"cut_broll"` items: {`chunk`, `n`, `asset_id`, `pexels_id`, `link`, `width`, `height`,
   `pexels_duration_s`, `cut_ms`}.)
5. `POST /public/v1/ai-edits/:id/icon-checks` (round trip F, a loop). Request: `task_id`, `checks` [{`picture_id`
   (decision id, e.g. "e7"), `query` string, `hits` [{`uuid`, `visible` bool}]}]. Response: `accepted`. Then poll.
   (`phone_task.kind` `"check_icons"` items: {`picture_id`, `query`, `hits` [{`uuid`, `url` (png_256 else png_128)}]
   in IconScout order; the phone stops a list after 8 visible hits}.)
6. `POST /public/v1/ai-edits/:id/picture-measures` (round trip G). Request: `task_id`, `assets` [{`asset_uuid`,
   `lottie` bool, `ms` int (Lottie only), `art` {`bbox` [x0,y0,x1,y1], `aspect`, `card` bool, `card_why`},
   `trimmed` {`asset_id` ("<uuid>-trim" or the uuid), `aspect`, `bbox`, `trimmed` bool}}]. Response: `accepted`. Then
   poll until `plan`.
   (`phone_task.kind` `"measure_pictures"` items: {`asset_uuid`, `url`, `lottie`, `ms` (when already known from the
   cache), `art` (when cached; then only the trim is made)}.)
7. `POST /public/v1/ai-edits/:id/gate-results` (round trip K). Request: `gate` "check_cuts", `ok` bool, `fails`
   [string]. Response: `go` ("render" | "stop", per Q15).
8. `POST /public/v1/ai-edits/:id/sound-request` (round trip H, background job). Request: `duration_s` (float, ffprobe
   format duration of the render, OUT), `voice_lufs` (float). Response: `accepted`. Then poll until `phone_task`
   `"measure_openings"` (items: the ordered music candidates {`file_id`, `url`, `start_s`, `beat_ms`, `loop_end_ms`,
   `duration_ms`}).
9. `POST /public/v1/ai-edits/:id/music-openings` (round trip I). Request: `task_id`, `openings` [{`file_id`,
   `start_s` (the nudged start), `deficit_db`}] in candidate order (the phone may stop at the first deficit <= 3.0 dB).
   Response: `accepted`. Then poll until `sound`.
   `sound` = {`seed`, `effects` [{`file_id`, `url`, `start_s`, `trim_from_s`, `play_s`, `fade_in_s`, `fade_out_s`,
   `volume_db`, `hit_s`, `cut`, `over_speech`}], `music` {`file_id`, `url`, `starts_in_track_s`, `segments`
   [[from_s, to_s]], `crossfade_s`, `volume_db`, `music_db`, `duck_db`} or null, `inhales_ducked_s` [[a,b]] (OUT
   seconds), `envelope` (Q22: absent when the phone computes it)}.
10. `POST /public/v1/ai-edits/:id/mix-check` (round trips J): NOT BUILT in v1 (K6 not ported, Q24 = b); kept for a later version. Request: `task_id`,
    `round` ("real" | "control_music" | "control_sfx" | "after"), `windows` [{`t0_s`, `t1_s`, `upload_id`}].
    Response: `accepted`; then poll for the next `phone_task` `"mix_check"` (remix instructions) or `sound`
    (with `mix_fix`).

Uploads (Clef clips, mix-check clips) use today's direct upload (`DirectUploader.uploadEditProxy`), giving
`upload_id`s. Transcription audio uses today's `uploadAudio`.

Every POST is idempotent per (`id`, `task_id` or stage): a repeat returns the stored answer, never a second job or a
second charge (S10, D6.1).

### S7. The step-by-step round-trip map, in the sim's exact order

The sim order (`run-all.py main()`): fetch -> 0b clef profile -> 0c clef stress -> 1 cuts -> 1c profile map -> 1d
stress map -> 1b abridge -> 2 text | effects | B-roll -> 3 variation -> 4 build-plan -> gates -> 5 render -> 5b cuts
sheet -> 6 sound -> 6a K6 -> 6b check-sound -> 6c check-cuts -> 6d lip-sync sheet.

Overview:

```
 0  START      phone: create (credits held, as today); words ready? ------------- [A] only when no transcript
 1  CLEF K2    phone: 10 s window clips of the SOURCE -> clef-windows -> server Clef job -> profile kept     [B]
 2  CUTS       phone: audio + frames, phantoms, pauses -> pause-labels -> server: label + warm-up calls      [C]
               phone: pick the cuts, cuts.json, time map
 3  PLAN       phone: plan-request -> server: map profile, abridge, [text | effects (plain|Clef) | B-roll]   [D]
 3b B-ROLL     (Heavy) poll: phone_task cut_broll -> phone downloads + cuts -> broll-results              [E]
 4  VARIATION  server: variation call; build-plan starts
 5  PICTURES   (Standard, Heavy) poll: phone_task check_icons -> phone visible_on_dark -> icon-checks     [F loop]
               server: Haiku pick, next tries, Lottie fallback
               poll: phone_task measure_pictures -> phone Lottie ms, art_of, trim -> picture-measures     [G]
 6  BUILD      server: build-plan to the end + word-sync and layout gates -> poll: plan
 7  RENDER     phone: check-cuts -> gate-results [K] -> render (captions as today) -> cut measures
 8  SOUND      phone: render length + voice loudness -> sound-request -> server: moments | music calls,  [H]
               picks -> poll: phone_task measure_openings -> phone opening check -> music-openings       [I]
               -> poll: sound -> phone: envelope, mix
 9  CHECKS     phone: [K6 not ported, Q24 = b] check-sound, audio lag, check-cuts again -> render-report
```

Round trips per level (A = only when no transcript; J is not used: K6 not ported in v1, Q24 = b):

| Name | API | Basic | Standard | Heavy |
|---|---|---|---|---|
| A | create + poll `words` (today's transcription) | if needed | if needed | if needed |
| B | `clef-windows` | no (Q2 = a) | yes | yes |
| C | `pause-labels` | yes | yes | yes |
| D | `plan-request` | yes | yes | yes |
| E | `broll-results` | no | no | yes, when clips were chosen |
| F | `icon-checks` (loop) | no | 0..N | 0..N |
| G | `picture-measures` | no | yes, when a picture got an asset | same |
| K | `gate-results` | yes | yes | yes |
| H | `sound-request` | yes (music only) | yes | yes |
| I | `music-openings` | yes | yes | yes |
| J | `mix-check` | no (K6 not ported, Q24 = b) | no | no |

Fixed round trips: Basic C, D, K, H, I = 5; Standard B, C, D, G, K, H, I = 7 plus the F loop; Heavy B, C, D, E, G,
K, H, I = 8 plus the F loop. Plus A when there is no transcript; K6 is not ported in v1 (Q24 = b), so no J rounds.
F loop size (sim logic, `build-plan.py asset_for`, `find`, `search`): per picture whose `icon:<visual>` key is not in
the asset cache, up to 5 query tries; every static-icon try that returns raw hits needs one phone check before the
Haiku pick; Lottie tries need none. Exactly as the sim: 0 to 5 F rounds per static icon, pictures one after another.
Batching is Q7.

---

#### Step 0: Start the edit and make the words ready (round trip A when needed)
- Levels: all. Switch: none.
- Sim file:function: `run-all.py:fetch` (event log `files/aiedit/logs/<NAME>.json`, subtitles
  `cache/subtitles/<NAME>.json`; no subtitles -> the run stops); `common.py` (`SUBTITLES`, `EVENTLOG`, `transcript`).
- Phone does: today's `AiEditRunner.upload` -> `TranscriptResolver.resolve`: wait for a running transcription (poll
  3 s); use the saved caption id (fetch the words when not on the phone, `CAPTION_WAIT_MS` 180 s, `keepWords`); no
  caption -> upload the audio (`uploadAudio`). Decided: in that case the server transcribes FIRST and the phone gets the
  words before the cuts.
- Phone sends: `POST /public/v1/ai-edits` (S6), with `audioUploadId` when there is no caption.
- Server API: create (sync). No caption: background job (today's `transcribeEdit` / `transcribeStep`), then the poll
  answers `words`.
- Server answers: `id`, `status`; later `words` (phone subtitle-file shape).
- Phone then: keeps the words in the subtitle cache (as `keepWords`), so the cuts and the caption painter use the
  same words.
- Waits for / parallel: nothing before. Everything after needs the words.
- On failure: as today (`NO_SPEECH` -> refund; caption gone -> audio; `TIMEOUT`).
- Same as sim? YES in mechanism. Word shape and confidence: D6.17.

#### Step 1: Clef K2 window clips and the profile (sim 0b) -- round trip B
- Levels: Standard, Heavy; Basic = Q2. Switch: `clef_profile` (SUGGESTION name; sim env `CLEF`).
- Sim file:function: `run-all.py:clef_profile_step(run,"--run")` -> `clef_profile.py:cmd_run` -> `profile_video`
  (`ffprobe_duration`, `windows`, `window_jobs`, `clef.ask_many`), `run_controls`, `build_profile` (`analyze`);
  `clef.py:proxy`, `ask`, `_transport`.
- Phone does: SOURCE duration = ffprobe `format=duration`. Windows (`clef_profile.windows`): under 6 s none; under
  10 s one window [0, dur]; else 10 s every 5 s while `s + 10 <= dur`, plus `[max(0, dur-10), dur]` when its start is
  >= 1.0 s after the previous start; 3 decimals. One clip per window exactly as `clef.proxy`: `ffmpeg -ss t0 -t
  (t1-t0) -i source -vf scale=-2:360,fps=15 -c:v libx264 -preset veryfast -crf 32 -c:a aac -ac 1 -b:a 48k
  -movflags +faststart` (<= 60 s, <= 16 MiB). Upload each clip.
- Phone sends: `clef-windows` {`task_id`, `source_duration_s`, `windows`}.
- Server API: background job. Layers in the sim's order: (1) window state (`window_state`): SOURCE words of type word
  with startMs in the window as `"<t - t0, 1 decimal>s <word>"`, none -> "A clip from a talk video."; (2) all
  window-stage questions of `clef_bank.json` (25) in one call per window; (3) Clef calls, 6 in parallel, timeout 90 s,
  one retry after 2 s on 429 / 5xx / network, invalid answers dropped, 3 failures in a row -> Clef off for the job
  (`FAIL_LIMIT`); (4) controls result (Q4; stored sim result: PASS energy, gesture, hesitant, calm, funny, tense,
  excited, sarcastic, mocking, playful, and the base family `mood`; FAIL key_point, heated; all others off);
  (5) analysis: z = (v - median) / max(MAD, 0.05); peak = z >= 1.0 and value >= floor (energy 1.5, other noul 0.5,
  moods 0.15); per-second arrays; video mood (>= 30 % of windows; calm counts at 0.7); voice energy.
- Server answers: poll `stage` leaves `"clef_profile"`; the profile (SRC seconds) is kept with the job.
- Phone then: nothing to do with it.
- Waits for / parallel: needs the source and the SOURCE words. The sim runs it before the cuts, one after the other;
  nothing in the cuts reads it (K4, K5 not ported). It must be done before Step 9. Side by side: Q5.
- On failure: no window answered -> no profile; the edit goes on without Clef (`cmd_run`; `run-all.py` catches it).
- Same as sim? Only with the sim's clips (Q3) and the same controls result (Q4).

#### Step 2: Clef K3 stressed words (sim 0c, 1d)
- Not ported (owner). `build-plan.py:snap_to_stress` and `sound.py` STRESS do nothing without the file. Same as sim
  for user videos (the stored K3 result is FAIL unless the video has the control phrases).

#### Step 3: Audio analysis of the source (cuts.py step 1)
- Levels: all. Switch: `silence_trim` (sim env `SILENCE_TRIM`).
- Sim file:function: `cuts.py:run`, `screen_facts`, `fetch_source`, `Audio.from_video`, `Audio.__init__`.
- Phone does: `screen_facts` from the SOURCE event log (strokes = brush strength >= 1.0; pulses < 1.0; board spans;
  slide times = slide_change starts + chapter t_ms > 0; `video.duration_ms`; facecam track; size). Audio: ffprobe
  a:0 `start_time`; `ffmpeg -map 0:a:0 -ac 1 -ar 16000 -f s16le`; prepend round(start_time x 16000) zeros; 20 ms
  frames: dB = 10 log10(mean(v^2)/32768^2 + 1e-12). Floor: 10th percentile over a sliding 10 s window, every 10
  frames; global floor = 10th percentile; gated when < -80 dBFS (then transcript times, 0.2 s pad). Speech runs:
  >= floor + 3 dB, kept when reaching floor + 6 dB, end pulled back to 30 dB under the last peak (last 50 frames),
  at least 3 dB.
- Phone sends / Server API: none. Waits for: Step 0. Parallel with Step 1 on the server.
- On failure: no video -> transcript times with the 0.2 s pad (sim note). Same as sim? YES with the same samples
  (D6.3).

#### Step 4: Frame analysis of the source (cuts.py step 2)
- Sim file:function: `cuts.py:Frames.from_video`, `Frames.sig`, `Frames.jump`.
- Phone does: ffprobe v:0 `packet=pts_time` (all packets, sorted, ms); `ffmpeg -vf scale=108:240,format=gray
  -fps_mode passthrough -f rawvideo`; counts must match. Boundaries = floor(pts). `end_ms = min(event log duration,
  ceil(last pts) + 34)`. Signatures: face circle box 16 x 16 means, rest 12 x 24 means (face box left out).
- Same as sim? YES with the same grey values (D6.3).

#### Step 5: Phantoms, word ends, pause probe (cuts.py steps 3-4)
- Sim file:function: `cuts.py:run` (`spoken`, `probe = find_pauses(..., lambda b, a: False)`), `word_ends`,
  `Audio.phantom`, `find_pauses`, `edges`.
- Phone does: word ends (`.`, `!`, `?` at the word end; else segments' text when token counts match; else none);
  phantom = whole span under floor + 3 dB; pauses = gaps >= 0.5 s + lead-in + tail; edges from speech runs (+-100 ms);
  blips < 60 ms; inhale = last inner sound ending <= 0.3 s before the next word and <= 0.6 s long; fillers off.
- Phone sends: the Step 6 request. Same as sim? YES.

#### Step 6: Pause-label call and warm-up call (cuts.py steps 5-7) -- round trip C
- Sim file:function: `cuts.py:run` -> `labels_prompt`, `ask` (cache = prompt sha256[:16], per run), `parse_labels`;
  (K5 `clef_edges` here: not ported, so `setting_up` = False); warm-up: k = first i+1 (i < min(3, words-1)) with gap
  after spoken word i >= 0.4 s, `warmup_prompt(first, False)`, `"warmup": "yes"` -> k words; (K4 `clef_pause_roles`:
  not ported).
- Phone sends: `pause-labels` {`phantom_word_idx`, `pauses`}.
- Server API: sync (or short job). Layers in order: (1) label call only when an inner pause exists:
  `labels_prompt` from the pauses, spoken words (tokens within 3000 ms before edge0 / after edge1, at most 12 each),
  word ends (question before; sentence end before), slide change within edge0-200 .. edge1+200; Haiku 5.5 effort high,
  max_tokens 64000, 600 s; (2) warm-up call only when k exists.
- Server answers: `labels`, `label_notes`, `warmup_words`, `warmup_note`.
- Phone then: Step 7.
- On failure: no answer or no usable JSON -> punctuation rules (`fallback_label`: "?" 0.7 s, sentence end 0.5 s, else
  2 x 0.2 s, x STYLE); unknown label -> `sentence_end`; no valid warm-up answer -> words kept.
- Same as sim? YES (prompts byte-identical, D6.2).

#### Step 7: Cut picking (cuts.py steps 8-9)
- Sim file:function: `cuts.py:pick` (`find_pauses` with real confidences, `Audio.style`, `protections`,
  `best_window`, `false_start`, `end_cut_start`, `TimeMap`).
- Phone does exactly `pick`: STYLE = median audio pause (>= 0.25 s) / 0.7, clamped 0.8-1.4, 1.0 under 8 pauses;
  keep = `LABEL_KEEP_S` x STYLE + rhythm 0.10 x (length - 0.8 s) capped 0.3 s; list beats share a keep; warm-up cut
  (first kept word - 0.6 s, >= edge0 + pad, frame-snapped); start keeps 0.6 s; end keeps 1.2 s, always drops the last
  0.3 s (`end_cut_start`); cut only when it saves >= 0.3 s; `best_window` (quiet points, room tone within 6 dB, -55 dB
  floor, 3 dB margin, face jump then quieter edges); false starts (2-4 words, cut off within 60 ms, gap >= 0.3 s, not
  `REDUP_LANGS`); no kept piece < 0.5 s; crossfade 30 ms (80 ms when the local floor > -50 dBFS); inhale keeps its
  last 0.2 s; fillers only with ASR confidence >= 0.6 both sides.
- On failure: no rule in the sim (an exception stops the run): Q15. Same as sim? YES.

#### Step 8: cuts.json, time map, trimmed inputs (cuts.py step 10)
- Sim file:function: `cuts.py:run` (cuts.json), `trimmed_inputs`; `timemap.py:TimeMap`.
- Phone does: cuts.json = `candidates`, `cuts` [{`src_start_ms`, `src_end_ms`, `reason` (<= 200 chars),
  `jump_cut`, `xfade_ms`}], `removed_ms`, `source_ms`, `output_ms`, `end_ms`, `style`, `style_pauses`,
  `removed_words`, `phantoms`, `inhales_kept_src`, `audio`, `pad_ms`, `notes`, `settings`. Trimmed inputs: words inside
  a cut removed; all other words, segments, activity, chapters, facecam track mapped to OUT ms; duration = output_ms.
  Who maps: Q6.
- Same as sim? YES.

#### Round trip D: `plan-request` (Steps 9-13; sim steps 1c, 1b, 2)
- Phone sends: `plan-request` {`cuts`, `trimmed` (Q6)}.
- Server: background job. Steps 9, 10, then 11 | 12 | 13 in parallel (the sim starts three processes and waits for
  all three).
- Server answers: Heavy with chosen clips -> `phone_task` `"cut_broll"` (Step 14); else the job goes on.

#### Step 9: Map the K2 profile to output time (sim 1c)
- Sim file:function: `clef_profile.py:cmd_map` -> `map_to_output` (window `out_s`, `peaks_out_s`, per-second arrays
  via `tm.o2s((k + 0.5) x 1000)`, `output_ms`). Server, pure code. No profile -> nothing. Same as sim? YES.

#### Step 10: Abridge the trimmed event log (sim 1b)
- Sim file:function: `abridge-events.py:abridge` (brush chunks <= 5000 ms apart join, any other event breaks it;
  "board shown" spans; other events with spaces; seconds rounded half up, 2 decimals, `Decimal`). Server. Same as sim?
  YES (rounding D6.2).

#### Step 11: Text call
- Levels: all. Switch: `text_overlays` (SUGGESTION name); K7 part `mood_to_text` (sim env `CLEF_MOOD_TO_TEXT`).
- Sim file:function: `run-textovertlay-suggets.py` (`text_seconds`, `busy_text`, `mood_block`, `INPUT`), `common.ask`.
- Server: one Haiku call. Input: TRANSCRIPT (`common.transcript` on the trimmed words: a sentence ends at `.`, `?`,
  `!`, `।`, a gap >= 1200 ms, or a line over 5000 ms at a gap >= 350 ms), K7 KNOWN MOOD
  (`clef_profile.known_mood_section("text")`), BUSY, text seconds "1.5 to <x_pop max_duration_ms / 1000>".
- On failure: a failed text call stops the sim run: Q14. Same as sim? YES.

#### Step 12: Effects call (plain, Clef second call, merge)
- Levels: all (Basic without pictures, Q27). Switches: `effect_collection`, `effect_<id>`, Clef as Step 1.
- Sim file:function: `run.py __main__`, `effects_prompt(EC_MENU_SEED)`, `collection_menu`, `still_text(gate=True)` ->
  `gate_still_stretches` -> `layout.idle_context`, `layout.idle_stretches`; `no_picture_windows` ->
  `Layout.no_picture_windows`; `moment_rows`; `mood_section`; `clef_prompt`; `parse_effects`; `merge_effects`; `check`.
- Server layers in order: (1) menu: ON ids with `best_use` and `menu_name`, `EC_ROW_ORDER`, sections FACE /
  TRANSITIONS / CAMERA / LOOK, rows of each section shuffled by ONE `random.Random(0)` across the sections in order;
  (2) PICTURES block (ICON 1-1.5 s, ANIMATED CLIP 2-4 s, `i_scale_pop` cap and cooldown); (3) RULES (still limit,
  first-free 1.0 s, pictures 3 per 60 s); (4) TRANSCRIPT, ACTIVITY, STILL STRETCHES (slide changes, strokes, pulses,
  board show/hide, jump-cut punch times; "needs at least max(1, ceil((b - a - limit) / 4.5))"), NO PICTURE, format;
  (5) plain call; when SPEAKER MOMENTS (gesture and the 4 peak moods; key_point failed) or a K7 section exist, the Clef
  prompt call in parallel; (6) `merge_effects` (additive; Clef items within +-0.5 s of a moment span, no same id within
  1 s, no start within 1 s unless allowed, cap, cooldown, no ACTIVITY overlap unless a face move; pictures only with a
  mood section and the picture checks); (7) `check` prints only.
- On failure: plain fails -> run stops (Q14); Clef call fails or bad JSON -> plain kept.
- Same as sim? YES with a byte-identical prompt (Python shuffle, D6.2).

#### Step 13: B-roll call and Pexels pick (C5)
- Levels: Heavy. Switch: `apply_broll`.
- Sim file:function: `broll.py:run` -> `chunks`, `broll_max`, `fact_line` (`Layout(captions=False)`), `prompt`,
  `common.ask`, `parse_answer`, `window_for`, `pick_for_choice` -> `pexels_pick` -> `pexels_search`, `best_file`.
- Server layers in order: (1) chunks: whole sentences in [3000 ms, output - 5000 ms], 8-12 s, ending at a sentence end;
  middle < 6000 ms -> no call; max = 1 up to 60 s, else max(1, int(1.5 x s / 60 + 0.5)); (2) one Haiku call (5
  signals 1-10, average < 5 = needs B-roll; choices); parse (lowest score first, at most max); window = anchor -
  150 ms to the sentence end, 2000-4000 ms; (3) per choice in order: Pexels search `show` then `show_backup`
  (portrait, large, 15/page); skip not portrait, below 1080x1920, an id already used, no mp4 variant exactly
  1080x1920; prefer Pexels duration >= need + 1 s, else the first valid one.
- Server answers: `phone_task` `"cut_broll"` (S6 item 4).
- On failure: the B-roll step never stops the run; failed search -> next query; none -> skipped.
- Same as sim? Partly: the sim adds an id to `used` only after its cut succeeded (Q11).

#### Step 14: B-roll download and cut (phone) -- round trip E
- Levels: Heavy. Switch: `apply_broll`.
- Sim file:function: `broll.py:download`, `probe_duration`, `cut_plan`, `ffmpeg_cmds`, `cut_clip`.
- Phone does (decided): stream the file to the cache folder with resume; refuse > 100 MB or < 2 x size free; probe
  the duration (ffprobe v:0 format duration); `cut_plan`: usable = dur - 1.0 s; usable <= 0.1 -> "too short to use";
  usable >= length -> start 0.5 + (usable - length) / 2, speed 1.0; else f = length / usable: f <= 1.25 -> slowed by f
  (`setpts=(PTS-STARTPTS)*f`); else slowed 1.25 and looped (`-stream_loop -1`, hard jump); scale up + centre crop
  1080x1920, 30 fps, yuv420p, H.264 (sim: libx264 medium CRF 20, maxrate 8M, bufsize 16M, GOP 30), no audio,
  faststart; keep `broll_<n>.mp4`; delete the original.
- Phone sends: `broll-results`.
- Server answers: the next `phone_task` (check_icons / measure_pictures) or the plan.
- Waits for: Step 13. The sim starts the variation call only after the B-roll step has finished (Q12).
- On failure: skip that clip, logged (decided). Same as sim? YES except the encoder (Q13) and `used` (Q11).

#### Step 15: Variation call (sim 3)
- Sim file:function: `run-variation.py:main` -> `core_items` (`common.word_time`, `keep_motion_gaps`), `options_for`,
  `build_prompt`, `ask`, `answer_json`, `validate`.
- Server: items t1.. and e1..; word timing (text, icon, animated_clip, f_hero, v_punch_in, v_push_in start 0.15 s
  before the anchor word; exact match, then SequenceMatcher >= 0.8; nearest to the model time); a motion effect over
  1.0 s from its anchor keeps the model time; `keep_motion_gaps` (still limit, a move counts its first 2 s); options
  from contract + capabilities (code-owned params never offered); one Haiku call; `validate` (wrong / missing ->
  default).
- On failure: a failed call or no JSON stops the sim run (Q14). Same as sim? YES.

#### Step 16: build-plan start
- Sim file:function: `build-plan.py:build_with_picture_priority` -> `build_pass` -> `main`: `load_cuts` (CUT_POINTS =
  OUT ms of jump cuts), `clear_entrances` (entrance within 0.4 s of a cut -> nearest clear word of the sentence, else
  left out), `enforce`, length clamps. Server. Same as sim? YES.

#### Step 17: Picture search, visible_on_dark, pick, Lottie fallback -- round trips F (loop)
- Levels: Standard, Heavy. Switch: `pictures` (SUGGESTION name).
- Sim file:function: `build-plan.py:main` (`asset_for` for every picture before placement) -> `asset_for` -> `find` ->
  `queries`, `search`, `visible_on_dark`, `pick`.
- The sim's logic: (1) cache key `icon:<visual>` / `lottie:<visual>` in `asset-cache.json`: a hit skips search and
  pick; (2) `queries`: drop icon/animation/symbol; tries = all words, last 2, first 2, last word, first word, no
  repeats; (3) per try: IconScout `/v3/search` (item, icon or lottie, per_page 20, page 1; static: price free); a
  static hit is kept only with uuid, name, png_256 (else png_128) AND `visible_on_dark` (PNG -> 64x64 RGBA; drawn =
  alpha > 128; true when > 50 % of drawn pixels have max(r,g,b) > 90; download error -> false), checked in order,
  stop at 8 kept; a Lottie hit needs uuid, name, a thumb ending .mp4; (4) kept hits -> one Haiku pick (static as
  images by URL, Lottie by name; -1 or no number -> next try); (5) static with no pick -> the Lottie loop; an
  animated_clip has no fallback; (6) the cache entry is written.
- Phone does: `visible_on_dark` on the task's hits, in order, until 8 pass.
- Phone sends: `icon-checks`. Server: search (server key) -> `phone_task` `"check_icons"` -> pick -> next.
- Server answers: more `check_icons`, or `measure_pictures`, or the plan (no picture got an asset).
- On failure: hit error -> not kept; no pick -> picture left out; an IconScout HTTP error or a failed pick call STOPS the
  sim run (Q10).
- Same as sim? YES in logic; cache Q9; pixel parity D6.3; batching Q7.

#### Step 18: build-plan step 1: the effects
- Sim file:function: `build-plan.py:main` step 1 (`stroke_box`, spotlight box +-0.03 / 0.02, face direction,
  `smooth_length` within `smooth_duration_ms`, 0.2 s before the next camera / face / transition item, SHRINK levels).
  Server. Same as sim? YES.

#### Step 19: art_of, trim_asset, Lottie length (phone) -- round trip G
- Levels: Standard, Heavy.
- Sim file:function: `build-plan.py:asset_for` (Lottie ms by ffprobe, default 2 s), `place_pictures` (per picture:
  `art_of`, cache write, `trim_asset`, `picture_geometry`).
- Phone does: Lottie ms = ffprobe `format=duration` x 1000 of the mp4 URL. `art_of` (skipped when the cache has art):
  static = the PNG's RGBA; Lottie = 3 frames at 25/50/75 % of ms, `ffmpeg -ss t -i url -frames:v 1 -vf
  colorkey=0xFFFFFF:0.1:0.1 -pix_fmt rgba`; every 2nd pixel; ring = outer 4 %; drawn alpha > 128; dark max(r,g,b) <=
  90; bbox (+2); key_failed = ring opaque share > 0.5; card = key_failed or dark share > 0.35; read error -> bbox
  [0,0,1,1], aspect 1.0, card true. `trim_asset` (not when the key failed): static: alpha > 16 bbox grown by
  round(0.04 x longer side), transparent canvas, PNG `<id>-trim`; Lottie: mp4 kept as `<id>-trim`, frames keyed,
  24 fps, width min(512, iw), first 6 s, union bbox of alpha > 16, every frame cut to the grown union into
  `<id>-trim.frames/`; new art = box aspect, padding bbox, trimmed true; error -> untrimmed. Keep the files for the render.
- Phone sends: `picture-measures`.
- Server answers: poll -> `plan` (after Steps 20-25).
- Waits for: Step 17. In the sim this runs inside the placement loop; the numbers depend only on the asset, so they are
  the same when measured once before placement; the sim repeats `trim_asset` in every picture-priority pass (same
  result).
- Same as sim? YES with pixel parity (D6.3). Merge with F: Q8.

#### Step 20: Place the pictures on the top band
- Sim file:function: `build-plan.py:main` (`Layout(RECORDING, plan_items=items, captions=False)`, `cut_points`,
  `cap_pictures`), `place_pictures` (`band_plan`, `band_times`, `band_size`, `band_blockers`, `band_bottom`,
  `band_spacing`, `make_room`, `alternative_anchors`, per-minute cap, key per section); `i_scale_pop` items (`icon_image`
  / `icon_video` with `native_duration_ms`; `fit` speed_up = min(contract `speed.clip_max_factor` (3 in the current
  contract.json; 2.5 only as the code fallback), ms / item length)).
- Numbers: enter 300 / exit 220 ms (slide); hold 1.5-3.5 s; exit in a word gap; S = min(0.70 x usable / art_h,
  0.62 / art_w, 0.62, usable / kh) raised to >= 0.18; usable = (bottom - 0.10) x out_h / out_w; reject art < 180 px
  or no fit; anti-flicker 2 s; 3 per 60 s; second key in a section -> supporting. Captions: `captions=False` (decided).
- Server. Same as sim? YES.

#### Step 21: Texts
- Sim file:function: `build-plan.py:place_texts`, `text_zone`, `alt_text_slot` (rule A; >= 1.5 s; 0.2 s after a
  picture; zone clear of face, title, ink and never below the face's top, every 40 ms; else another word of the
  sentence; else dropped). Server. Same as sim? YES.

#### Step 22: Late guards and code variations
- Sim file:function, in order: `entrance_on_cut`, `snap_to_stress` (no-op), `first_second_guard`, `vary_zoom_blurs`
  (0.85 / 1.15), `vary_alternating`, `vary_pace` (tr_push, f_step_aside, l_light_leak `varied`; tr_dip_color `flash`
  200 ms), `first_second_guard` again. Switches: `first_second_guard`, `effect_variations`, `nonlinear_pace`. Server.
  Same as sim? YES.

#### Step 23: Place the B-roll clips
- Sim file:function: `build-plan.py:place_broll` (lowest score first; no clip / anchor not found / window + 300 ms >
  cut_ms + 1 / clip missing (production: `ok` false) -> skipped; `broll_blockers` -> rejected; a placed clip drops
  overlapping video, transition, text, picture items and a rule-A text that followed a dropped picture; item `b_roll`
  {`asset`, `clip_in_ms` 0, `fade_ms` 150}; asset {id, url (Pexels link), kind video, native_duration_ms = cut_ms}).
  Server. Same as sim? YES.

#### Step 24: Finish the plan, picture-priority passes
- Sim file:function: `build-plan.py:main` (sort, ids e1.., plan dict, `cut_structure`: punch 1.00 <-> 1.10 per jump
  cut, reset by a face move), `build_with_picture_priority` (one pass smooth off; then up to 13 passes smooth on,
  shortening then dropping the nearest stretched zoom of a picture the reference placed; `SHRINK_ROUNDS = 12`). The
  sim writes `"level": "heavy"` always (Q26). Server. Same as sim? YES.

#### Step 25: Gates on the plan (server part)
- Sim file:function: `run-all.py:gates` (`check=True`: a failure stops the run): `check-word-sync.py`,
  `check-layout.py` (captions False; idle WARN only under the collection); self-tests (Q17). Server runs word-sync and
  layout before it answers the plan. On failure: Q15.
- Server answers: poll `plan` {plan.json} + `assets`.

#### Step 26: check-cuts before the render (phone) -- round trip K
- Sim file:function: `run-all.py:gates` -> `check-cuts.py` (needs the SOURCE audio and frames).
- Phone does: check-cuts checks 1-13 on its own data (Q16). Phone sends: `gate-results`. Server answers: `go`.
- On failure: Q15.

#### Step 27: Render (sim 5)
- Sim file:function: `run-all.py:render_step` -> `sim-runs/staged/render.sh` (debug `TestPlanRenderActivity`, pushed
  trimmed assets, no captions).
- Phone does: today's `AiEditRunner.render` (`PlanParser.parse`, `painterFor` (captions, unchanged), `AssetCache.ensure`
  (a file already present is used: the Step 19 trims and the Step 14 cuts must be in the asset folder under the plan's
  ids), `Engine.render` per enabled ratio).
- Same as sim? Layout YES; burned captions are the decided, untouched production behaviour; ratios D6.5.

#### Step 28: Cut measures on the render (sim 5b)
- Sim file:function: `cuts.py --sheet` -> `measure_run` (room step and click per jump cut on the render's voice track,
  48 kHz, 10 ms window, 6 dB) + `sheet` (a picture for the owner). Phone. Used in Step 35. Q23.

#### Step 29: Sound inputs measured on the render (sim 6, first lines) -- round trip H
- Levels: all (Basic: music only). Switches: `sound_effects`, `music_bed` (SUGGESTION names).
- Sim file:function: `sound.py:main`: `ffprobe_duration(render)`, `loudness(render)` (EBU R128 integrated of
  `pan=mono|c0=0.5*c0+0.5*c1,ebur128`, plain ebur128 for mono).
- Phone sends: `sound-request` {`duration_s`, `voice_lufs`}.
- Same as sim? YES (the sim measures loudness after the calls; no pick reads it).

#### Step 30: Sound calls and picks (server)
- Sim file:function: `sound.py:main` -> `visuals`, `moments_prompt`, `music_prompt`, `call` (parallel), `place_moments`,
  `pick_effects`, `pick_music` (shortlist and order).
- Server layers: cap = max(1, int(duration // 10)); moments call (not at Basic) | music call; `place_moments` (anchor
  word or visual within 1 s; none in the first 0.5 s; not over a drawing; not within 0.3 s of a jump cut; 3 s apart;
  cap); `pick_effects` (moment, mood, intensity only steps down, big <= 1 and in a pause, human voice only in a pause,
  <= 1.5 s on speech, <= 4 s, K1 tags: bottom 25 % `professional` out, `character` soft/neutral +1; whoosh +2 on a move;
  ties -> `rng_fx.choice` of the top, sorted by id); effect volume_db = voice_lufs - {subtle 8, clear 5, big 3} -
  (3 over speech) - file lufs; `pick_music` (vocals out; K1 vocals >= 0.5 / bed < 0.5 out, put back under 5; energy
  low 0.50 / medium 0.62 widened 0.04, 0.08, 1; `start_point`, `steadiness`; limits (8,6),(10,8),(14,10),none; score;
  top 5; order = `rng_mu.sample`). Seeds: Q20.
- Server answers: `phone_task` `"measure_openings"` (ordered candidates).
- On failure: a failed moments / music call or bad JSON stops the sim run (after the render): Q14.
- Same as sim? YES with the Python random port and the same seed.

#### Step 31: Music opening check (phone) -- round trip I
- Sim file:function: `sound.py:pick_music` (first candidate with deficit <= 3.0 dB wins; none -> the closest),
  `opening_start`, then `music_segments`.
- Phone does: `opening_start` per candidate in order: decode (16 kHz mono) from the start point for 8 + 2 + 2 x beat +
  1 s; k = 0..7 quarter-beat nudges (stop when start + d > loop end - 8); body = power over [d+2, d+10]; opening =
  first 0.5 s with the 0.3 s fade-in ramp, skipping the first 50 ms; deficit = body - opening; keep the smallest.
  Decode error -> (start, 0.0).
- Phone sends: `music-openings`. Server answers: poll `sound` (music volume_db = voice_lufs - 16 + 6 - file lufs;
  segments joined at loop points with crossfade >= 0.05 s, 0.5 s without loop points).
- Phone may apply the rule itself instead: Q19. Same as sim? YES.

#### Step 32: Envelope, inhale duck, mix (phone)
- Sim file:function: `sound.py:duck_envelope` (cuts on: lift only in pauses >= 1.8 s, attack 0.4 s, release 0.3 s;
  first-word dip 0.4 s; hold 0.25 s; down 0.10 s; 1000 Hz int16 WAV), inhales from `inhales_kept_src` mapped to OUT
  (-6 dB), `mix` (voice unity, mono to both channels `pan=stereo|c0=c0|c1=c0`; effects trimmed from lead silence,
  afade, adelay; music segments, acrossfade qsin, fade in 0.3 s, out 3 s, times the envelope; `amix normalize=0`;
  `alimiter limit=-2 dBFS level=0 attack=5 release=60 latency=1`; AAC 192k 48 kHz; stems for check-sound).
- Phone downloads the chosen files from R2 (`AI_EDIT_SOUNDS_BASE_URL`), computes the envelope (Q22), mixes (Q18).
- Same as sim? YES only with the same chain (Q18).

#### Step 33: K6 final mix check (sim 6a) -- NOT PORTED in v1 (owner 2026-12-03, Q24 = b; the mix stays as Step 32 made it)
- Sim file:function: `clef_mix.py:run_check`: 10 s windows, 10 s hop over the final mix (a tail < 6 s joins the last);
  clips by `clef.proxy`; questions music_loud, sfx_jarring; self-control per run: music +10 dB remix of the highest
  music_loud window, effect +10 dB remix of the loudest effect's window, asked again; family ON when rise >= 0.25;
  music_loud >= 0.6 -> music -2 dB there (0.3 s ramps); sfx_jarring >= 0.7 -> that effect dropped; one remix, one
  re-check; failure -> mix unchanged.
- If ported: `mix-check` rounds: real -> control remixes -> fix remix -> re-check (at least 3).

#### Step 34: check-sound and the audio-lag gate (sim 6b)
- Sim file:function: `check-sound.py` (files and rules; timing within 30 ms; music level under speech: median within
  5 dB of -16, 95th percentile <= 7 dB over it, >= 8 dB under the voice, audible in the first 0.5 s; outputs; true
  peak <= -1 dBTP; voice within 0.5 dB of the plain render; clicks and room step at jump cuts; lift only in long pauses;
  audio lag of the plain render and the mix vs the SOURCE within +-15 ms over 0 .. first cut - 0.2 s, >= 2 s
  (`lagprobe.py`)). A failure stops the sim run. Phone. Q23.

#### Step 35: check-cuts again, lip-sync sheet (sim 6c, 6d)
- Sim file:function: `check-cuts.py` (all checks, now check 14 on the render and the sound-effect cut guard);
  `cuts.py --lipsync` (a picture). Phone; results in `render-report`. Q23.

#### Step 36: Final files
- Sim: `render_9x16_sound.mp4` (+ sfx-only, music-only, stems, sheets). Production: the mixed output per enabled ratio,
  registered as today (`AiEditRunner.register`), `render-report` as today. Extra versions: SUGGESTION (not decided)
  only the full mix.

### S8. Levels (from the accepted table only)

| Step | Basic | Standard | Heavy |
|---|---|---|---|
| 0, 3-10 words, cuts, maps | yes | yes | yes |
| 1 Clef K2 | Q2 (today Basic sends no proxies; server `LEVEL_RULES.basic.perception` is false) | yes | yes |
| 11 text call | yes | yes | yes |
| 12 effects call | yes, no pictures (Q27), still limit 8 s | yes, still limit 6 s | yes, still limit 4 s |
| 13-14, 23 B-roll | no | no | yes |
| 15 variation | yes | yes | yes |
| 17, 19, 20 pictures | no | yes | yes |
| 16, 18, 21, 22, 24-28 | yes | yes | yes |
| 30 sound effects | no | yes | yes |
| 30-32 music bed | yes | yes | yes |
| 33 K6 | Q24 | Q24 | Q24 |
| captions | as today | as today | as today |

The still limit is read in the sim from `layout.IDLE_GAP_MAX_S` by `run.py effects_prompt`, `still_text`,
`gate_still_stretches`, `run-variation.py keep_motion_gaps`, `check-layout.py` (idle WARN). `still_text` divides by a
fixed 4.5 s (Q27). contract.json `levels` and per-effect `min_level` are never read by the sim (Q26).

### S9. Feature switches

Single source §13: every feature has its own switch, decided by the app; "off" = the step is skipped (old paths are
not ported). Sim env switches: `SILENCE_TRIM`, `CLEF`, `CLEF_MOOD_TO_TEXT`, `SMOOTH_ZOOM`, `EFFECT_VARIETY` (off
under the collection), `ZOOM_BLUR`, `EFFECT_COLLECTION`, `EC_EFFECTS` (the ON list, default 17 ids:
f_roll, f_step_aside, f_dodge, f_hero, y_face_grow_slide_shrink, y_slide_grow_face_shrink, tr_whip, tr_push,
tr_dip_color, tr_flash_cut, v_push_in, v_spotlight, l_rgb_glitch, tr_zoom_blur, v_crash_zoom, tr_focus_in,
l_light_leak), `EFFECT_VARIATIONS`, `NONLINEAR_PACE`, `FIRST_SECOND_GUARD`, `APPLY_BROLL`. Today's request sends
only `options.sound_effects`. Names and the `request.switches` object: Q25.

### S10. Failure rules (the sim's own; production differences are QUESTIONS)

| Where | Sim rule (file:function) | Production |
|---|---|---|
| No transcript | run stops (`run-all.py:fetch`) | decided: server transcribes first |
| Clef call / profile | 1 retry; 3 in a row -> off; no answer -> no profile (`clef.py`, `clef_profile.cmd_run`) | same (Clef ON rule) |
| Pause labels | no answer -> punctuation rules; unknown label -> sentence_end (`cuts.py:run`, `parse_labels`) | same |
| Warm-up | no valid answer -> words kept | same |
| Text / effects plain / variation / sound calls | the run stops (`common.ask` raises) | Q14 |
| Effects Clef call | plain answer kept (`run.py`) | same |
| B-roll call / search / download / cut | skipped, the edit goes on (`run-all.py`, `broll.py:run`) | same (decided for download/cut) |
| IconScout error / pick call error | the build and the run stop (`build-plan.py:search`, `pick`) | Q10 |
| visible_on_dark error | hit not kept | same |
| art_of / trim error | fallback art / untrimmed asset | same |
| Gates before render | run stops (`run-all.py:step check=True`) | Q15 |
| check-sound / post-render checks | run stops (files exist) | Q23 |
| K6 | skipped, mix unchanged | Q24 |
| opening_start decode error | (start, 0.0) | same |

Every POST is idempotent per edit and task; a repeat returns the stored answer (no second job, no second charge).

### S11. The plan JSON is the contract

- `plan.json` as `build-plan.py:main` writes it: `contract_version`, `plan_version` 1, `session_id`, `level`
  (Q26), `video.output_duration_ms`, `structure` {`cuts` [{`src_start_ms`, `src_end_ms`, `reason`, `xfade_ms`,
  `punch`}], `cut_punch` [{`t_ms`, `scale`, `why`}], `speed_segments` []}, `facecam_track` (OUT ms), `captions`
  {`effect` "c_word_highlight", `emphasis_words` []}, `palette`, `warnings`, `items` [{`id`, `layer`, `effect`,
  `target`, `start_ms`, `end_ms` (OUT ms), `params`, `position`, `component`, `reason`}], `assets` [{`id`, `url`,
  `kind`, `native_duration_ms`}].
- The phone parses it with `PlanParser` and renders exactly what it says (variations included; a missing param = the
  registry default). The phone never changes it. The server keeps the served plan (byte for byte) so a re-render is
  identical; the render report carries its sha256 (today's `RenderReceipt`).
- The registry the server uses mirrors `app/src/main/assets/aiedit/contract.json` and the capabilities the request
  sends (single source §6).

### S12. Caches, seeds, determinism

| What (sim) | Where in the sim | Key | Effect on output | Production home |
|---|---|---|---|---|
| Asset cache | `sim/asset-cache.json`, shared by ALL runs and videos (56 entries) | `icon:<visual>` / `lottie:<visual>` -> {id, name, url, lottie, ms, art} | a repeated visual skips search and pick and reuses the art | Q9 |
| Pause label / warm-up answers | run folder (`output-cut-labels.txt`, `output-cut-warmup.txt`) | sha256(prompt)[:16] | within one run only | SUGGESTION (not decided): per job |
| Clef answers | `<run>/clef/` | sha256(clip bytes + state + questions) | within one run | SUGGESTION: per job |
| Clef controls | `build/clef-controls/cache` (32 files) | same | K2 families fixed for all videos | Q4 |
| K1 sound tags | `sounds/clef_tags.json` | per file | music and effect picks | server data (Q21) |
| B-roll downloads | `sim/broll-cache/<id>.mp4` | Pexels id | none | decided: phone cache, deleted after the cut |
| Trimmed pictures | `<run>/assets/` per build | asset id | none | phone asset folder |

Seeds:
- `common.EC_MENU_SEED = 0`: ONE `random.Random(0)`, `shuffle` per menu section in order (`run.py:collection_menu`). The
  server must reproduce Python's Mersenne Twister and `shuffle` exactly.
- Sound: seed = `zlib.crc32(run folder name) % 100000`; `rng_fx = Random(seed)` (`choice`), `rng_mu = Random(seed + 1)`
  (`sample`) (`sound.py:main`). The folder name has a timestamp, so the sim's seed changes every run (Q20).
- `vary_zoom_blurs`, `vary_alternating`, `vary_pace`: alternation, no seed.
- Model answers are not deterministic (D6.13).

### S13. WHAT IS DIFFERENT IN PRODUCTION FROM THE SIM ENVIRONMENT

For every difference: (a) the difference, (b) how it could change the output, (c) ACTION FOR IDENTICAL OUTPUT --
RECOMMENDATION (not decided), (d) how to verify it is the same. "The sim run of the same recording" = `run-all.py` on
the same recording; for model-dependent parts use the replay harness of D6.13 (feed the sim run's saved model answers
into the production code), because two model calls never answer the same.

D6.1 One PC vs phone + server.
- (a) Sim: one process, local files (`run-all.py`). Production: 5 to 8 round trips plus loops; network loss; the app
  can be killed or the phone can sleep; the app stops polling after 15 min (`AiEditRunner.GIVE_UP_MS`) while a sim edit
  takes about 7-8 min per 50 s of video; today's Temporal activities have 2-15 min timeouts.
- (b) A timeout or lost stage fails the edit; a repeated POST could start a second job or charge twice. The decisions
  themselves do not change.
- (c) Every POST idempotent per (`id`, `task_id`); every stage result stored with the job; the phone resumes from its
  stored stage (as `AiEditJob` stages do today); the poll give-up counts per stage; Temporal timeouts sized from
  measured stage times.
- (d) Kill the app in every stage on the test phone; the final plan.json must be byte-identical to an uninterrupted
  run with the same saved answers; one charge only.

D6.2 Python -> TypeScript (server) and Java (phone).
- (a) Traps: Python `round()` half-to-even vs JS `Math.round`; `//`; prompt formatting (`{:.1f}`, `{:g}`, `{:.2f}`;
  JS `toFixed` differs in edge cases); `Decimal` ROUND_HALF_UP (`abridge-events.sec`); sort stability; regex
  (`re` vs JS, Unicode `\w`, `unicodedata.normalize` in `common.norm`); `difflib.SequenceMatcher.ratio`
  (`common.find_anchor`); `random.Random(0).shuffle`, `Random(seed).choice`, `.sample`; `zlib.crc32`; `json.dumps`
  key order and spacing (prompts, cache keys); `hashlib.sha256`.
- (b) One different prompt byte gives another model answer; one different rounding moves a cut, a window or a picture.
- (c) Port Python's MT19937 with `shuffle`, `choice`, `sample` bit-exact; port `:g` / `:.Nf` formatting and
  `SequenceMatcher.ratio`; golden tests: for the reference and the newest recording every prompt must be
  byte-identical to the sim run's saved prompt for the same input, and every pure function (TimeMap, abridge, chunks,
  band_size, smooth_length, merge_effects, place_moments, pick_effects, ...) must equal the Python output on fixtures.
- (d) Byte diff of prompts against the sim run folders; diff of plan.json from the same `decisions.json` (sim
  `--from-decisions`).

D6.3 Media tools (ffmpeg/ffprobe/PIL on the PC vs the phone).
- (a) Sim: PC ffmpeg/ffprobe and PIL (`cuts.Audio.from_video`, `Frames.from_video`, `visible_on_dark`, `art_of`,
  `trim_asset`, `clef.proxy`, `broll.ffmpeg_cmds`, `sound.loudness`, `opening_start`, `mix`, `lagprobe`). Phone:
  `ffmpeg-kit-full 8.1.7` (another ffmpeg version; no libx264) and MediaCodec / MediaExtractor / Bitmap. Points: AAC
  decode and resampling to 16 kHz mono; `start_time` lead; grey conversion and scaling to 108x240; PNG decode
  (Android Bitmaps are premultiplied: alpha near 128 / 16 and the `> 90` test can flip); colorkey vs `AssetKeyer`;
  EBU R128; the Clef clip and B-roll encoders.
- (b) A moved cut point, a changed phantom, a flipped `visible_on_dark` or card, another picture size, other Clef
  answers.
- (c) Run the sim's exact ffmpeg / ffprobe command lines through ffmpeg-kit on the phone (decode, scale, colorkey,
  ebur128, setpts, stream_loop, acrossfade, amix, alimiter); read PNG pixels unpremultiplied (or through ffmpeg
  `-pix_fmt rgba`); for byte-identical clips use a GPL ffmpeg-kit build with libx264 and the sim's settings (Q3, Q13:
  licence); pin the ffmpeg version and compare it to the PC's.
- (d) Phone parity suite: the source audio dB array, the grey frames, cuts.json, the art numbers of the 56 cached
  assets, voice LUFS must equal the sim's for the same files.

D6.4 Devices.
- (a) Sim: one phone (24117RN76G); `AudioPath.CODEC_DELAY_FRAMES = 2048` measured there. Production: other encoders
  (AAC priming), 44.1 / 48 kHz, mono / stereo, variable frame rate, resolutions, memory, CPU, heat, storage.
- (b) Audio lag beyond +-15 ms, wrong frame boundaries, out-of-memory on full-video analysis, slow edits.
- (c) Measure the AAC priming per device (or read it from the encoder); stream the analysis; take frame times from the
  real packets (as the sim does, so VFR is handled); a 3-4 phone test matrix.
- (d) Step 34 audio lag and the parity suite on each test phone.

D6.5 Output ratios.
- (a) Sim: placed and checked for 9:16 only (single source §5b: "4:5 and 1:1 are for the port"). Production renders
  every enabled ratio (`AiEditRunner.render`).
- (b) In 4:5 and 1:1 the phone's keep-out may shift overlays; the sound is measured on one render.
- (c) The 9:16 output is identical to the sim's when the plan is placed for 9:16 exactly as the sim; the other ratios
  are outside what the sim tested (Q32); the sound is measured on the 9:16 render and the same mix goes to every ratio.
- (d) 9:16 frame strips vs the sim run; other ratios reviewed by the owner.

D6.6 Video length and language.
- (a) Sim: 50-70 s English recordings. Production: longer videos (the server's `to-build/tasks.md` notes today's prompt
  caps, 6000 / 8000 characters, cut a long transcript) and other languages (`cuts.REDUP_LANGS`; single source §11).
- (b) Longer prompts and model times (600 s), more Clef windows, more pictures; `cuts.SENTENCE_END` has no `।` while
  `common.SENTENCE_END` has it.
- (c) No prompt cap in the ported prompts (the sim has none), so the prompt equals the sim's for any length; a
  maximum length for v1 set by the owner (Q31); test one 3 min and one non-English video in the sim AND production.
- (d) Same recordings through the sim and production; compare prompts, cuts, plan.

D6.7 Recordings without an event log or chapter regions.
- (a) Sim: every test recording had a log; the reference used a fixture (`layout.fixture_extra`,
  `sim-runs/staged/fixtures`). Production: imported or older videos (`source: imported`, empty activity_map).
- (b) No face keep-out, no titles, no slide changes.
- (c) Use exactly the sim's no-log code paths (`video_facts`, `Layout` notes); never read the sim fixture.
- (d) Run the sim with the log removed (`--no-fetch` on a copy) and production on the same video; compare plan.json.

D6.8 Captions.
- (a) Sim render: no captions (`TestPlanRenderActivity`), layout `captions=False`. Production: captions burned at every
  level (decided, untouched); layout `captions=False` (decided).
- (b) None on the layout (subtitles stay at the bottom; texts above the face, pictures on the top band).
- (c) Run the layout exactly as the sim (`captions=False`); keep caption burning untouched.
- (d) plan.json from the same decisions equals the sim's; frame strip shows captions only at the bottom.

D6.9 Caches with many users.
- (a) Sim caches are shared on one PC (S12). Production: many users.
- (b) A shared prompt-answer or Clef cache could leak words between users; a missing asset cache changes picks
  (repeated visuals would be searched again).
- (c) For identical picks: a server-wide asset cache with the sim's key (it holds only public IconScout ids and art
  numbers), seeded with the sim's 56 entries (Q9); prompt-answer and Clef caches per job (they only work within one
  run in the sim anyway).
- (d) The same visual twice -> the same asset; cache-key review for user data.

D6.10 External APIs at scale.
- (a) Sim: one user. Production: Clef daily quota (a 429 happened once), Anthropic rate limits and the 600 s
  non-streaming timeout (§10: stream), IconScout / Pexels rate limits and link expiry, terms of use, concurrency.
- (b) A 429 turns Clef off for that video (the sim's rule); a timeout fails a call; an expired link fails a download.
- (c) Same calls, same models, same settings; streaming changes transport only (the answer is the same model call);
  per-API concurrency limits and backoff that retry the SAME request; the phone downloads a Pexels link right after
  the task; check IconScout, Pexels and Mixkit terms for app users (Mixkit licence is open in §11).
- (d) A load test with parallel edits; traces show each call's request equals the single-edit request.

D6.11 Sound library: local files vs R2.
- (a) Sim: manifests and files on disk (`sound_library.py`, `sounds/files`). Production: files in R2, manifests and K1
  tags and the K2 control result as server data; LUFS and opening measured on the phone.
- (b) Another file version changes loudness and picks.
- (c) Upload the exact sim files; the manifest carries each file's content hash; the phone checks the hash and caches
  by hash; manifests copied unchanged from the sim (Q21).
- (d) Replay a sim run's sound answers and seed: sounds.json numbers must equal the sim's `--remix` of that run.

D6.12 Gates.
- (a) Sim: a failing gate stops the run; the developer fixes the mechanism. Production: a user waits, credits held;
  check-cuts and check-sound need phone media.
- (b) None on a passing edit. (c) Port every gate with the sim's thresholds unchanged (Q15, Q16, Q23).
- (d) Run the ported gates on the sim proof runs' files: same pass/fail lines.

D6.13 Model non-determinism and what "same" means.
- (a) Two sim runs of the same video already differ (model answers; the sound seed changes per run folder).
- (b) Byte-equal outputs cannot come from two separate model calls.
- (c) "Identical" = byte-identical prompts for the same inputs, and byte-identical code results for the same model
  answers. Build a replay harness: feed the `output-*.txt` answers of a sim run into the production code and compare.
- (d) plan.json, sounds.json and cuts.json of the replay equal the sim run's (except `session_id` and paths).

D6.14 Old app builds and contract versions.
- (a) Sim: one app build. Production: old apps talk to the new server.
- (b) An old app cannot do the phone tasks or draw new effects.
- (c) The new flow only when the request says `flow: "v2"` and a new contract version; old builds keep today's
  workflow (on main, never edited); the menu comes from the request's capabilities.
- (d) The previous app build against the new server still gets today's flow.

D6.15 Credits, failures, privacy, traces, re-render.
- (a) Sim: no credits; words printed and saved in the run folder; re-render from the folder. Production: credits held
  and refunded as today; words never in normal logs; the trace store; the plan stored on the server.
- (b) None on the decisions. (c) Credits per edit as today; every prompt and answer only in the trace store (Q30);
  plan, sound answer and seed stored, so a re-render is identical (single source §13a item 5).
- (d) Re-render the same plan twice: identical files (except container dates).

D6.16 The render path.
- (a) Sim: debug `TestPlanRenderActivity` via `render.sh` with pushed trimmed assets. Production: `AiEditRunner.render`
  (captions painter, `AssetCache.ensure`, `AssetKeyer` keys but never crops).
- (b) A missing trimmed file makes the phone download and key the untrimmed asset: another size on screen.
- (c) The phone writes its trims (Step 19) and B-roll cuts (Step 14) into the asset folder under the plan's ids before
  the render, as `render.sh` did; a missing one fails the render report loudly.
- (d) Frame strip vs the sim run's `frames/`.

D6.17 Transcript shape and ASR confidence.
- (a) Sim: the phone's subtitle file (words with punctuation, startMs, endMs, type; segments; language); no tested file
  had confidences, so fillers were never removed (`cuts.pick` conf_ok). Production: server-transcribed words may have
  another shape (`toEditWords`) and may carry confidences.
- (b) Missing punctuation turns off the question / sentence-end rules (`word_ends`); confidences would start removing
  fillers (never tested).
- (c) The server returns the words in the phone's subtitle-file shape; v1 does not pass confidences to the cut picker
  (as in every tested sim run) until the owner has seen filler removal (Q29 covers duration; filler removal is part of
  Q31's test list).
- (d) Same recording, caption words vs server words: compare cuts.json.

D6.18 Model and settings.
- (a) Sim: `AI_PROVIDER` haiku: `claude-haiku-5-5`, effort high, adaptive thinking, max_tokens 64000, 600 s; the icon
  pick always Haiku (`common.ask_claude`). (b) Another model or setting changes answers. (c) The same model and the
  same request body per call. (d) Traces name model, effort, max_tokens per call.

D6.19 Effect menu source.
- (a) Sim: ON = `common.EC_DEFAULT_ON` (17 ids); registry from the local contract.json and `Capabilities.java`.
  Production: the request's `capabilities` and the server's registry copy.
- (b) Another menu, another prompt. (c) Menu = registry ids that are in the request's capabilities AND ON by their
  switch; a test asserts that today's app gives exactly the sim's 17 ids in the sim's order.
- (d) Prompt byte diff (D6.2).

D6.20 Duration sources.
- (a) Sim: `cuts.py` uses the event log's `video.duration_ms`; `clef_profile` ffprobe `format=duration`; `sound.py`
  ffprobe of the render; the request today sends `MediaProbe.durationMs`.
- (b) Another duration changes the end cut, the Clef windows, the effect cap. (c) Use each duration exactly where the
  sim uses it (Q29). (d) cuts.json `source_ms` and the window list equal the sim's.

D6.21 Clef clip windows vs today's proxy pieces.
- (a) Sim: 10 s windows every 5 s (`clef_profile.windows`, `clef.proxy`). App today: 60 s pieces at 600 kbps
  (`Engine.renderProxy`, `AiEditRunner.pieces`), scored by today's server perception step with other questions.
- (b) Other clips, other questions -> other profile. (c) The phone makes the sim's window clips; the server asks the
  sim's bank (Q3). (d) Clef answers per window vs the sim run's `clef_profile.json`.

D6.22 Sound mix place.
- (a) Sim: ffmpeg post-mix over the phone render (`sound.py:mix`). Phone today: `SoundTrack.java` (gain 0.35, 2/6 ms
  fades, WAV only, no music, no ducking). (b) Another chain, other levels. (c) Run the sim's filter graph through
  ffmpeg-kit after the render (Q18). (d) check-sound passes and stems match the sim's numbers on a replay.

### S14. The media-dependency list (copied from the audit, verified)

Every media measurement in the sim's decision chain (earlier audit Part 2, rechecked):
- A. cuts.py `Audio.from_video` + ffprobe start_time: levels, floor, speech stretches -> phantoms, pause edges and
  lengths (in the label prompt), inhale / filler / blip / kept sounds, STYLE, quiet points, room-tone step,
  false-start check, tail cut, crossfade, kept inhale spans (sound mix). Round trip: phone audio -> server label +
  warm-up calls -> phone pick -> server planning.
- B. cuts.py `Frames.from_video`: frame times + grey frames -> frame-aligned cut points, face jump, screen change,
  end_ms. Phone side of A.
- C. clef_profile `profile_video` (ffprobe_duration, clef.proxy): source clips -> K2 profile -> SPEAKER MOMENTS, K7
  KNOWN MOOD, sound tone and music lines. Clips depend only on source time (can be made before planning); the profile
  mapping needs cuts.json before the text / effects calls.
- D. K3 / K4 / K5 clips: not ported.
- E. build-plan `search` -> `visible_on_dark`: pixels of each IconScout result (up to 20 per search, up to 5 query
  tries, plus the Lottie fallback) -> which hits the model sees; static -> animation fallback. Round trip inside the
  search / pick loop.
- F. build-plan `pick`: Claude looks at icon images by URL (API call, no server media work).
- G. `asset_for` ffprobe of the Lottie mp4: clip length ms -> `art_of` frame times, comp.fit speed_up (min(contract
  clip_max_factor, ms / item length)), native_duration_ms. Round trip after the pick, before placement.
- H. `art_of`: alpha / keyed pixels (3 frames for a clip) -> bbox, aspect, card. Round trip (same point as G).
- I. `trim_asset`: alpha crop / key all frames + union crop -> trimmed aspect / bbox for sizing; trimmed files. Round
  trip (same point).
- J. `band_size` / `band_plan` / `place_pictures` use H / I -> size, 180 px, fit -> move or leave out -> per-minute cap,
  key / supporting, rule A texts, `alt_text_slot`, B-roll drops, `build_with_picture_priority` rebuilds. The server
  cannot place pictures or texts without H / I.
- K. broll.py `probe_duration` + `cut_plan` + ffmpeg: Pexels file length -> middle start, slow-down, loop; failure ->
  choice skipped. Round trip: server Pexels pick -> phone cut -> `place_broll` (needs "clip exists" and the planned
  cut_ms). check-layout fails a b_roll item without its mp4.
- L. sound.py `ffprobe_duration(render)`: output length -> effect cap in the moments prompt, music segments, envelope
  (after the render in the sim; close to the plan's output_ms, not identical).
- M. sound.py `loudness(render)`: voice LUFS after the cuts -> every volume_db.
- N. sound.py `opening_start`: decodes library music -> which top-5 track and the start point. Round trip (or a decode
  on whichever side picks music).
- O. sound.py inhale duck: kept inhale spans from A -> -6 dB on the voice there (comes with cuts.json).
- P. clef_mix.py (K6): Clef on the final mix + +10 dB scratch mixes -> music -2 dB / drop an effect.
- Q. Gates: check-cuts (source audio / frames, render audio), cuts.py `--sheet` / `--measure` (render audio),
  check-sound (render, stems, lagprobe vs source), lip-sync sheet: all need phone media and the render.
- No media needed: layout facts (size / duration from the event log), abridge-events, word timing, rule A, text zones,
  first_second_guard, pace / variations, smooth zooms, cut_structure, time map, text / effects / variation prompts,
  B-roll chunking + call, sound moments + music model calls, duck envelope.

Also from the audit (Part 3, "left out or misplaced earlier"), verified:
- abridge-events.py runs on the TRIMMED event log after the cuts (no media).
- Facecam punch: `build-plan.cut_structure` alternates 1.00 <-> 1.10 at each jump cut, a face move resets it; the plan
  carries `structure.cut_punch` and each cut's punch and xfade_ms.
- `first_second_guard` runs twice (before and after `vary_pace`); `vary_pace`, `vary_zoom_blurs`, `vary_alternating`
  are code, no seed.
- `build_with_picture_priority`: several build passes.
- `place_broll` runs last on finished items; drops overlapping video, transition, text, picture items (and a text that
  followed a dropped picture).
- Captions: the sim's layout always ran with `captions=False` ("Captions are off: they are out of this pipeline",
  build-plan.py; `LOW_EDGE_NO_CAPTIONS` 0.90). Decided 2026-12-03: the port does the same.
- Lip-sync / audio lag: phone `AudioPath.CODEC_DELAY_FRAMES = 2048` (AAC priming measured on 24117RN76G; re-measure if
  the encoder differs); sound.py limiter latency=1; check-sound lag gate +-15 ms (lagprobe.py; trimmed run up to the
  first cut).
- Music loop crossfade (`music_segments` + acrossfade qsin at manifest loop points), 0.3 s de-click, 3 s fade-out;
  music lift only in output pauses >= 1.8 s on trimmed runs.
- Caches that change results: asset-cache.json shared by all runs / videos (query -> picked asset + art; a repeated
  visual skips search and pick); broll-cache/; cut label / warm-up answers by prompt hash; Clef caches per run +
  controls cache + sounds/clef_cache; sound `--remix` keeps the last music track.
- Seeds: EC_MENU_SEED = 0 (Python Random(0) menu shuffle); sound seed = crc32(run folder name) % 100000 (rng_fx = seed,
  rng_mu = seed + 1) for equal-file picks and the top-5 music order.
- Model settings: every Claude call max_tokens 64000, 600 s timeout, Haiku 5.5 effort high; the icon pick always uses
  Claude.
- Failure handling: a failed text or effects call stops the run; a failed Clef call keeps the plain answer; B-roll and
  Clef steps never stop the run; `run.py check()` only prints.
- Variation call: code-owned params (`CODE_OWNED`, `CODE_OWNED_BY_EFFECT`: pace, arrive_from, in_ms, blur, center_x,
  edge, direction, to, spotlight box) set by code, never the model.
- Lottie fit: clip longer than the item -> comp.fit = speed_up (<= contract.speed.clip_max_factor; 3 in the current
  contract.json, 2.5 only the code fallback).
- K2 controls need the reference recording, the 3 control clips and their cached answers; without them every K2 family
  is off.

Earlier port claims that were wrong or partly wrong (audit Part 1, summary): recorder facts from the phone (partly:
the transcript is not always on the phone); build-plan + layout on the server (partly: pictures need phone
measurements first); icons trimmed "with sharp" on the server or "a box the phone fits" (wrong: the sim uses PIL on the
pixels and the measured art decides moment and size); the server registry as a plain copy of contract.json (partly:
also Capabilities.java, TextLookSupport, EC constants, menu order); sound "on the server, mix on the phone" (partly:
the moments call needs the finished plan; LUFS, duration and opening need the render and the files); silence cuts
(order right, parts missing); B-roll "the phone plays the Pexels file from clip_in_ms" (wrong: the sim cuts the clip
first); "K3-K6 never change the output" (K6 wrong: it self-controls per video); gates "checks before shipping + live
log" (wrong: a failing gate stops the run); server ffmpeg (contradicts the owner).

Feasibility per area (from the sim evidence above):
- Silence cuts: feasible as the sim does it, with round trip C (`cuts.py` is self-contained apart from two small calls).
- Clef K2: feasible with round trip B; identical only with the sim's clip encoding (Q3) and the controls result (Q4).
- Text / effects / variation calls: feasible as the sim does it (pure prompts on JSON); identical prompts need D6.2.
- Pictures: feasible with round trips F (loop) and G; the number of round trips needs an owner decision (Q7, Q8).
- B-roll: feasible with round trip E (download path decided); `used` set and encoder need decisions (Q11, Q13).
- build-plan / layout: feasible on the server once G's numbers exist (all other inputs are JSON).
- Gates: word-sync and layout on the server; check-cuts and check-sound only on the phone; what a failure does needs a
  decision (Q15, Q16, Q23).
- Render: feasible today (`aiedit/engine` is production); needs the trimmed assets and B-roll cuts in place (D6.16).
- Sound: feasible with round trips H and I; the mix place needs a decision (Q18).
- Verification: feasible with the replay harness (D6.13) and the phone parity suite (D6.3).

### S15. OPEN QUESTIONS FOR THE OWNER

Q1. How the server waits for the phone. Fact: the sim runs in one process; here the server pauses in the plan for phone
work (Steps 14, 17, 19). Options: (a) one edit job with a `phone_task` in the poll answer; the phone POSTs results and
the job goes on (a new versioned Temporal workflow waiting for a signal); (b) one background job per stage, each
started by a phone POST; (c) a mix. DECIDED 2026-12-03 (owner accepted the suggestion): (a).

Q2. Clef K2 at Basic. Fact: the accepted table does not mention Clef; today Basic sends no proxies and
`LEVEL_RULES.basic.perception` is false. Options: (a) Basic without Clef; (b) with Clef. DECIDED 2026-12-03 (owner): (a).

Q3. Clef clips: encoder. Fact: Clef hears the sim's libx264 veryfast CRF 32 360p 15 fps AAC mono 48k clips
(`clef.proxy`); the app's `ffmpeg-kit-full` has no libx264 (GPL); today's app makes other clips (`Engine.renderProxy`).
Options: (a) a GPL ffmpeg-kit build with libx264 (identical clips; the app becomes GPL-bound: licence decision);
(b) the phone's MediaCodec H.264 at 360p / 15 fps near the sim's file sizes (not identical); (c) today's 60 s pieces
(cannot give the sim's windows). DECIDED 2026-12-03 (owner): (b) the phone's
MediaCodec H.264 at 360p / 15 fps (not identical to the sim's clips; compare Clef's answers on a sim run's clips).

Q4. K2 control results. Fact: `run_controls` runs every run on fixed clips with cached answers, so the result is a
constant list. Options: (a) store that result as server data; (b) re-run controls on the server from stored clips.
DECIDED 2026-12-03 (owner accepted the suggestion): (a).

Q5. Independent steps side by side. Fact: the sim runs Step 1 before Steps 3-8, the music call after the render, the
variation after the B-roll cuts, although no output depends on that order. Options: keep the sim's order; or allow side
by side where no input changes. DECIDED 2026-12-03 (owner accepted the suggestion): allow Step 1 beside Steps 3-8 only.

Q6. Who builds the trimmed inputs. Fact: `cuts.py:trimmed_inputs` and `TimeMap` are pure code. Options: (a) the phone
sends the trimmed words and event log; (b) the server maps them from cuts.json. DECIDED 2026-12-03 (owner accepted the suggestion): (b), with a
test that the server's TimeMap equals the phone's `OutputTimeline`.

Q7. The icon search loop. Fact: `build-plan.py:search` checks every static hit with `visible_on_dark` in order until 8
pass, before the pick; up to 5 tries per picture, then Lottie; pictures one after another. Options: (a) one round trip
per try (the sim's exact calls); (b) all tries of a picture searched at once, the phone checks all hits, picks in the
sim's order (same picks, extra IconScout searches); (c) like (b) for all pictures at once. DECIDED 2026-12-03 (owner accepted the suggestion):
(c).

Q8. Merge G into F. Fact: `art_of`, `trim_asset` and the Lottie length depend only on the asset. Options: (a) separate
round trip G after the picks; (b) the phone measures every candidate hit already in F. DECIDED 2026-12-03 (owner accepted the suggestion): (a).

Q9. Shared asset cache. Fact: `asset-cache.json` is shared by every video; a repeated visual skips search and pick.
Options: (a) one server-wide cache (public IconScout ids and art numbers only), seeded with the sim's 56 entries;
(b) per workspace; (c) none. DECIDED 2026-12-03 (owner accepted the suggestion): (a).

Q10. IconScout or pick-call failure. Fact: it stops the sim run (`build-plan.py:search`, `pick`). Options: (a) fail
the edit (refund); (b) retry the same request, then leave that picture out (logged); (c) retry, then fail.
DECIDED 2026-12-03 (owner accepted the suggestion): (b).

Q11. B-roll `used` set. Fact: `broll.py:run` adds a Pexels id to `used` only after its cut succeeded. Options: (a) one
round trip per choice (exact); (b) all picks at once, re-pick only what a failed cut affects. DECIDED 2026-12-03 (owner accepted the
suggestion): (a) (B-roll counts are small: 1 up to 60 s, about 1.5 per minute).

Q12. Variation before or after the B-roll cuts. Fact: the sim waits for the B-roll step before variation; variation
does not read B-roll. Options: (a) the sim's order; (b) variation and picture search while the phone cuts.
DECIDED 2026-12-03 (owner accepted the suggestion): (b).

Q13. B-roll cut encoder. Fact: the sim cuts with libx264 medium CRF 20, maxrate 8M. Options: as Q3 (a) GPL libx264;
(b) MediaCodec H.264 capped at 8 Mbit/s. DECIDED 2026-12-03 (owner): (b) MediaCodec H.264 capped at 8 Mbit/s.

Q14. Failed model calls that stop the sim. Fact: a failed text, effects (plain), variation, moments or music call
stops the sim run (no retry). Options: (a) retry the same request (as today's workflow: 3 tries), then fail with a
refund; (b) fail at once. DECIDED 2026-12-03 (owner accepted the suggestion): (a).

Q15. Gates and local failures before the render. Fact: a failing gate stops the sim run before the render and the
developer fixes the mechanism. Options: (a) fail the edit, refund, keep the trace for the developer; (b) render anyway
and report; (c) drop the failing item and re-check (a new mechanism, not in the sim). DECIDED 2026-12-03 (owner accepted the suggestion): (a).

Q16. Where check-cuts runs. Fact: it needs the SOURCE audio and frames and, after the render, the render's audio.
Options: (a) the phone runs it (ported); (b) the phone sends measures and the server checks. DECIDED 2026-12-03 (owner accepted the suggestion):
(a).

Q17. Self-tests. Fact: `gates()` runs the self-tests of clef, clef_profile, clef_stress, clef_mix, variety, broll on
every run; they test code, not the video. Options: (a) unit tests at build time; (b) per job. DECIDED 2026-12-03 (owner accepted the
suggestion): (a).

Q18. Where the sound mix runs. Fact: the sim post-mixes with ffmpeg over the phone render and measures the voice on it;
single source §7d says "the real build moves it into the renderer". Options: (a) render, then post-mix with ffmpeg-kit
exactly as `sound.py:mix` (identical chain); (b) mix inside the renderer (the voice loudness would be measured
elsewhere: not the sim). DECIDED 2026-12-03 (owner accepted the suggestion): (a).

Q19. Music opening rule: who applies it. Fact: `pick_music` takes the first of the seeded top-5 with deficit <= 3 dB.
Options: (a) round trip I as mapped (the server decides); (b) the phone applies the rule (one round trip fewer).
DECIDED 2026-12-03 (owner accepted the suggestion): (a), per the owner's words in S0.

Q20. Sound seed. Fact: seed = crc32(run folder name) % 100000; the sim's own seed changes every run. Options:
(a) crc32(edit id) % 100000; (b) a random seed stored with the job. DECIDED 2026-12-03 (owner accepted the suggestion): (a), stored in the trace.

Q21. Sound library data. Fact: the sim reads the manifests, review decisions and `clef_tags.json` from disk. Options:
(a) server data; the phone gets the chosen files' URLs and numbers; (b) the phone holds the manifests too.
DECIDED 2026-12-03 (owner accepted the suggestion): (a).

Q22. Duck envelope. Fact: `duck_envelope` is pure code writing a 1000 Hz int16 WAV. Options: (a) the phone computes it
(port); (b) the server sends the points (`sound.envelope`). DECIDED 2026-12-03 (owner accepted the suggestion): (a).

Q23. Post-render checks. Fact: the sim measures cuts on the render, runs check-sound (incl. the lag gate) and check-cuts
again; a failure stops the run, but the files exist. Options: (a) the phone runs them and a failure goes into the render
report (the user keeps the video); (b) a failure discards the output and refunds; (c) only in tests. DECIDED 2026-12-03 (owner accepted the
suggestion): (a).

Q24. K6 final mix check. Fact: K6 was listed "not ported" because "their controls failed, so in the sim they never
change the output" (§10, 2026-12-02). That is wrong for K6: `clef_mix.py:run_check` self-controls PER VIDEO on the
user's own mix (+10 dB remixes; rise >= 0.25 turns a family on), then may lower the music 2 dB in a window or drop an
effect; so it can change a video's output. Its stored FAIL is only the last run's. Options: (a) port it (at least 3
more round trips, remixes and Clef calls per video); (b) keep it out of v1; (c) later. DECIDED 2026-12-03 (owner): (b) leave it out of
v1 (some videos may keep a loud music moment or a jarring effect the sim would have fixed).

Q25. Feature switches. Fact: §13 says every feature has a switch decided by the app; the request today sends only
`options.sound_effects`. Question: the `request.switches` object and its names. DECIDED 2026-12-03 (owner accepted the suggestion): every sim
switch name in snake case plus `pictures`, `music_bed`, `sound_effects`, `clef_profile`, `text_overlays`.

Q26. contract.json `levels` and `min_level` vs the accepted table. Fact: the sim never reads them; they disagree with
the table (e.g. `b_roll` min_level standard; f_roll standard; tr_zoom_blur heavy); the sim writes `"level": "heavy"`.
Options: (a) the table wins, these fields are ignored, the plan's `level` = the job's level; (b) apply `min_level` per
level. DECIDED 2026-12-03 (owner accepted the suggestion): (a).

Q27. The effects prompt at Basic and Standard. Fact: the sim's prompt always has the PICTURES block, picture rules, NO
PICTURE windows and the K7 "icon or animated clip" section; `still_text` divides by a fixed 4.5 s. Options: (a) remove
the picture parts at Basic; (b) keep the prompt, drop pictures in code. And keep 4.5 s at 8 s / 6 s, or scale it.
DECIDED 2026-12-03 (owner accepted the suggestion): (a), keep 4.5.

Q28. API names and shape. All new endpoint names in S6 are suggestions. Options: one endpoint per stage (as in S6), or
one generic `phone-results`. DECIDED 2026-12-03 (owner accepted the suggestion): one per stage (as in S6).

Q29. Durations. Fact: the sim uses the event log duration for the cuts, ffprobe for Clef and for the render.
Options: keep each as the sim; or one value. DECIDED 2026-12-03 (owner accepted the suggestion): keep each as the sim.

Q30. Traces. Fact: the sim keeps every prompt, answer and decision in the run folder; the server has a trace store.
Question: store every prompt and answer of the new steps there (never in normal logs)? DECIDED 2026-12-03 (owner accepted the suggestion): yes.

Q31. Video length, language and filler removal for v1. Fact: the sim was tested on 50-70 s English videos without ASR
confidences. Options: set a maximum length and languages for v1 now; or test longer / non-English videos in the sim
first. DECIDED 2026-12-03 (owner accepted the suggestion): test one 3 min and one non-English video in the sim before release.

Q32. Ratios other than 9:16. Fact: the sim placed and checked 9:16 only. Options: (a) the 9:16 plan for every ratio
with the phone's keep-out (as today); (b) placement per ratio (not tested in the sim). DECIDED 2026-12-03 (owner accepted the suggestion): (a).

### S16. Next steps, in order

1. The owner answers S15.
2. The owner OKs these two guides (shared section first).
3. The main session uploads the sound files to R2 (before coding).
4. Paired cards (no separate plan file; the guides are the plan): server `TS*`
   (`/home/haku/projects/Next.js/Social-Media-Manager/to-build/tasks.md`), app `TA*`
   (`/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/to-build/tasks.md`).
   Server first. Fix the app runner BRANCH line then.
5. Build per card through each repo's `to-build/agent-runner.md` (Sonnet 5.5 effort high coding subagents; the main
   session verifies; commits per card).
6. Verify on the phone against the sim runs of the reference and the newest recording (S4), with the replay harness
   (D6.13) and the parity suite (D6.3).

### S17. File index

- Sim code: `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/partho-simulated-1/`
  (`run-all.py` order; `common.py` model, transcript, word timing, switches; `cuts.py` silence cuts; `timemap.py`;
  `abridge-events.py`; `clef.py`, `clef_profile.py`, `clef_bank.json` Clef K2; `run-textovertlay-suggets.py` text call;
  `run.py` effects call; `broll.py` B-roll; `run-variation.py` variation; `build-plan.py` plan; `layout.py` layout
  facts; `variety.py`; `sound.py`, `sound_library.py` sound; `clef_mix.py` K6; `check-word-sync.py`,
  `check-layout.py`, `check-cuts.py`, `check-sound.py`, `lagprobe.py` gates; `asset-cache.json`; `broll-cache/`;
  `build/clef-controls/`).
- Sim render script: `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/sim-runs/staged/render.sh`.
- Sound library (sim): `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/sounds/`.
- Single source: `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/SINGLE_SOURCE_OF_TRUTH_FOR_REAL_IMPLEMENTATION.md`.
- Core objectives: `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/core_objectives.md`.
- Handoff: `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/REAL_IMPLEMENTATION_HANDOFF.md`.
- Sim proof runs: see S4.
- App AI-edit flow: `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/app/src/main/java/com/jovoc/facecampresentationrecorder/aiedit/flow/`
  (`AiEditRunner`, `AiEditApi`, `AiEditRequestBuilder`, `TranscriptResolver`, `AiEditJob`, `AssetCache`, `AssetKeyer`,
  `SubtitleCaptionPainter`, `RenderReceipt`).
- App renderer (production): `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/app/src/main/java/com/jovoc/facecampresentationrecorder/aiedit/engine/`.
- App contract: `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/app/src/main/assets/aiedit/contract.json`.
- App to-build: `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/to-build/` (`tasks.md`,
  `agent-runner.md`, this app guide).
- Server AI-edit library: `/home/haku/projects/Next.js/Social-Media-Manager/libraries/nestjs-libraries/src/ai-video-edit/`.
- Server edit service: `/home/haku/projects/Next.js/Social-Media-Manager/libraries/nestjs-libraries/src/database/prisma/ai-video-edits/ai.video.edits.service.ts`.
- Server workflows (on main, never edited): `/home/haku/projects/Next.js/Social-Media-Manager/apps/orchestrator/src/workflows/ai.video.edit.workflow.ts`, `ai.video.edit.workflow.v1.0.1.ts`.
- Server routes: `/home/haku/projects/Next.js/Social-Media-Manager/apps/backend/src/public-api/routes/v1/public.integrations.controller.ts`.
- Server to-build: `/home/haku/projects/Next.js/Social-Media-Manager/to-build/` (`tasks.md`, `agent-runner.md`, this
  server guide).
- Old server plan: deleted 2026-12-03 (copy in `/home/haku/projects/Next.js/backups/social-media-manager-20261202/AI_VIDEO_EDIT_BACKEND_PLAN.md`).
- Credentials: `/home/haku/projects/AndroidStudioProjects/env.txt` (never print values).
- Backups: `/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/backup/`,
  `/home/haku/projects/Next.js/backups/social-media-manager-20261202/` (`all-refs.bundle`, old plan copy).

<!-- SHARED SECTION END -->

## SERVER PART (server only)

### V1. Server steps to port (sim file:function -> server)

| Step | Sim file:function | Server work |
|---|---|---|
| 0 | `ai.video.edits.service.ts:transcribeStep` (existing) | keep; in flow v2 answer `words` in the phone subtitle-file shape before the cuts |
| 1 | `clef_profile.py:window_state`, `questions_for`, `analyze`, `build_profile`, `families`, `on_moods_of`; `clef.py:ask`, `ask_many`, `_transport`, `_valid`, `FAIL_LIMIT` | Clef job from the phone's clip uploads |
| 6 | `cuts.py:context`, `labels_prompt`, `warmup_prompt`, `parse_labels`; warm-up k rule in `cuts.py:run` | `pause-labels` |
| 8 | `cuts.py:trimmed_inputs`, `timemap.py:TimeMap` | Q6 |
| 9 | `clef_profile.py:map_to_output`, `load`, `on`, `usable`, `peaks`, `music_line`, `mood_peak_lines`, `known_mood_lines`, `known_mood_section` | profile consumers |
| 10 | `abridge-events.py:abridge`, `common.activity_text` | |
| 11 | `run-textovertlay-suggets.py` (`text_seconds`, `busy_text`, `mood_block`, `INPUT`), `common.transcript` | text call |
| 12 | `run.py` (`entries`, `limits`, `registry`, `collection_rows`, `collection_menu`, `look_groups_text`, `still_text`, `gate_still_stretches`, `no_picture_windows`, `effects_prompt`, `moment_rows`, `mood_section`, `clef_prompt`, `parse_effects`, `transcript_line`, `anchor_in_line`, `merge_effects`, `check`); `layout.py:idle_context`, `idle_stretches`, `Layout.no_picture_windows` | effects call |
| 13 | `broll.py` (`sentence_spans`, `chunks`, `broll_max`, `fact_line`, `window_for`, `prompt`, `parse_answer`, `pexels_search`, `best_file`, `pexels_pick`, `pick_for_choice`) | B-roll call + Pexels |
| 15 | `run-variation.py` (`java_list`, `text_styles`, `phone_text_options`, `look_words`, `options_for`, `options_text`, `keep_motion_gaps`, `core_items`, `describe`, `group_of`, `build_prompt`, `validate`, `main`); `common.word_time`, `find_anchor`, `norm` | variation |
| 16-24 | `build-plan.py` (every function from `near_cut` to `build_with_picture_priority`, minus the media parts of `search`, `visible_on_dark`, `art_of`, `trim_asset`, `asset_for` ffprobe); `layout.py` (`Layout` and helpers, `band_ms`, `cut_points`, `pictures_over_limit`, `broll_blockers`, `band_blockers`, `band_bottom`, `band_spacing`, `text_box`, `is_clear`, `face_top`, `reframe_*`) | plan |
| 17 | `build-plan.py:queries`, `search` (IconScout part), `pick`, `find`, `asset_for` (cache part) | IconScout + Haiku pick |
| 25 | `check-word-sync.py`, `check-layout.py` | gates on the plan |
| 30 | `sound.py` (`visuals`, `moments_prompt`, `music_prompt`, `place_moments`, `lead_in`, `play_full`, `pick_effects`, `start_point`, `steadiness`, `pick_music` shortlist, `music_segments`); `sound_library.py` (`load`, `closed_lists`, `plain`, `fits_moment`, `talk_fit`) | sound answer |
| 31 | `sound.py:pick_music` (rule after the openings) | after `music-openings` |
| 33 | `clef_mix.py` (`windows`, `argmax`, `control_verdict`, `loudest_effect`, `plan_fix`, `load_fix`) | NOT PORTED (Q24 = b) |

### V2. Prompts must be byte-identical

Port every prompt builder as code that prints exactly the sim's text for the same input: `cuts.labels_prompt`,
`cuts.warmup_prompt`, the text `INPUT`, `run.effects_prompt` (+ `clef_prompt`), `broll.prompt`,
`run-variation.build_prompt`, `build-plan.pick` (both forms; images as URL blocks after their labels),
`sound.moments_prompt`, `sound.music_prompt`. Golden tests compare with the prompts saved in the sim proof runs
(`output-*.txt` files hold the answers; the prompts are rebuilt by the sim from the run's inputs). Number formatting,
rounding, `random.Random(0).shuffle` and key order per D6.2. `common.model_text` removes the "With pace ..." sentence
from every `describe` a model sees.

### V3. Registry mirror

The server registry is built from: `contract.json` (effects with `describe`, `best_use`, `menu_name`, `menu_limits`,
`look_group`, `min/max_duration_ms`, `smooth_duration_ms`, `default_params`, `param_enums`, `param_limits`, `zones`,
`palette`, `text_styles`, `speed`), the request's `capabilities` (Capabilities.java: looks, `LEGACY_TEXT_MOTIONS`,
`DEVICE_PASSED_TEXT_MOTIONS`, `DEVICE_PASSED_EFFECTS`), `TextLookSupport.SHIPPED_LOOKS`, and the sim constants
`EC_ROW_ORDER`, `EC_SECTIONS`, `EC_GROUP_LABELS`, `EC_GROUP_NAMES`, `CONTENT` (icon 1-1.5 s, animated clip 2-4 s from
`i_scale_pop`), `CODE_OWNED`, `CODE_OWNED_BY_EFFECT`, `SIZE_INTENT`, `COLOR_NAMES`. Unknown params are deleted by the
validator. Single source §6 lists every renderer addition the registry mirrors.

### V4. API clients (same requests as the sim)

- Claude (`common.ask_claude`): POST `https://api.anthropic.com/v1/messages`, model `claude-haiku-5-5`, `max_tokens`
  64000, `thinking` {type adaptive}, `output_config` {effort high}, header `anthropic-version: 2026-10-21`; images as
  `{"type":"image","source":{"type":"url","url":...}}` after a text label; refusal / max_tokens handling as the sim.
  Streaming allowed (D6.10).
- Clef (`clef.py`): POST `https://api.cloudflare.com/client/v4/accounts/<ACCOUNT>/ai/run/@cf/cloudflare/clef-omni`,
  body {model "clef-omni", state, questions, videos [data URL base64]}; timeout 90 s; one retry after 2 s on 429 / 5xx /
  network; `_valid` per question type; FAIL_LIMIT 3 per job. Existing client: `ai-video-edit/clef.omni.client.ts`
  (check it matches this).
- IconScout (`build-plan.search`): GET `https://api.iconscout.com/v3/search` with `query`, `product_type=item`,
  `asset=icon|lottie`, `per_page=20`, `page=1`, static `price=free`; header `Client-ID`. Existing client:
  `ai-video-edit/assets/iconscout.client.ts` (check it matches).
- Pexels (`broll.pexels_search`): GET `https://api.pexels.com/videos/search` with `query`, `orientation=portrait`,
  `size=large`, `per_page=15`; header `Authorization`; timeout 30 s.

### V5. Env var names (same as the sim)

`ANTHROPIC_API_KEY`, `ICONSCOUT_CLIENT_ID`, `PEXELS_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_TOKEN`; sounds
from R2 via `AI_EDIT_SOUNDS_BASE_URL`. Values only in the server's secret store; never in code, logs or traces.

### V6. Caches, seeds, gates (server side)

- Asset cache per Q9 (sim key `icon:<visual>` / `lottie:<visual>`, value {id, name, url, lottie, ms, art}); art written
  from `picture-measures`.
- Prompt-answer and Clef caches per job (S12).
- K2 controls result per Q4; K1 tags and manifests per Q21.
- Seeds per S12 and Q20 (Python MT19937 port).
- Gates on the server: `check-word-sync.py`, `check-layout.py` ported with the sim's thresholds; failure per Q15.

### V7. Workflow

- Workflows on origin/main (`ai.video.edit.workflow.ts`, `ai.video.edit.workflow.v1.0.1.ts`) are never edited. The new
  flow is a new versioned workflow (e.g. `ai.video.edit.workflow.v2.0.0.ts`: name SUGGESTION, not decided), started
  only for `request.flow = "v2"` (D6.14). Its shape follows Q1.
- Activities: transcribe (existing), clef profile, pause labels (or a plain sync route), plan (with waits for
  `broll-results`, `icon-checks`, `picture-measures`), gate result, sound (with a wait for `music-openings`), finish /
  fail (existing credit settling). Retries per Q14.

### V8. Existing server code: kept and replaced

- Kept: create / quote / contract / get / render-report routes; credits hold, settle and refund; `transcribeStep`;
  traces and their purge workflows; uploads; the old workflows for old app builds.
- Not used by the flow v2 (the sim never used them; the real implementation implements only the sim): the perception
  step on 60 s proxies (`perceiveStep`), the director, the writer, the planner core in `ai-video-edit/core/` and
  `editor/edit.brief.ts`, today's prompts (`edit.director.prompt.ts`, `edit.writer.prompt.ts`, `edit.icon.prompt.ts`).
  Whether they are deleted or left for old builds: SUGGESTION (not decided) left in place for old builds.
- Reused where it matches the sim exactly: `clef.omni.client.ts`, `iconscout.client.ts`, `edit.llm.ts` (model call),
  `llm.usage.ts` (usage ledger).

### V9. DO / DON'T (server)

DO:
- Port each sim function line by line; cite it in the code comment (`sim: build-plan.py:band_size`).
- Make prompts byte-identical; add golden tests from the sim proof runs.
- Keep every number from the sim and the single source.
- Make every POST idempotent; store every stage result.
- Put every measured fact behind a phone task and its API (S0).
DON'T:
- Never decode, encode, cut or measure audio, video or pictures on the server.
- Never edit a workflow that is on origin/main.
- Never add a mechanism the sim did not test; never "improve" a prompt.
- Never build or run the server on this PC.
- Never log words or credentials.

### V10. Verification (server)

- Never built or tested on this PC. Unit tests and golden tests run where the owner's CI / test server runs them.
- End to end on the phone with the test server (ask the owner for its address each time): the reference and the newest
  recording; compare with the sim proof runs (S4) using the replay harness (D6.13): same prompts, same plan.json from the
  same answers, all gates pass.
