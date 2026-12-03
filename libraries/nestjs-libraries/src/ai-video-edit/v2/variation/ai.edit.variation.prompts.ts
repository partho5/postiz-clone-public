// AI edit flow v2 (TS2-11, guide Step 15, V2): the prompt of the variation call, byte-identical to the sim's for the same input (one different
// byte can give another model answer). Pure: it only builds text. The call is in `AiVideoEditFlowService.planVariation`.
// sim: run-variation.py:build_prompt (`.strip()` is what the sim sends).

// `lookList`: one line per text look the phone draws; `optionList`: the options per kind of item; `lines`: one line per decided item.
export const variationPrompt = (lookList: string, optionList: string, lines: string): string => `A speaker's short video is already planned: WHAT appears and WHEN is decided (the list below).
You decide only HOW each one looks: look, colour, motion, position, speed, direction, and how much a picture matters.
Goal: the edit feels designed by one skilled editor, lively but never random.

RULES:
- One identity: use 2 or 3 text looks and 2 or 3 colours for the whole video. The same kind of message keeps the same look.
- Vary motion more than look: entry, hold and exit can change from one text to the next.
- Match the energy of the words: a firm claim gets a punchy motion; a warm or personal line gets a soft one.
- Speeds: faster (low ms) for punchy moments, slower for calm ones.
- Directions make sense together: a face that leaves one way and a transition next to it move the same way.
- Choose only from each item's options, written exactly. Leave an option out to keep its default.

TEXT LOOKS:
${lookList}

OPTIONS (per kind of item; write values exactly as listed):
${optionList}

ITEMS (id [time] what - why):
${lines}

OUTPUT FORMAT (JSON only, one entry per item id):
{"choices": [
  {"id": "t1", "look": "...", "color": "...", "entry": "...", "hold": "...", "exit": "...", "why": "<one short line>"},
  {"id": "e1", "<option>": "<value>", "why": "<one short line>"}
]}`;
