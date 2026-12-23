// TEMPORARY EXPERIMENTAL PROMPT COPY (gated by AI_EDIT_EXP_MEDIA_PROMPT=1).
// Copied from `ai.edit.broll.prompts.ts` without modifying the original so it can be toggled off or deleted cleanly.
// Goal: keep the 5-signal scoring for objective chunk ranking, but aim for ~2 B-roll clips per minute (best effort, not forced)
// instead of treating `max` as a discouraged ceiling gated at score < 5.0.
export const brollPromptExp = (transcript: string, rows: string, max: number): string => `A speaker talks to the camera in a short video. A short stock video clip (B-roll) that
fills the screen for 2 to 4 seconds while the voice goes on can add visual variety and keep the viewer watching.
Score every allowed chunk using only measurable signals, never "it feels boring".

TRANSCRIPT (times in seconds):
${transcript}

ALLOWED CHUNKS (the only places a clip may go; "facts" come from the screen recording):
${rows}

For each chunk, score five signals from 1 to 10 (10 = nothing is wrong, 1 = badly dropped):
- repetition: the same face, angle and expression for more than about 10 s with nothing changing on screen (use the facts: slides, drawing, board).
- abstract: the speaker names something the viewer cannot see ("your sleep is getting worse" needs a clip of a sleeping person); "press this button" is concrete and needs none.
- emotion: any fear, surprise, anger or humour; only information scores low.
- novelty: a new fact, number or example in the last 15 s; none scores low.
- pace: long sentences, few verbs and many fillers ("actually, I mean, you know") score low.
The chunk's score is the average of the five (lower score = stronger candidate for B-roll).

Then choose the chunks that get a clip. TARGET ("max" below, about 2 per minute): ${max}.
Best effort, not forced: aim to return ${max} clip(s) by picking the lowest-scoring chunks where a clear, concrete stock video clip strengthens what the speaker is saying — even if a chunk scores 5 or above.
Return fewer only if there are not enough suitable chunks (for example, heavy on-screen drawing/board work or no realistic stock video match).
Spread choices out (avoid back-to-back chunks; at least 15 s apart when possible), at most one clip per chunk.
For each chosen chunk give:
- "anchor": 2 to 4 words from the transcript inside that chunk, copied letter for letter, where the clip should start;
- "signal": which signal dropped most (repetition, abstract, emotion, novelty or pace);
- "why": one short line, why a visual clip helps there (required: it decides what to show);
- "show": 3 to 4 English words for what the viewer should see (concrete, visual, easy to find as stock video);
- "show_backup": a broader description, 3 to 4 English words.

OUTPUT FORMAT (JSON only):
{"chunks": [{"id": "c1", "repetition": 6, "abstract": 3, "emotion": 5, "novelty": 7, "pace": 4}],
 "choices": [{"chunk": "c1", "anchor": "<words>", "signal": "abstract", "why": "<one short line>", "show": "<3-4 words>", "show_backup": "<3-4 words>"}]}
`;
