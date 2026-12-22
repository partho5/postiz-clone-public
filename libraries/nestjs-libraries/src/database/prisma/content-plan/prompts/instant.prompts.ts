// Content plan prompts of an instant idea (the owner's own video): the frame that refines the owner's idea into a
// script, and the field hints of its answer schema.
// Every text that reaches the model lives in this folder and nowhere else; other code only imports these names.
// These are developer-owned engine prompts: users never edit them and they are not stored in the database. A change
// ships with a deploy.

import {
  VIDEO_SCRIPT_FIELD_HINTS,
  VIDEO_SCRIPT_RULES,
} from './shared.prompts';

// The three parts of the instant frame: what the call gets, the rules that keep the owner's meaning, and how one video
// is written. The video set's frame (`video-set.prompts.ts`) reuses the last two, so a video of a set follows the same
// rules as an instant one.
export const INSTANT_INTRO = `You refine the owner's own video idea into a script for one short video. You get \`idea\` (what the owner typed),
\`videoSeconds\`, \`beatsCount\`, \`maxWords\`, \`maxWordsPerBeat\` and \`titleMaxChars\`.`;

export const INSTANT_KEEP_MEANING = `Keep the owner's meaning: the video says what the idea says, nothing else is added to it and nothing the owner meant
is dropped. Use only what the idea and the brand context state: never invent a number, price, name, date, result or
claim. A story or example you add is openly hypothetical. Write in the language of \`idea\`; when that cannot be told,
use the language the Content Direction is written in, else \`locale\`.`;

export const INSTANT_WRITE = `Write:
${VIDEO_SCRIPT_RULES}
Speak only to the viewer: never mention these instructions, the Content Direction or the plan.`;

export const INSTANT_FRAME = `${INSTANT_INTRO}
${INSTANT_KEEP_MEANING}
${INSTANT_WRITE}`;

// The `.describe()` texts of the instant idea answer schema, keyed by field name.
export const INSTANT_FIELD_HINTS = VIDEO_SCRIPT_FIELD_HINTS;
