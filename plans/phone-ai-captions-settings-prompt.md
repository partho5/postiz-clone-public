# Phone app: send the caption settings, show the real failure reason

Written for: the AI agent that works on the phone app's code (not the server repo). Backend change shipped 2026-12-02 on
branch `feat/editor-first`; deploy the server first, then ship this. Everything below was checked against the server code.

## Context (what the server now does)

`POST /public/v1/ai-captions` starts a caption job for an uploaded speech audio. Two things were wrong:

1. The server could not know the phone's settings, so it kept credits and wrote social post texts even when the creator had
   AI caption or auto-publish switched off.
2. A failed job showed "Generating…" for many minutes and then a generic error.

The server now reads two optional booleans in the request body and a clear `error` text on a failed job.

### Request body (JSON)

| field | type | required | meaning |
|---|---|---|---|
| `audioUploadId` | string | yes | unchanged |
| `mode` | `"auto"` or `"manual"` | yes | unchanged |
| `integrationIds` | string[] | manual only | unchanged |
| `title`, `userText` | string | no | unchanged |
| **`aiCaption`** | boolean | **send on every request** | The creator's "AI caption" setting right now. `false`: the server writes no post text for any channel and keeps no credits for a publish. |
| **`autoPublish`** | boolean | **send on every request** | The creator's "auto-publish" setting right now. `false` with `mode: "auto"`: same as above. |

Missing = treated as ON (old app builds), so an app that does not send them is still charged for post writing. That is the
bug to close on the phone side.

### What the server does with them

- `aiCaption: false`, or `mode: "auto"` with `autoPublish: false`: the job is **transcript and subtitles only**. No post text
  is written, no Meta Muse or Claude call happens, no publish credits are reserved. Only the transcription minutes are
  charged (that is the subtitle feature, which is a separate thing from AI post writing).
- Both on: unchanged. Post texts are written for the channels (auto: the auto-publish channels; manual: `integrationIds`).

### Price (changed 2026-12-02): two separate prices

| what | price | when it is taken |
|---|---|---|
| **Transcript** (subtitles, and the text the captions are written from) | 1 credit per whole minute of speech, rounded down, **minimum 1** (a recording under a minute costs 1) | held at create; committed on `POST /ai-captions/:id/use`; given back on `FAILED`, `NO_SPEECH` or `/release` |
| **Post text** (the social post caption, all channels together) | **flat 1 credit per recording**, however many channels | held when the text is requested; committed when a post is made from it (publish or auto-publish with `aiCaptionId`); given back when the write fails, writes nothing, or the recording is thrown away (`/release`) |

Post text is charged only when text is actually written, and never because a transcript exists. `aiCaption: false` means no
post-text credit at all. Example: 2 minutes of speech with AI caption on = 2 + 1 = 3 credits; with AI caption off = 2.

Show the server's numbers, do not compute prices in the app. Remove any "free under a minute" text or logic.

- `POST /ai-captions` answer: `cost` is the **total** held, `transcriptCost` and `textCost` are its two parts (`textCost` is 0
  when no channel is written for). Also `minutes`.
- `GET /public/v1/auto-publish`: `aiCaptions: { costPerMinute, postCost }`.
- `POST /public/v1/posts/charge-preview` with `aiCaptionsSeconds`: `aiCaptions` (the transcript) and `aiCaptionsPost` (the flat
  credit); `amount` stays the publish alone.

Responses are unchanged: `202 { id, status: "PENDING", cost, minutes }`, or `200 { status: "SKIPPED", reason: "CREDITS" }`
when the credits do not cover the job.

### Writing the post text later: `POST /public/v1/ai-captions/:id/write-text`

For a recording whose transcript exists already (the job ran with `aiCaption: false`, or the creator turned AI caption on
only at publish time). It writes the post text from the saved transcript: **no new transcript charge, flat 1 credit.**

Body (JSON): `mode` (`"auto"` or `"manual"`), `integrationIds` (manual only), `userText` (optional), and the same two
settings `aiCaption` and `autoPublish` (send both, as on create). Answers:

- `202 { id, status: "GENERATING", cost, minutes, transcriptCost: 0, textCost }`: poll `GET /ai-captions/:id` until
  `READY`. The texts are in `outputs`. A repeat of the request while it writes, or after the text exists, answers the same
  and holds nothing again.
- `200 { status: "SKIPPED", reason: "CREDITS" }`: not enough credits for the text plus the publish.
- `200 { status: "SKIPPED", reason: "NO_CHANNELS" }`: no channel to write for (AI caption or auto-publish off, or none picked).
- `409 CAPTION_NOT_READY`: the transcript is not ready yet, or never will be (the job failed or had no speech). Create a new
  caption job instead (`POST /ai-captions`) if the audio is still there.
- `404 CAPTION_NOT_FOUND`, `404 CHANNEL_NOT_FOUND`, `503 AI_CAPTIONS_NOT_CONFIGURED`.

**If writing fails**, the caption goes back to `READY` with `error` set to the reason (a sentence for the creator), `outputs` is
empty, and the credit is already given back. The transcript and subtitles are fine. So: `READY` **with** `error` = "text
failed, show the reason and offer a retry"; `READY` without `error` = done. A retry is a new `write-text` request.

Publishing with `aiCaptionId` (publish or auto-publish) commits the post-text credit together with the posts. Nothing else
for the app to call.

### Reading a job: `GET /public/v1/ai-captions/:id`

`status` is one of `PENDING`, `TRANSCRIBING`, `GENERATING`, `READY`, `NO_SPEECH`, `FAILED`. The last three are final: stop
polling. On `FAILED` (and `NO_SPEECH`) `error` is a sentence **written for the creator**, for example:

- `The captions could not be written: Meta Muse busy, rate limited (429), then Claude took too long to answer. Nothing was charged.`
- `The captions could not be written: no AI writer is set up on this server. Nothing was charged.`
- `The audio of this recording could not be transcribed.`

A failure no longer waits through three one-minute retries: a refused key, billing or rate limit ends the job within seconds;
only when both AI writers time out can it take a few minutes. Credits are already given back on `FAILED`.

## Your task

Find the code that (a) calls `POST /public/v1/ai-captions` and (b) polls `GET /public/v1/ai-captions/:id` and renders the
"Generating…" state. Do not change the recording screen, the brand switch or anything unrelated.

1. **Send the settings on every create call.** Read the two live settings at the moment of the call (not a cached copy from
   app start) and send `aiCaption` and `autoPublish` as real booleans. Never omit them. Both come from the app's own
   settings screen; do not invent new settings.
2. **Do not call the endpoint when nothing needs it.** If the creator wants neither subtitles/transcript nor AI post
   captions, skip the call entirely. If they want subtitles only, call with `aiCaption: false`.
3. **Show the server's reason.** When `status` is `FAILED` or `NO_SPEECH`, replace "Generating…" with the `error` text,
   verbatim, in the app's normal error style, with a retry action where the app has one. Never show the raw word "FAILED"
   or a generic fallback when `error` is present. Use a generic text only when `error` is empty.
4. **Never show "Generating…" forever.** Stop on any final status. Add a client timeout (suggest 5 minutes after the first
   poll with an unchanged non-final status): show "This is taking longer than usual" with a retry, and keep polling quietly.
5. **Handle `SKIPPED`** (`reason: "CREDITS"`) as today; do not show it as an error about captions failing.
6. **Write later.** When the creator publishes with AI caption on a recording whose caption has a transcript but no
   `outputs` (it was made with `aiCaption: false`), call `write-text` instead of creating a new job, poll as above, then
   publish with the caption. Do not create a second caption job for the same audio: it returns the old one and writes nothing.
7. **Tests.** Add tests for: both flags always present in the request; `aiCaption: false` and `autoPublish: false` cases;
   `FAILED` shows `error` text; `READY` with `error` shows the reason and a retry; polling stops on each final status; `write-text`
answers (`202`, both `SKIPPED` reasons, `409`); prices come from the server's `cost`, `transcriptCost`, `textCost`.

## Check before you finish

- With AI caption OFF and auto-publish OFF, one recording makes one request containing `"aiCaption": false` and
  `"autoPublish": false`, and the creator sees no post-writing charge.
- A job the server fails shows the server's sentence as soon as the job is final.
- Report which files you changed and any place where the app's setting names differ from `aiCaption` / `autoPublish`.
