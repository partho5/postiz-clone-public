// AI edit flow v2 (TS2-10, guide Step 13, V2): the prompt of the B-roll call, byte-identical to the sim's for the same input (one different byte
// can give another model answer). Pure: it only builds text. The call is in `AiVideoEditFlowService.planBrollCall`.
// sim: broll.py:prompt.

// `transcript`: the trimmed words as numbered sentences with times; `rows`: one line per allowed chunk ("c1 [4.76-11.08 s]: facts"); `max`: the
// most clips.
export const brollPrompt = (transcript: string, rows: string, max: number): string => `A speaker talks to the camera in a short video. Sometimes a viewer drifts away. A short stock video clip (B-roll) that
fills the screen for 2 to 4 seconds while the voice goes on can win the viewer back. You decide which stretches of the talk need one.
Use only measurable signals, never "it feels boring".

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
The chunk's score is the average of the five. Below 5 means the chunk needs B-roll.

Then choose the chunks that get a clip. MAXIMUM ("max" below): ${max}.
You can return 0 to max. Return fewer if the video is already strong.
The number is a maximum, never a target. Choose only chunks scoring below 5, at most one clip per chunk.
For each chosen chunk give:
- "anchor": 2 to 4 words from the transcript inside that chunk, copied letter for letter, where the clip should start;
- "signal": which signal dropped most (repetition, abstract, emotion, novelty or pace);
- "why": one short line, why it is boring there (required: it decides what to show);
- "show": 3 to 4 English words for what the viewer should see (concrete, visual, easy to find as stock video);
- "show_backup": a broader description, 3 to 4 English words.

OUTPUT FORMAT (JSON only):
{"chunks": [{"id": "c1", "repetition": 6, "abstract": 3, "emotion": 5, "novelty": 7, "pace": 4}],
 "choices": [{"chunk": "c1", "anchor": "<words>", "signal": "abstract", "why": "<one short line>", "show": "<3-4 words>", "show_backup": "<3-4 words>"}]}
`;
