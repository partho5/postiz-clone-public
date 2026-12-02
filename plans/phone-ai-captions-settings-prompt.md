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

### Price (changed 2026-12-02)

1 credit per whole minute of speech, rounded down, **minimum 1 credit for any speech**: a recording under a minute now costs
1 credit (it used to be free). The `cost` and `minutes` in the create answer and in `POST /public/v1/publish/charge`
(`aiCaptionsSeconds`) already show this, so any "free under a minute" text or logic in the app must go; show the server's
`cost`. The credit is held at create, committed on `/use`, and given back on `FAILED`, `NO_SPEECH` or `/release`. The price
is the same with `aiCaption: false` (the transcript is what is charged for).

Responses are unchanged: `202 { id, status: "PENDING", cost, minutes }`, or `200 { status: "SKIPPED", reason: "CREDITS" }`
when the credits do not cover the job.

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
6. **Tests.** Add tests for: both flags always present in the request; `aiCaption: false` and `autoPublish: false` cases;
   `FAILED` shows `error` text; polling stops on each final status.

## Check before you finish

- With AI caption OFF and auto-publish OFF, one recording makes one request containing `"aiCaption": false` and
  `"autoPublish": false`, and the creator sees no post-writing charge.
- A job the server fails shows the server's sentence as soon as the job is final.
- Report which files you changed and any place where the app's setting names differ from `aiCaption` / `autoPublish`.
