# AI captions: separate transcript price and post-writing price, and write post text later

Decided 2026-12-02 (owner). Core goal: simple pricing. The transcript is charged for the transcript; writing the social
post text is its own flat charge, whenever it happens, whether or not a transcript was made in the same job.

## Decisions (owner answers)
- Transcript: per whole minute of speech, minimum 1 credit (unchanged from the last commit). Price `ai.captions.per_minute`.
- Post writing: flat 1 credit per recording, for all channels together. Price `ai.captions.post` (new, cost 1).
- Charged only when text is actually written; a failed or empty write is free.
- Taken when the creator keeps the text: held while writing, committed when a post is made from it, given back when the
  recording is thrown away or the job fails. (Same model as the transcript today.)
- Writing later: a creator who had AI caption off can turn it on at publish time and get text from the saved transcript,
  paying 1 credit and no new transcript charge.

## Design
- Two holds per caption, two ledger keys: `ai:captions:<id>` (transcript, unchanged) and `ai:captions:text:<id>` (post text).
- New column `AiCaption.textCreditState`: NONE (default, nothing held) | HELD | COMMITTED | RELEASED. Migration adds it with the default, so every existing row reads NONE and nothing changes for them.
- New AI kind `caption_post` -> action `ai.captions.post`, 1 unit.
- Create (with channels): hold transcript + 1 for text; SKIPPED (CREDITS) when transcript + text + publish do not fit; a failed second hold gives the first back. The text hold is given back when nothing was written.
- Create answer: `cost` is the total held; `transcriptCost` and `textCost` break it down.
- Write later: `POST /public/v1/ai-captions/:id/write-text` on a READY caption with a transcript. New workflow `aiCaptionsWriteTextWorkflow` (a new file; the existing workflow is not touched) with new activities on the existing activity class (the existing methods keep their parameters). Status goes READY -> GENERATING -> READY with the texts; on failure it goes back to READY with `error` set (the transcript and subtitles stay usable) and the hold is released.
- Commit of the text hold: when a post is made from the caption (publish and auto-publish routes), next to the existing transcript commit.
- Previews: `/posts/charge-preview` (`aiCaptionsSeconds`) and `GET /auto-publish` add the post-writing price.

## Tasks
- [x] P1 Pricing: `ai.captions.post` action, per-minute description, `caption_post` kind in AiChargingService.
- [x] P2 Schema + migration: `textCreditState`; repository changes type.
- [x] P3 Service, same-job path: holds at create, text hold released when nothing is written, failure/expiry/release paths, text commit, cost breakdown.
- [x] P4 Service, write-later path: `writeText` (hold, start workflow), activities, failure path.
- [x] P5 Workflow file + activity methods + registration.
- [x] P6 DTO + controller routes + previews.
- [x] P7 Specs.
- [x] P8 Phone-agent prompt update.
- [x] P9 Consistency review agent, then commit.

## Not changed on purpose
- The existing workflow and the parameters of the existing activities (already in origin/main).
- Transcript price and its hold/commit/release rules.

## Review fixes applied before shipping
Seven credit-handling bugs found by the review were fixed: the text credit is given back when the first workflow start fails or its hold cannot be recorded; write-later takes the caption with one guarded write (`claimTextWrite`) so racing requests cannot release each other's credit; a credit held with no job behind it is not a repeat; a given-back credit is reserved again for texts that exist; earlier texts are cleared when a write-later job starts; an empty write-later job ends READY with a reason; `useCaptionText` only commits for a READY caption.
Proof: unit specs (288 pass) and a real Postgres (the repo's `migrate-deploy.sh` applies cleanly, and 8 concurrent claims give exactly one winner).
