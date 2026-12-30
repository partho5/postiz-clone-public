// AI edit flow v2 (TS2-09, guide Step 12, V2): the prompt of the effects call, byte-identical to the sim's for the same input (one different byte can
// give another model answer). Pure: it only builds text. The calls are in `AiVideoEditFlowService.planEffects`.
// sim: run.py:EC_HEAD, EC_RULES, SECTION_HEAD, effects_prompt (the collection prompt; the effects collection is always on, the old prompt is not
// ported). At Basic the picture parts are left out (guide Q27 a): the PICTURES block, the three picture rules, the sentence about pictures in the
// still rule, the NO PICTURE section, the `visual` field and the picture names in the output format. Nothing else changes.

// sim: run.py:EC_HEAD.
export const EC_HEAD = `A speaker records a short video. Slide text fills the screen. The speaker's face is in a round facecam below it.
You are the video editor. Goal: keep the viewer watching so they do not scroll away.
Your tools are the moves of the face, moves of the camera, transitions and looks in the MENU below. Text overlays are done separately. Do not suggest any text.

THE MENU
Every effect below may be used at any time and in any mix. "Best for" is only a hint to help you choose well. It never forbids a choice. The app can only play the effect_ids listed here. Write each one exactly, for the length shown.
The order of the menu means nothing. Do not favour what is listed first.`;

// sim: run.py:SECTION_HEAD (the Clef prompt's SPEAKER MOMENTS section).
export const SECTION_HEAD =
  'SPEAKER MOMENTS (heard and seen; for facecam, transition or screen moves only, never a reason for an icon or animated clip):';

// What the rules are made from: the still limit (s), the first free second, the look-alike group lines and the picture limits.
export interface EffectsRulesInput {
  limit: string; // `{limit:g}`
  first: string; // `{first:g}`
  groups: string;
  pmax: string; // `{pmax}`
  pwin: string; // `{pwin:g}`
  pictures: boolean;
}

// sim: run.py:EC_RULES.format(...). Without pictures the sentence about them and the last three rules are left out.
export const effectsRules = ({ limit, first, groups, pmax, pwin, pictures }: EffectsRulesInput): string => {
  const pictureSentence = pictures ? ' An icon or animated clip is not a move and does not count.' : '';
  const base = `- The screen must never go still. No stretch longer than ${limit} s may pass with nothing changing. A change is anything in ACTIVITY (a slide change, drawing, the board) or a move from the menu during its first 2 s (a move that is held for longer does not count after 2 s).${pictureSentence} Look at STILL STRETCHES and fill every one of them from the menu, so that the gap between two changes is never more than ${limit} s. Measure the gap from the END of one change (a short move ends when it ends; a long move counts only until 2 s after its start) to the START of the next change. That gap is never more than ${limit} s. Use the fewest effects that keep every gap within the limit. Words that already come with a change within ${limit} s need nothing more.
- A pause inside a drawing (the speaker stops drawing for a while) is also a still stretch. Fill it like any other still stretch.
- Nothing starts in the first ${first} s of the video. The first moment stays clean.
- The edit has no fixed pattern: the first effect is chosen like any other, from the whole menu. No set first effect, no set last effect, no even rhythm. Choose each effect from what is being said at that second, and place it on a word or a phrase, not on a fixed spacing.
- Use the whole menu, and as many different effects as the video's length allows. A viewer who sees the same effect again and again gets bored. Count your effects as you write: no effect may be used a third time in one video. The caps in the menu are hard limits. Before you write each effect, look at the two before it, and pick something that looks clearly different. Never the same effect twice in a row. Never two effects of one look-alike group in a row:
${groups}
- Face moves are preferred when they fit the moment, and they may be used at any calm moment, not only for drawings. But the mix must stay varied: use transitions, camera moves and looks too. Count as you write: at most one effect in three is a face move.
- A slide change is a natural place for a transition. Put one on some slide changes, and let others stay a plain hard cut with no effect.
- Never start two effects within 1 s of each other. Only a face move that clears a drawing may share a moment with a spotlight on that drawing.
- Keep to "at most N per video" and "N s apart" for every effect_id.`;
  if (!pictures) {
    return base;
  }
  return `${base}
- During ACTIVITY the screen already moves. No icon or animated clip there.
- No icon or animated clip may start in a NO PICTURE time: a picture there would cover what the speaker shows.
- At most ${pmax} icons or animated clips in any ${pwin} s. Icons and animated clips never overlap each other.`;
};

// What the whole prompt is made from. `pictures`: the PICTURES block (`pics`, already formatted), the NO PICTURE section (`noPicture`).
export interface EffectsPromptInput {
  menu: string; // the collection menu (ends with a line break, as the sim's)
  rules: string;
  transcript: string;
  activityHead: string;
  activity: string;
  durationS: string; // `{dur:.1f}`
  stillText: string;
  pictures: boolean;
  pics: string;
  noPicture: string;
  // Experimental (AI_EDIT_EXP_EFFECTS_LINE_ID=1): ask for `line_id` ("s12") instead of echoing `script_reference`.
  lineIdOnly?: boolean;
  // Heavy + switch + capability gate: include §3C HTML canvas animation guidance.
  htmlAnimation?: boolean;
}

// §3C Haiku 5.5 block for html_animation (only emitted when the htmlAnimation gate is on; keeps the prompt byte-identical when off).
export const htmlAnimationPromptBlock = (lineIdOnly = false): string => {
  const refKey = lineIdOnly ? 'line_id' : 'script_reference';
  return `HTML CANVAS ANIMATIONS (effect_id: "html_animation"; a first-class visual choice alongside menu moves)
- Whenever the speaker describes a concrete visual story, daily routine, metaphor, comparison, cause-and-effect, or step-by-step action, prefer placing an "html_animation" over a plain menu move, text pop, or stock icon. For example: a visual metaphor (two weights tipping a balance scale, or water filling stacked cups) or a concrete action sequence (a character crossing items off a checklist as time passes, or gears meshing together).
- On longer videos, aim for ~1–3 per minute. On a short clip (~15–30 s), place 1 strong animation when a clear visualizable idea appears. Prefer placing the first good animation as early as reasonably possible (ideally 3–10 s, or later if no suitable moment exists yet). Return 0 only when the transcript is purely abstract/conversational with nothing worth illustrating visually.
- Avoid overlapping active drawing/board/slide ACTIVITY (top-band NO PICTURE windows do not block html_animation).
- Include "duration_s" (number, 2.0 to 5.0) and "creative_direction" (short, minimal plain-English description of what happens visually only — no hex colors, CSS, JS, or technical instructions; scope the scene naturally to duration_s).
- Output JSON fields when effect_id === "html_animation": "${refKey}", "effect_id": "html_animation", "anchor", "start", "end", "duration_s", "creative_direction", "reason".`;
};

export const effectsOutputEffectId = (pictures: boolean, htmlAnimation = false): string => {
  const ids = ['an effect_id from the menu'];
  if (pictures) ids.push('icon', 'animated_clip');
  if (htmlAnimation) ids.push('html_animation');
  return `<${ids.join(', or ')}>`;
};

export const htmlAnimationOutputFields = (htmlAnimation = false): string =>
  htmlAnimation
    ? `    "duration_s": "<html_animation only: number 2.0 to 5.0; otherwise omit>",
    "creative_direction": "<html_animation only: short minimal description of what happens visually; otherwise omit>",
`
    : '';

// sim: run.py:effects_prompt (`.strip()` is what the sim sends).
export const effectsPrompt = (i: EffectsPromptInput): string => {
  const picturesBlock = i.pictures
    ? `PICTURES (icon and animated clip, as before; they are a separate matter from the moves above)

${i.pics}

`
    : '';
  const htmlBlock = i.htmlAnimation ? `${htmlAnimationPromptBlock(i.lineIdOnly)}\n\n` : '';
  const noPictureSection = i.pictures
    ? `NO PICTURE (times where an icon or animated clip may not start):
${i.noPicture}

`
    : '';
  const effectId = effectsOutputEffectId(i.pictures, i.htmlAnimation === true);
  const visual = i.pictures
    ? `    "visual": "<icon or animated_clip: 2 to 4 plain English search words naming the picture; otherwise null>",
`
    : '';
  const htmlFields = htmlAnimationOutputFields(i.htmlAnimation === true);
  const refField = i.lineIdOnly
    ? `    "line_id": "<the transcript line id it belongs to, e.g. s12>",`
    : `    "script_reference": "<the full transcript line it belongs to, copied as is>",`;
  return `${EC_HEAD}

${i.menu}
${picturesBlock}${htmlBlock}RULES
${i.rules}

TRANSCRIPT (times in seconds):
${i.transcript}

${i.activityHead}
${i.activity}

STILL STRETCHES (nothing happens here yet, so YOU must fill them; the video is ${i.durationS} s long):
${i.stillText}

${noPictureSection}OUTPUT FORMAT (JSON only):
{"effects": [
  {
${refField}
    "effect_id": "${effectId}",
    "anchor": "<the word or 2-3 words in that line where it should appear, copied letter for letter from the line>",
    "start": 5.2,
    "end": 6.0,
${visual}${htmlFields}    "reason": "<one short line>"
  }
]}
`.trim();
};
