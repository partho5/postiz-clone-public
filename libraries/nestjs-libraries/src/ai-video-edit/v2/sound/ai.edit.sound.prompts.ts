// AI edit flow v2 (TS2-16, guide Step 30, V2): the prompts of the two sound calls and the one-line hints of the closed lists, byte-identical to
// the sim's for the same input (one different byte can give another model answer). Pure: it only builds text. The calls are in
// `AiVideoEditFlowService.soundCalls`.
// sim: sound.py:moments_prompt, music_prompt; sound_library.py:HINTS, plain.

// sim: sound_library.py:HINTS. One plain line per value, so a weak model reads the list the same way a person does.
export const SOUND_HINTS: { [axis: string]: { [value: string]: string } } = {
  moment: {
    hook: 'the opening line that grabs attention',
    key_point: 'the main point or claim the viewer must remember',
    build_up: 'tension rising just before a reveal or a punchline',
    reveal: 'the answer, the twist or the surprise is told',
    punchline: 'a joke or a witty line lands',
    question: 'the speaker asks the viewer something',
    warning: "a mistake to avoid, a danger, a firm 'don't'",
    win: 'a success, a result, a happy outcome',
    fail: 'a failure, a loss, something going wrong',
    sound_word: 'the speaker names or acts out a sound (a click, a boom, a ring)',
    topic_change: 'a new chapter or topic starts',
    ending: 'the closing line or the call to action',
  },
  mood: {
    funny: 'light and playful',
    awkward: 'cringe, embarrassing',
    exciting: 'energetic, pumped',
    inspiring: 'uplifting, motivating',
    warm: 'friendly, kind',
    sad: 'sorry, a loss',
    tense: 'suspense, pressure',
    scary: 'fear, danger',
    serious: 'matter of fact, firm',
    wonder: 'amazement, curiosity',
    calm: 'relaxed, quiet',
    sacred: 'spiritual, solemn',
  },
  intensity: {
    subtle: 'soft, barely noticed',
    clear: 'clearly heard but not loud',
    big: 'a strong hit; rare in a talk video, only for the one peak moment',
  },
  setting: {
    tech: 'technology, software, gadgets',
    business: 'business, money, marketing, careers',
    news_documentary: 'news, facts, reports',
    education: 'teaching, tutorials, explainers',
    nature_adventure: 'outdoors, travel, adventure',
    history_epic: 'history, big stories, drama',
    celebration: 'a party, a launch, good news',
    spiritual: 'faith, meditation, reflection',
  },
};

// sim: sound.py:moments_prompt's `energy` dict (the music call's ENERGY list).
export const MUSIC_ENERGY_LIST: { [value: string]: string } = { low: 'calm and light, barely moving', medium: 'light and gently moving' };

// sim: sound_library.py:plain. A closed list as prompt lines: "- name: hint".
export const plainList = (list: { [value: string]: string }): string =>
  Object.entries(list)
    .map(([key, hint]) => `- ${key}: ${hint}`)
    .join('\n');

// A visual of the plan as the moments call lists it (sim: sound.py:visuals): `at` is its entrance in seconds, `what` plain words.
export interface SoundVisual {
  id: string;
  at: number;
  start: number;
  what: string;
  effect: string;
}

// The lists the moments call may choose from (sim: sound_library.py:closed_lists, "sfx").
export interface SfxLists {
  moment: { [value: string]: string };
  mood: { [value: string]: string };
  intensity: { [value: string]: string };
}

// The lists the music call may choose from (sim: closed_lists, "music").
export interface MusicLists {
  mood: { [value: string]: string };
  intensity: { [value: string]: string };
  setting: { [value: string]: string };
}

// sim: sound.py:moments_prompt. `visLines`: the planned visuals as "- id at s: what" lines ("- none" when there is no visual); `toneLines`: the
// Clef mood-peak lines (empty without a profile or without peaks); `transcript`: the trimmed words as numbered sentences.
export const momentsPrompt = (lists: SfxLists, cap: number, transcript: string, visLines: string, toneLines: string[]): string => {
  const tone = toneLines.length
    ? 'HOW THE SPEAKER COMES ACROSS (heard and seen):\n' +
      toneLines.join('\n') +
      '\nSound follows this tone: playful or mocking → light, comic sounds; tense → low, dark hits; excited → brighter hits.\n\n'
    : '';
  return `You are the sound designer beside a skilled video editor, working on a short social-media talk video.
Goal: sound is emotional punctuation. It makes the viewer feel what the speaker means at that instant, like an
audience reacting: a joke lands, a reveal hits, a warning feels urgent. Restraint: silence is part of the rhythm.

Your job: name only the moments a skilled editor would really mark with a short sound effect, most important first.
At most ${cap}, usually far fewer; a talk with no such moment gets none. Follow what the speaker MEANS, never a single
keyword (in a negated sentence the words say the opposite of the meaning). The planned visuals are context, not
triggers: name one only when the sound belongs to it at that moment.

MOMENT (pick one):
${plainList(lists.moment)}
MOOD (pick one):
${plainList(lists.mood)}
INTENSITY (pick one):
${plainList(lists.intensity)}

THE TALK (sentence, start-end seconds, words):
${transcript}

PLANNED VISUALS (id, seconds, what):
${visLines}

${tone}OUTPUT: only this JSON.
{"moments": [
  {"time": <seconds, inside that sentence>,
    "anchor": "<the word or 2-3 words where the sound hits, copied letter for letter from the talk>",
    "visual": "<a visual id from the list, or none>",
    "moment": "<from MOMENT>", "mood": "<from MOOD>", "intensity": "<from INTENSITY>",
    "why": "<one plain line: what the viewer should feel here and why>"}
]}`;
};

// sim: sound.py:music_prompt. `musicLine`: how the speaker comes across (Clef; null without a profile).
export const musicPrompt = (lists: MusicLists, transcript: string, musicLine: string | null): string => {
  const cameAcross = musicLine ? `HOW THE SPEAKER COMES ACROSS (heard and seen): ${musicLine}\n\n` : '';
  return `You choose the background music for a short social-media talk video.
Goal: the music is a steady, gentle presence under the voice that sets the mood of the whole video. It never
competes with the speaker. Wanted: a bed that is present from the first second and stays steady; no slow build.

Your job: from the talk below, pick one value from each list for the music bed.

MOOD:
${plainList(lists.mood)}
ENERGY:
${plainList(MUSIC_ENERGY_LIST)}
SETTING (what the talk is about):
${plainList(lists.setting)}

THE TALK:
${transcript}

${cameAcross}OUTPUT: only this JSON.
{"music": {"mood": "<from MOOD>", "energy": "<from ENERGY>", "setting": "<from SETTING>",
  "why": "<one plain line: why this suits what the speaker says>"}}`;
};
