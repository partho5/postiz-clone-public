// AI edit flow v2 (TS2-13, guide Step 17, V2): the pick call's prompts, byte-identical to the sim's (`build-plan.py:pick`). Every text a model reads is a
// variable in a `*.prompts.ts` file.

// The rule both forms end with (sim: `rule`).
export const PICK_RULE =
  'Pick the one that shows the meaning. A more general picture is fine when it shows the same thing. Answer -1 only when every result shows something else. Answer with the number only.';

// Static icons are shown as pictures after their number (a logo can hide behind a plain name): the prompt goes after the images (V2).
export const staticPickPrompt = (meaning: string): string => `Above are icon search results, each after its number. ${PICK_RULE}\nMeaning: ${meaning}`;

// The label of one icon image (sim: `f"{k}: {h['name']}"`).
export const pickLabel = (k: number, name: string): string => `${k}: ${name}`;

// Clips are shown by name (their previews are videos).
export const lottiePickPrompt = (meaning: string, names: readonly string[]): string =>
  `These are animation search results, by name. ${PICK_RULE}\nMeaning: ${meaning}\n` + names.map((name, k) => pickLabel(k, name)).join('\n');
