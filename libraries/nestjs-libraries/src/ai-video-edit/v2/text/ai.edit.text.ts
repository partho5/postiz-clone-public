// AI edit flow v2 (TS2-08, guide Step 11): the text call's input and its answer, ported from the sim (`run-textovertlay-suggets.py`:
// text_seconds, busy_text, mood_block, INPUT; `common.py:answer_json`; `run-variation.py:core_items` for the fields read from each overlay).
import { ActivityRow } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/ai.edit.abridge';
import { ClefProfile, knownMoodSection } from '@gitroom/nestjs-libraries/ai-video-edit/v2/clef/ai.edit.clef.profile';
import { SubtitleWord, transcript } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/ai.edit.transcript';
import { formatG } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/format';
import { AnswerError, answerJson } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/answer';
import { contractEffects } from '@gitroom/nestjs-libraries/ai-video-edit/v2/registry/ai.edit.registry';
import { textPrompt } from '@gitroom/nestjs-libraries/ai-video-edit/v2/text/ai.edit.text.prompts';

// The effect every text overlay uses (sim: run-variation.py:core_items, `effect_id` "x_pop").
export const TEXT_EFFECT_ID = 'x_pop';

// sim: run-textovertlay-suggets.py:text_seconds. The text effect's allowed length in the registry, e.g. "1.5 to 2.5".
export const textSeconds = (): string => `1.5 to ${formatG(contractEffects().get(TEXT_EFFECT_ID)!.max_duration_ms / 1000)}`;

// sim: run-textovertlay-suggets.py:busy_text. The abridged activity as ranges (start != end) and moments (start == end), in seconds.
export const busyText = (rows: ActivityRow[]): string => {
  const ranges = rows.filter(([a, b]) => a !== b).map(([a, b]) => `${formatG(a)}-${formatG(b)}`);
  const moments = rows.filter(([a, b]) => a === b).map(([a]) => formatG(a));
  return `ranges: ${ranges.join(', ')}\nmoments: ${moments.join(', ')}`;
};

// What the text prompt is made from: the trimmed words, the abridged activity, the Clef profile in output time (null without Clef) and
// the switch `clef_mood_to_text` (K7; off keeps the prompt as it was without the mood section).
export interface TextInput {
  words: SubtitleWord[];
  activity: ActivityRow[];
  clef: ClefProfile | null;
  moodToText: boolean;
  // Pre-decided HTML canvas animation windows [start, end] in output seconds so text overlays avoid them.
  htmlAnimationWindows?: ReadonlyArray<readonly [number, number]>;
}

const mergeBusyActivity = (
  activity: ActivityRow[],
  htmlAnimationWindows?: ReadonlyArray<readonly [number, number]>
): ActivityRow[] => {
  const extra = (htmlAnimationWindows ?? [])
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a)
    .map(([a, b]): ActivityRow => [a, b, 'html animation']);
  if (!extra.length) {
    return activity;
  }
  return [...activity, ...extra].sort((x, y) => x[0] - y[0] || x[1] - y[1]);
};

// sim: run-textovertlay-suggets.py:INPUT (the prompt sent, stripped), with mood_block: the KNOWN MOOD section, a blank line after it.
export const buildTextPrompt = (input: TextInput): string => {
  const section = knownMoodSection('text', input.clef, input.moodToText);
  const busy = busyText(mergeBusyActivity(input.activity, input.htmlAnimationWindows));
  return textPrompt(textSeconds(), transcript(input.words), section ? `${section}\n\n` : '', busy);
};

// One text overlay the model suggested, with the fields the sim reads from it (run-variation.py:core_items: `start`, `end`, `overlay_text`
// are required; `anchor`, `why`, `script_reference` are optional and default to None, "" and "").
export interface TextOverlay {
  start: number;
  end: number;
  overlay_text: string;
  anchor: string | null;
  why: string;
  script_reference: string;
}

// sim: common.py:answer_json(text, "overlays") and the fields core_items reads. Throws `AnswerError` when the answer is no JSON, has no
// `overlays` list, or an overlay lacks `start`, `end` (numbers) or `overlay_text` (a string): the sim's run stops there, here the call
// is made again (Q14). The answer's words are never put in the error.
export const parseOverlays = (answer: string): TextOverlay[] => {
  const rows = answerJson(answer, 'overlays');
  if (!Array.isArray(rows)) {
    throw new AnswerError('TypeError');
  }
  return rows.map((row): TextOverlay => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new AnswerError('TypeError');
    }
    const t = row as Record<string, unknown>;
    for (const key of ['start', 'end', 'overlay_text']) {
      if (!(key in t)) {
        throw new AnswerError('KeyError');
      }
    }
    if (typeof t.start !== 'number' || typeof t.end !== 'number' || typeof t.overlay_text !== 'string') {
      throw new AnswerError('TypeError');
    }
    return {
      start: t.start,
      end: t.end,
      overlay_text: t.overlay_text,
      anchor: typeof t.anchor === 'string' ? t.anchor : null,
      why: typeof t.why === 'string' ? t.why : '',
      script_reference: typeof t.script_reference === 'string' ? t.script_reference : '',
    };
  });
};
