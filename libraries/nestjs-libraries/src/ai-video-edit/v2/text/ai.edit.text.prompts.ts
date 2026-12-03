// AI edit flow v2 (TS2-08, guide Step 11, V2): the prompt of the text call, byte-identical to the sim's for the same input (one different
// byte can give another model answer). Pure: it only builds text. The call is in `AiVideoEditFlowService.planText`.
// sim: run-textovertlay-suggets.py:INPUT (`.strip()` is what the sim sends).

// `textSeconds`: "1.5 to 2.5"; `transcript`: the trimmed words as numbered sentences; `moodBlock`: the KNOWN MOOD section and a blank line
// after it, or ""; `busy`: the BUSY ranges and moments.
export const textPrompt = (textSeconds: string, transcript: string, moodBlock: string, busy: string): string => `A speaker talks in a short video. You are a commentator beside the speaker. Your short comments appear on screen.
Goal: keep the viewer hooked so they do not scroll away. Each comment pulls the viewer toward what the speaker says next. **Main purpose is The viewer connects with the talk.**

Rules:
- 1 to 3 simple words, in the language of the transcript.
- On screen ${textSeconds} seconds, during the speech.
- Never during BUSY times.
- Skip a sentence if a comment adds nothing.

TRANSCRIPT (times in seconds):
${transcript}

${moodBlock}BUSY (times in seconds):
${busy}

OUTPUT FORMAT (JSON only):
{"overlays": [
  {
    "start": 0.9,
    "end": 3.9,
    "overlay_text": "<1 to 3 words>",
    "anchor": "<the word or 2-3 words in that line where it should appear, copied letter for letter from the line>",
    "why": "<one short line>",
    "script_reference": "<the full transcript line it belongs to, copied as is, e.g. s2 [4.76-11.08]: ...>"
  }
]}`;
