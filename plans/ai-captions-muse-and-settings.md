# AI captions: Muse writer, phone settings respected, real failure reasons

Decided 2026-12-02. Core goal: post captions are written by Meta Muse (not OpenAI), a creator whose phone has AI caption
or auto-publish off is never charged for post writing, and a failed job tells the creator the real reason quickly.

## Decisions (from the owner)
- Muse down, rate-limited or key missing -> fall back to Claude Haiku 5.5, effort high (no OpenAI fallback).
- The phone sends its settings with every `POST /public/v1/ai-captions` (`aiCaption`, `autoPublish`); the server obeys.
- Finish with a prompt for the phone's AI agent (`plans/phone-ai-captions-settings-prompt.md`).

## Tasks
- [x] T1 `ai-video-edit/edit.llm.ts`: caption answer schema + types, `writeCaption` on `EditLlmClient`, caption fallback rule.
- [x] T2 `openai.service.ts`: use the shared schema/types (behaviour unchanged).
- [x] T3 `muse.chat.service.ts`: `writeCaption`.
- [x] T4 `anthropic.service.ts`: `writeCaption`.
- [x] T5 `edit.llm.service.ts`: `writeCaption(option, ...)`.
- [x] T6 `ai.captions.generator.ts`: write through `EditLlmService`, primary then fallback, classified errors.
- [x] T7 `prompt.book.defaults.ts` + `prompt.book.service.ts`: Muse is the starting model; rows still on the old starting model move to it.
- [x] T8 `ai.captions.service.ts`: `requireConfigured` checks the writer's key (primary or fallback); a provider failure ends the job at once with the real reason (`AiCaptionsStop`).
- [x] T9 DTO `aiCaption`, `autoPublish`; controller `captionChannelIds` writes no post text when either is off.
- [x] T10 Specs for T1-T9; run the caption/edit-llm/prompt-book suites.
- [x] T11 Phone-agent context + prompt file.
- [ ] T12 Consistency review agent, then commit.

## Not changed on purpose
- Workflow and activity files (already in origin/main).
- Transcription charge for subtitles: a different feature, still charged when the phone asks for a transcript.
- Other OpenAI uses (see the audit in the conversation): not part of this task.
