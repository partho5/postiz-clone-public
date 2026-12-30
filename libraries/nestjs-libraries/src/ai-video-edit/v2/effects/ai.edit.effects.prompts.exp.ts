// TEMPORARY EXPERIMENTAL PROMPT COPY (gated by AI_EDIT_EXP_MEDIA_PROMPT=1).
// Copied from `ai.edit.effects.prompts.ts` without modifying the original so it can be toggled off or deleted cleanly.
// Goal: encourage ~2 pictures per minute (best effort, not forced) with a mix of at least 1 `animated_clip` and 1 `icon`
// whenever safe, non-ACTIVITY, non-NO PICTURE moments exist.
import {
  EffectsPromptInput,
  EffectsRulesInput,
  effectsOutputEffectId,
  htmlAnimationOutputFields,
  htmlAnimationPromptBlock,
} from './ai.edit.effects.prompts';

export const EC_HEAD_EXP = `A speaker records a short video. Slide text fills the screen. The speaker's face is in a round facecam below it.
You are the video editor. Goal: keep the viewer watching so they do not scroll away.
Your tools are the moves of the face, moves of the camera, transitions and looks in the MENU below, plus visual overlays (ICON and ANIMATED CLIP) in PICTURES below. Text overlays are done separately. Do not suggest any text.

THE MENU
Every effect below may be used at any time and in any mix. "Best for" is only a hint to help you choose well. It never forbids a choice. The app can only play the effect_ids listed here. Write each one exactly, for the length shown.
The order of the menu means nothing. Do not favour what is listed first.`;

export const SECTION_HEAD_EXP =
  'SPEAKER MOMENTS (heard and seen; primarily for facecam, transition or screen moves, though a strong key point may inspire a picture only outside ACTIVITY and NO PICTURE windows):';

// Best-effort picture target for the video length: ~2 per minute, at least 2 (1 animated_clip + 1 icon), capped at 4
// to stay within the contract's `i_scale_pop.max_per_video = 4`.
export const picturesTargetCount = (durationS: number): number => Math.min(4, Math.max(2, Math.round((2 * durationS) / 60)));

export const PICTURE_GUIDE_EXP: { [kind: string]: { name: string; guide: string } } = {
  icon: {
    name: 'ICON',
    guide: 'Use it when a crisp static visual says a concrete spoken noun or idea at a glance (1 to 1.5 s).',
  },
  animated_clip: {
    name: 'ANIMATED CLIP',
    guide:
      'A short looping IconScout animation (2 to 4 s). Actively look for at least one moment—a process, concept, feeling, comparison, action, or metaphor—that is clearer or more engaging with motion than a static icon.',
  },
};

export const effectsRulesExp = ({ limit, first, groups, pmax, pwin, pictures }: EffectsRulesInput): string => {
  const pictureSentence = pictures ? ' An icon or animated clip is not a move and does not count toward filling still stretches.' : '';
  const base = `- The screen must never go still. No stretch longer than ${limit} s may pass with nothing changing. A change is anything in ACTIVITY (a slide change, drawing, the board) or a move from the menu during its first 2 s (a move that is held for longer does not count after 2 s).${pictureSentence} Look at STILL STRETCHES and fill every one of them from the menu, so that the gap between two changes is never more than ${limit} s. Measure the gap from the END of one change (a short move ends when it ends; a long move counts only until 2 s after its start) to the START of the next change. That gap is never more than ${limit} s. Use the fewest menu moves needed to keep every still-stretch gap within the limit (this does NOT limit your PICTURES target below). Words that already come with a change within ${limit} s need no extra move.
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

export const effectsPromptExp = (i: EffectsPromptInput): string => {
  const durationNum = Number.parseFloat(i.durationS);
  const target = Number.isFinite(durationNum) ? picturesTargetCount(durationNum) : 2;
  const picturesHtmlNote = i.htmlAnimation
    ? 'An html_animation (see below) may replace a picture whenever a custom visual scene illustrates the idea better.\n'
    : '';
  const picturesBlock = i.pictures
    ? `PICTURES (icon and animated clip; visual overlays separate from the menu moves above)
TARGET (best effort, not forced): aim for about ${target} picture(s) in this ${i.durationS} s video (~2 per minute).
Try to include a mix with at least 1 animated_clip (2 to 4 s) and at least 1 icon (1 to 1.5 s) whenever suitable moments exist.
Only skip or return fewer if there are genuinely not enough safe moments outside ACTIVITY and NO PICTURE times.
${picturesHtmlNote}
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
  return `${EC_HEAD_EXP}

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
