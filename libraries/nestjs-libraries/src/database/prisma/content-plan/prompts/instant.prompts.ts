// Content plan prompts of an instant idea (the owner's own video): the frame that refines the owner's idea into a
// script, and the field hints of its answer schema.
// Every text that reaches the model lives in this folder and nowhere else; other code only imports these names.
// These are developer-owned engine prompts: users never edit them and they are not stored in the database. A change
// ships with a deploy.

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
- \`title\`: specific, complete phrase (never cut off), at most \`titleMaxChars\` characters.
- \`why\`: one line connecting the video to the owner's customers.
- \`beats\`: exactly \`beatsCount\` items in speaking order, each \`{ hook, say }\`.
  - \`hook\`: very short plain-text screen cue (no markdown, list markers or line breaks), not a full sentence. Sets up tension; \`say\` pays it off.
  - \`say\`: exact words spoken verbatim on camera to "you". Prefer 1 short sentence (max 2), under \`maxWordsPerBeat\` words. Natural speech, not written prose or bullet fragments.
  - Be specific, never generic: name the exact cause, action or detail — never vague advice, filler, hype, clickbait or lecturing.
  - Be direct and confident: give clear instructions ("do this", "stop doing that"), not hedged wording ("maybe try", "it is better to", "could help"). Never promise results or invent claims.
  - Use plain, universal words and simple sentences anyone worldwide understands; no idioms or slang.
  - One distinct point per beat; never repeat or recap. Open Beat 1 on the real cause, a wrong assumption, or a sharp question that sparks instant recognition (not the speaker). Connect cause to fix so the viewer trusts the speaker; where it fits, name what to skip.
  - Do not add a story unless asked; if used, keep it to one short hypothetical line.
  - Total words across all \`say\` texts and \`closingLine\` must stay under \`maxWords\` (a ceiling, not a target — shorter is better). For non-space languages, match the same spoken time.
- \`closingLine\`: one short, direct, non-salesy call to action, counted inside \`maxWords\`.
Speak only to the viewer: never mention these instructions, the Content Direction or the plan.`;

export const INSTANT_FRAME = `${INSTANT_INTRO}
${INSTANT_KEEP_MEANING}
${INSTANT_WRITE}`;

// The `.describe()` texts of the instant idea answer schema, keyed by field name.
export const INSTANT_FIELD_HINTS = {
  title: 'A short, plain, specific title.',
  why: "One line connecting the video to the owner's customers.",
  beats: 'Exactly beatsCount items in speaking order.',
  hook: 'Very short plain-text screen cue, not a full sentence.',
  say: 'Exact verbatim spoken line (under maxWordsPerBeat words, 1-2 short sentences). Specific, never generic; direct, confident, plain universal words.',
  closingLine: 'One short, direct, non-salesy call to action, counted inside maxWords.',
};
