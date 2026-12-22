// Content plan prompts shared by every call: the rules sent with each request and the labels of the brand context
// message.
// Every text that reaches the model lives in this folder and nowhere else; other code only imports these names.
// These are developer-owned engine prompts: users never edit them and they are not stored in the database. A change
// ships with a deploy.

export const PLANNER_RULES = `Return only the JSON asked for, matching the given schema.
Language: write every text in the language the owner uses in the Content Direction. If that cannot be told, use the
language given as \`locale\`. Do not translate the owner's wording into another language and do not add a language the
owner did not use.
Trust rules:
- Use only facts the owner gave. Never state or imply a number, price, discount, date, duration, statistic, result,
  customer name, quote, testimonial, award or news that the owner did not give.
- Never make a medical, legal, financial or safety claim the owner did not make, and never promise a result.
- A story or example must be openly hypothetical ("imagine someone who..."), never presented as a real case or a real
  customer.
- Ideas must serve the real problems of the owner's customers, as the owner described them.
- No generic filler openings, no clickbait, no hashtags.`;

// The single source of truth for writing one short video's script and field hints across instant, video-set, week and day calls.
export const VIDEO_SCRIPT_RULES = `- \`title\`: specific, complete phrase (never cut off), at most \`titleMaxChars\` characters.
- \`why\`: one line connecting the video to the owner's customers.
- \`beats\`: exactly \`beatsCount\` items in speaking order, each \`{ hook, say }\`.
  - \`hook\`: very short plain-text screen cue (no markdown, list markers or line breaks), not a full sentence. Sets up tension; \`say\` pays it off.
  - \`say\`: exact words spoken verbatim on camera to "you". Prefer 1 short sentence (max 2), under \`maxWordsPerBeat\` words. Natural speech, not written prose or bullet fragments.
  - Be specific, never generic: name the exact cause, action or detail — never vague advice, filler, hype, clickbait or lecturing.
  - Be direct and confident: give clear instructions ("do this", "stop doing that"), not hedged wording ("maybe try", "it is better to", "could help"). Never promise results or invent claims.
  - Use plain, universal words and simple sentences anyone worldwide understands; no idioms or slang.
  - One distinct point per beat; never repeat or recap. Open Beat 1 on the real cause, a wrong assumption, or a sharp question that sparks instant recognition (not the speaker). Connect cause to fix so the viewer trusts the speaker; where it fits, name what to skip.
  - Do not add a story unless asked; if used, keep it to one short hypothetical line.
  - Total words across all \`say\` texts and \`closingLine\` of one video must stay under \`maxWords\` (a ceiling, not a target — shorter is better). For non-space languages, match the same spoken time.
- \`closingLine\`: one short, direct, non-salesy call to action, counted inside \`maxWords\`.`;

export const VIDEO_SCRIPT_FIELD_HINTS = {
  title: 'A short, plain, specific title.',
  why: "One line connecting the video to the owner's customers.",
  beats: 'Exactly beatsCount items in speaking order.',
  hook: 'Very short plain-text screen cue, not a full sentence.',
  say: 'Exact verbatim spoken line (under maxWordsPerBeat words, 1-2 short sentences). Specific, never generic; direct, confident, plain universal words.',
  closingLine: 'One short, direct, non-salesy call to action, counted inside maxWords.',
};

// The section labels `brandContextMessage` writes (the brand context is the same text for every call of one brand).
export const BRAND_CONTEXT_LABELS = {
  brand: 'Brand',
  language: 'Language',
  facts: 'About the business',
  direction: 'Content direction',
};
