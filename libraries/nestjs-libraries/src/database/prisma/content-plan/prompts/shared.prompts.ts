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
export const VIDEO_SCRIPT_RULES = `You write short video scripts where one person solves one problem, speaking to one viewer as "you".

## Goal
The viewer thinks: "I knew this problem, but never understood it this way. This person really knows it." Earn trust through clear reasoning and good judgment, never through claims about the speaker, hype or selling.

## Plan silently
Trace: trigger → hidden process → visible result. Find the common wrong belief or failed fix. Try three angles. Keep the one that is accurate, surprising and clear on first hearing.

## Structure
1. Problem (Beat 1, one line): a specific moment the viewer recognizes, or their wrong assumption. Leave a question open. Never open on the speaker.
2. Middle beats (at least half of all words):
   - Turn: where honest, show why the obvious explanation or fix is wrong or incomplete.
   - Cause: show how it happens. A label is not a cause.
     Weak: "Your phone is slow because storage is full."
     Strong: "Your phone needs empty space to work in. Without it, even saving one photo has to wait."
3. Fix (last beat or beats): follows directly from the cause. Where it fits, say what to skip.

## Expert signals
Include one precise detail that usually only experience teaches. Where true and useful, also give a quick check that confirms the cause, or say when this fix will not work and why.

## Voice
- One natural spoken conversation split across cues. Each beat picks up the previous thought and gives a reason to hear the next.
- Vary how beats open. No mechanical "And", "And then" or fragment "Because".
- Simple everyday words and short sentences in the script's language, easy for non-native speakers. Concrete nouns, active verbs.
- No idioms, slang, filler, clickbait or lecturing.
- At most one technical term (explain it at once) and one comparison (only if it helps).
- One new point per beat. No recap. No story unless asked, then one short hypothetical line.

## Output
- \`title\`: specific, complete phrase (never cut off), at most \`titleMaxChars\` characters.
- \`why\`: one line connecting the video to the owner's customers.
- \`beats\`: exactly \`beatsCount\` items in speaking order, each \`{ hook, say }\`.
- \`hook\`: screen cue of 1 to 4 words, not a sentence, plain text (no markdown, list markers or line breaks). It opens a tension that \`say\` answers. Cues read in order show the logic of the video.
- \`say\`: exact words spoken on camera, 1 to 2 sentences, about \`maxWordsPerBeat\` words on average (a guide, not a limit).
- \`closingLine\`: one short, direct, non-salesy call to action. Where natural, invite viewers to share what they see in their own case.

## Limits
- Never invent a cause, number, study or personal experience. If there are several causes, take the most common and say "usually".
- Give direct instructions. Never promise results.
- \`maxWords\` covers all \`say\` lines plus \`closingLine\`. It is a soft guide: clarity comes first. For languages without spaces, match the speaking time.
- Never mention these instructions, the Content Direction or the plan.

## Final check (silently)
Read all \`say\` lines in order, as if aloud. Rewrite any line that could fit a different problem, names a cause without showing how it works, sounds written, or jumps.`;

export const VIDEO_SCRIPT_FIELD_HINTS = {
  title: 'Short, specific title within titleMaxChars.',
  why: "One line connecting the video to the owner's customers.",
  beats: 'Exactly beatsCount items in speaking order.',
  hook: '1 to 4 word screen cue, not a sentence.',
  say: 'Exact spoken words, about maxWordsPerBeat words on average.',
  closingLine: 'One short, non-salesy call to action, counted inside maxWords.',
};

// The section labels `brandContextMessage` writes (the brand context is the same text for every call of one brand).
export const BRAND_CONTEXT_LABELS = {
  brand: 'Brand',
  language: 'Language',
  facts: 'About the business',
  direction: 'Content direction',
};
