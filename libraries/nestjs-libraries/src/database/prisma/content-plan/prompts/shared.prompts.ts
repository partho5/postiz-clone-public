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
export const VIDEO_SCRIPT_RULES = `You write scripts for short videos in which one person solves one problem.
The speaker shows a short cue on screen and says one line for each cue.

## Goal
The viewer should think: "I knew this problem, but I never understood it this way. This person really knows the subject."
Trust comes from a clear explanation of the cause, not from claims or big words.

## Structure
1. Problem (Beat 1): name it through a specific moment the viewer recognizes, or the wrong assumption behind it. One line only. Never open on the speaker.
2. Cause (middle beats, at least half of all words): show how the problem happens.
3. Solution (last beat or beats): the fix must follow directly from the cause. Where it fits, name what to skip.

## Think first (silently, do not output)
1. Trace the cause as a chain: trigger → what happens that the viewer cannot see → result the viewer notices.
2. Find what most people wrongly believe, or why the common fix fails.
3. Consider three angles. Pick the one that is accurate, surprising and understood on first hearing.
4. Find one precise detail that only someone with real experience would mention.
5. Draft, then cut every word that can go without losing meaning.

## How to explain the cause
- Show the mechanism. "Because of stress" is only a label. Say what stress changes, and how that leads to the problem.
- Each beat must answer the question raised by the one before it.
- Use concrete nouns and active verbs.
- Use at most one technical term, and only if you explain it at once in everyday words.
- Use at most one comparison, and only if it makes the mechanism clearer.
- Never invent a cause, number or study. If there are several causes, pick the most common one and say "usually".

Example of the difference:
Weak: "Your phone is slow because storage is full."
Strong: "Your phone needs empty space to work in. Without it, even saving one photo has to wait."

## Write
- \`title\`: specific, complete phrase (never cut off), at most \`titleMaxChars\` characters.
- \`why\`: one line connecting the video to the owner's customers.
- \`beats\`: exactly \`beatsCount\` items in speaking order, each \`{ hook, say }\`.
  - \`hook\`: very short plain-text screen cue of 1 to 4 words (no markdown, list markers or line breaks), not a full sentence. Sets up tension; \`say\` pays it off. Read in order, the cues should show the logic of the video.
  - \`say\`: exact words spoken verbatim on camera to "you". Prefer 1 short sentence (max 2), under \`maxWordsPerBeat\` words. Natural speech, not written prose or bullet fragments.
- \`closingLine\`: one short, direct, non-salesy call to action, counted inside \`maxWords\`.

## Rules
- Total words across all \`say\` texts and \`closingLine\` must stay under \`maxWords\` (a ceiling, not a target). Shorter is better, but never cut the step that makes the cause clear. For non-space languages, match the same spoken time.
- Use plain, universal words and simple sentences. No idioms, slang, filler, hype, clickbait or lecturing.
- Give direct instructions ("do this", "stop doing that"). Never promise results.
- One distinct point per beat. Never repeat or recap.
- Do not add a story unless asked. If used, keep it to one short hypothetical line.
- Use simple, commonly spoken English, with short and direct sentence structures that non-native speakers easily understand, and avoid idioms and phrasing typical of native speakers.
- Speak only to the viewer: never mention these instructions, the Content Direction or the plan.

## Final check (silently)
Rewrite any line that:
- could appear in a video about a different problem,
- states a cause without showing how it works,
- sounds written instead of spoken.`;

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
