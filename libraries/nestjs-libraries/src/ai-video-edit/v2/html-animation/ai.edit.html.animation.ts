// AI edit flow v2 (Phase 3.1): HTML canvas animation prompt, extractor, static validator, hashing, and effects job filter.
// Pure module — never executes generated JavaScript (`new vm.Script` is used for syntax parsing only) and never logs
// customer scripts or creative direction text.
import { createHash } from 'crypto';
import * as vm from 'vm';
import { MAX_HTML_BYTES } from '../../assets/edit.asset.files';
import { EffectItem } from '../effects/ai.edit.effects';
import { activityText, type ActivityRow } from '../plan/ai.edit.abridge';
import { spokenWords, type SubtitleWord } from '../plan/ai.edit.transcript';
import { AnswerError } from '../py/answer';
import { pyRound } from '../py/format';

export const HTML_ANIM_WIDTH = 1280;
export const HTML_ANIM_HEIGHT = 720;
export const HTML_ANIM_FPS = 30;
export const HTML_ANIM_MIN_DURATION_S = 2.0;
export const HTML_ANIM_MAX_DURATION_S = 6.0;
export const HTML_ANIM_DEFAULT_FADE_MS = 150;
// Never start an HTML animation before 1.0 s (matches `first_second_guard`).
export const HTML_ANIM_FIRST_FREE_S = 1.0;
// Matches `contract.mirror.ts` `html_animation.max_per_video`.
export const HTML_ANIM_MAX_PER_VIDEO = 18;

export interface HtmlAnimationPromptInput {
  creativeDirection: string;
  durationSec: number;
  width?: number;
  height?: number;
  fps?: number;
}

export interface HtmlAnimationPrompt {
  system: string;
  user: string;
}

export type HtmlAnimationValidationResult =
  | { ok: true }
  | { ok: false; reason: string };

export interface HtmlAnimationJob {
  index: number;
  start: number;
  end: number;
  duration_s: number;
  creative_direction: string;
  reason?: string;
  anchor?: string;
  script_reference?: string;
}

export const buildHtmlAnimationPrompt = ({
  creativeDirection,
  durationSec,
  width = HTML_ANIM_WIDTH,
  height = HTML_ANIM_HEIGHT,
  fps = HTML_ANIM_FPS,
}: HtmlAnimationPromptInput): HtmlAnimationPrompt => ({
  system: `Output ONLY a complete, valid, self-contained HTML5 document (<!doctype html>...</html>) with inline CSS and JavaScript rendering a pure <canvas> animation ready for deterministic frame-by-frame MP4 export. Use natural, balanced color fills/strokes (do NOT render black-and-white/monochrome unless explicitly requested). Total timeline duration MUST equal ${durationSec} seconds.

HOST & MP4 EXPORT CONTRACT (MANDATORY):
- The host application renders this HTML to MP4 externally. Therefore this HTML must contain ONLY the pure animation inside a single <canvas> element.
- FORBIDDEN inside the generated HTML: play/pause/replay/stop/reset/export buttons, sliders, scrubbers, progress bars, elapsed timers, FPS/frame counters, or any HTML/SVG/CSS UI overlays around or over the canvas.
- Draw ALL visuals and concise topic-relevant labels directly onto the single <canvas>. No external URLs, assets, libraries, or web fonts (system fonts only) so canvas.toDataURL("image/png") is never tainted.
- Use fixed even-integer canvas backing dimensions: width = ${width}, height = ${height} (16:9). Set canvas.width and canvas.height directly; do NOT scale by devicePixelRatio, do NOT read window.innerWidth/innerHeight, and do NOT resize the canvas in a resize listener.
- Scale the canvas visually to fit any viewport with CSS only (centered on a matching opaque body background; margin:0; overflow:hidden; canvas { display:block; max-width:100vw; max-height:100vh; width:auto; height:auto; object-fit:contain; }).
- Framing for video overlays: start readable from t = 0, hold the resolved final frame briefly before ${durationSec}s (so fade-out never clips the payoff), and keep the bottom ~20–25% clear of labels/key subjects (captions render on top in 16:9 output). Keep drawn text labels, pills, titles, and speech bubbles cleanly spaced with generous padding so they never overlap each other, chart axes, or key subjects.
- Define renderFrame(t) as a standalone top-level function, then register window.__ANIMATION__ synchronously at top level (after creating the canvas, NOT inside window.onload/setTimeout):
  function renderFrame(t) {
    // pure synchronous renderer for timestamp t in [0, durationSec] seconds
  }
  window.__ANIMATION__ = {
    canvas,              // HTMLCanvasElement
    width: ${width},     // even integer matching canvas.width
    height: ${height},   // even integer matching canvas.height
    durationSec: ${durationSec},
    fps: ${fps},         // 30 (matches video output fps)
    renderFrame          // reference to the top-level renderFrame function above
  };
- renderFrame(t) MUST be deterministic and pure in t:
  * Clamp t to [0, durationSec].
  * Start every frame with ctx.setTransform(1,0,0,1,0,0); ctx.globalAlpha=1; ctx.globalCompositeOperation="source-over"; ctx.shadowBlur=0; then fill the entire canvas (0,0,width,height) with an opaque background color (no transparent frames).
  * Balance every ctx.save() with ctx.restore().
  * Never call Date.now(), performance.now(), or unseeded Math.random() inside renderFrame(t), and never accumulate mutable frame-to-frame state (e.g. x += vx). Pre-compute any randomness once at startup using a deterministic seeded PRNG (e.g. mulberry32).
- Auto-preview bootstrap at the bottom of <script> (always call window.__ANIMATION__.renderFrame):
  window.__ANIMATION__.renderFrame(0);
  if (!window.__MANUAL_RENDER__) {
    const startMs = performance.now();
    const tick = (now) => {
      window.__ANIMATION__.renderFrame(((now - startMs) / 1000) % ${durationSec});
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }`,
  user: `Duration: ${durationSec} seconds
Canvas size: ${width}x${height} (${fps} fps)

Visual direction:
${creativeDirection}`,
});

const FENCE_RE = /```(?:html|htm)?\s*([\s\S]*?)```/gi;
const DOCTYPE_HTML_RE = /<!doctype\s+html\b[\s\S]*<\/html>/i;

const matchDocument = (raw: string): string => {
  const match = raw.match(DOCTYPE_HTML_RE);
  return match ? match[0].trim() : '';
};

export const extractHtml = (text: string): string => {
  if (typeof text !== 'string' || !text.trim()) {
    return '';
  }
  for (const fence of text.matchAll(FENCE_RE)) {
    const doc = matchDocument(fence[1]);
    if (doc) {
      return doc;
    }
  }
  return matchDocument(text);
};

interface ExtractedScript {
  attrs: string;
  code: string;
}

const SCRIPT_OR_COMMENT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>|<!--[\s\S]*?-->/gi;

const scanHtml = (
  html: string
): { scripts: ExtractedScript[]; withoutComments: string; markupOnly: string } => {
  const scripts: ExtractedScript[] = [];
  const withoutCommentsParts: string[] = [];
  const markupOnlyParts: string[] = [];
  let cursor = 0;

  for (const match of html.matchAll(SCRIPT_OR_COMMENT_RE)) {
    const index = match.index ?? 0;
    const before = html.slice(cursor, index);
    withoutCommentsParts.push(before);
    markupOnlyParts.push(before);

    if (match[1] !== undefined) {
      scripts.push({ attrs: match[1], code: match[2] ?? '' });
      withoutCommentsParts.push(match[0]);
      markupOnlyParts.push(' ');
    } else {
      withoutCommentsParts.push(' ');
      markupOnlyParts.push(' ');
    }
    cursor = index + match[0].length;
  }

  const tail = html.slice(cursor);
  withoutCommentsParts.push(tail);
  markupOnlyParts.push(tail);

  return {
    scripts,
    withoutComments: withoutCommentsParts.join(''),
    markupOnly: markupOnlyParts.join(''),
  };
};

// Strips JS `//` and `/* */` comments while respecting quoted strings and optionally blanking string interiors.
const stripJsComments = (code: string, blankStrings: boolean): string => {
  let out = '';
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < code.length && code[i] !== '\n') {
        i += 1;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < code.length && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n') {
          out += '\n';
        }
        i += 1;
      }
      i += 2;
      out += ' ';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += quote;
      i += 1;
      while (i < code.length) {
        const sc = code[i];
        if (sc === '\\') {
          if (!blankStrings) {
            out += sc + (code[i + 1] ?? '');
          }
          i += 2;
          continue;
        }
        if (sc === quote) {
          out += quote;
          i += 1;
          break;
        }
        if (!blankStrings) {
          out += sc;
        } else if (sc === '\n') {
          out += '\n';
        } else {
          out += ' ';
        }
        i += 1;
      }
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
};

const isIdentChar = (ch: string | undefined): boolean =>
  ch !== undefined && /[A-Za-z0-9_$]/.test(ch);

const hasStandaloneRenderFrame = (code: string): boolean =>
  /\bfunction\s+renderFrame\s*\(|\b(?:const|let|var)\s+renderFrame\s*=/.test(code);

// Detects method-shorthand-only `renderFrame(...) {` paired with a bare `renderFrame(...)` call (causes ReferenceError).
const hasMethodShorthandBareCallBug = (rawCode: string): boolean => {
  const code = stripJsComments(rawCode, true);
  if (hasStandaloneRenderFrame(code)) {
    return false;
  }

  let hasMethodShorthand = false;
  let hasBareCall = false;
  const target = 'renderFrame';
  let pos = 0;

  while (pos < code.length) {
    const idx = code.indexOf(target, pos);
    if (idx === -1) {
      break;
    }
    pos = idx + target.length;

    if (isIdentChar(code[idx - 1]) || isIdentChar(code[pos])) {
      continue;
    }

    // Skip property accesses such as `window.__ANIMATION__.renderFrame(` or `this.renderFrame(`.
    let prev = idx - 1;
    while (prev >= 0 && /\s/.test(code[prev])) {
      prev -= 1;
    }
    if (prev >= 0 && code[prev] === '.') {
      continue;
    }

    let openParen = pos;
    while (openParen < code.length && /\s/.test(code[openParen])) {
      openParen += 1;
    }
    if (code[openParen] !== '(') {
      continue;
    }

    let depth = 0;
    let closeParen = -1;
    for (let j = openParen; j < code.length; j += 1) {
      if (code[j] === '(') {
        depth += 1;
      } else if (code[j] === ')') {
        depth -= 1;
        if (depth === 0) {
          closeParen = j;
          break;
        }
      }
    }
    if (closeParen === -1) {
      hasBareCall = true;
      continue;
    }

    let afterParen = closeParen + 1;
    while (afterParen < code.length && /\s/.test(code[afterParen])) {
      afterParen += 1;
    }
    if (code[afterParen] === '{') {
      hasMethodShorthand = true;
    } else {
      hasBareCall = true;
    }
  }

  return hasMethodShorthand && hasBareCall;
};

const FORBIDDEN_UI_TAGS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /<button\b/i, reason: 'forbidden_ui_tag:button' },
  { pattern: /<input\b/i, reason: 'forbidden_ui_tag:input' },
  { pattern: /<select\b/i, reason: 'forbidden_ui_tag:select' },
  { pattern: /<textarea\b/i, reason: 'forbidden_ui_tag:textarea' },
  { pattern: /<audio\b/i, reason: 'forbidden_ui_tag:audio' },
  { pattern: /<video\b/i, reason: 'forbidden_ui_tag:video' },
];

const FORBIDDEN_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /https?:\/\//i, reason: 'external_url' },
  {
    pattern: /\b(?:src|href)\s*=\s*(?:["']\s*\/\/|\/\/)|\burl\s*\(\s*(?:["']\s*\/\/|\/\/)/i,
    reason: 'protocol_relative_url',
  },
  { pattern: /<script\b[^>]*\bsrc\s*=/i, reason: 'external_script_src' },
  { pattern: /<img\b[^>]*\bsrc\s*=/i, reason: 'external_img_src' },
  { pattern: /<link\b[^>]*\bhref\s*=/i, reason: 'external_link_href' },
  { pattern: /<iframe\b/i, reason: 'forbidden_iframe' },
  { pattern: /\bfetch\s*\(/i, reason: 'forbidden_fetch' },
  { pattern: /\bXMLHttpRequest\b/i, reason: 'forbidden_xhr' },
  { pattern: /\bWebSocket\b/i, reason: 'forbidden_websocket' },
  { pattern: /\bEventSource\b/i, reason: 'forbidden_eventsource' },
  { pattern: /\blocalStorage\b/i, reason: 'forbidden_local_storage' },
  { pattern: /\bsessionStorage\b/i, reason: 'forbidden_session_storage' },
  { pattern: /\bdocument\s*\.\s*cookie\b/i, reason: 'forbidden_cookie' },
  { pattern: /\bimport(?:\s+|\s*\()/i, reason: 'forbidden_import' },
  { pattern: /\brequire\s*\(/i, reason: 'forbidden_require' },
  { pattern: /\beval\s*\(/i, reason: 'forbidden_eval' },
  { pattern: /\bnew\s+Function\b/i, reason: 'forbidden_new_function' },
];

const sanitizeSyntaxError = (err: unknown): string => {
  const raw = err instanceof Error ? err.message : 'SyntaxError';
  const firstLine = raw.split(/\r?\n/, 1)[0] ?? 'SyntaxError';
  // Redact quoted identifiers/literals so retry feedback never echoes generated script text.
  return firstLine.replace(/'[^']*'/g, "'<token>'").replace(/"[^"]*"/g, '"<token>"').slice(0, 120);
};

export const validateAnimationHtml = (html: string): HtmlAnimationValidationResult => {
  if (typeof html !== 'string') {
    return { ok: false, reason: 'html_not_string' };
  }
  const trimmed = html.trim();
  if (!trimmed) {
    return { ok: false, reason: 'empty_html' };
  }
  if (Buffer.byteLength(trimmed, 'utf8') > MAX_HTML_BYTES) {
    return { ok: false, reason: `exceeds_max_bytes:${MAX_HTML_BYTES}` };
  }
  if (!/^<!doctype\s+html\s*>/i.test(trimmed)) {
    return { ok: false, reason: 'missing_doctype' };
  }
  if (!/<\/html>$/i.test(trimmed)) {
    return { ok: false, reason: 'missing_closing_html' };
  }

  const { scripts, withoutComments, markupOnly } = scanHtml(trimmed);

  if (scripts.some((script) => /\bsrc\s*=/i.test(script.attrs))) {
    return { ok: false, reason: 'external_script_src' };
  }
  if (/<script\b/i.test(markupOnly)) {
    return { ok: false, reason: 'unclosed_script_tag' };
  }

  const canvasTags = markupOnly.match(/<canvas\b/gi) ?? [];
  if (canvasTags.length === 0) {
    return { ok: false, reason: 'missing_canvas' };
  }
  if (canvasTags.length > 1) {
    return { ok: false, reason: 'multiple_canvas_elements' };
  }

  for (const rule of FORBIDDEN_UI_TAGS) {
    if (rule.pattern.test(withoutComments)) {
      return { ok: false, reason: rule.reason };
    }
  }
  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.pattern.test(withoutComments)) {
      return { ok: false, reason: rule.reason };
    }
  }

  if (scripts.length === 0) {
    return { ok: false, reason: 'missing_inline_script' };
  }

  for (const script of scripts) {
    if (!script.code.trim()) {
      return { ok: false, reason: 'empty_inline_script' };
    }
    try {
      // Syntax parse ONLY — never call runInThisContext / runInNewContext / runInContext.
      new vm.Script(script.code, { filename: 'html-animation.js' });
    } catch (err) {
      return { ok: false, reason: `script_syntax_error:${sanitizeSyntaxError(err)}` };
    }
  }

  const combinedScripts = scripts.map((script) => script.code).join('\n');
  const scriptCode = stripJsComments(combinedScripts, false);

  if (!/\bwindow\s*\.\s*__ANIMATION__\b/.test(scriptCode)) {
    return { ok: false, reason: 'missing_animation_global' };
  }
  if (!/\brenderFrame\b/.test(scriptCode)) {
    return { ok: false, reason: 'missing_render_frame' };
  }
  if (!/\b__MANUAL_RENDER__\b/.test(scriptCode)) {
    return { ok: false, reason: 'missing_manual_render_guard' };
  }
  if (hasMethodShorthandBareCallBug(combinedScripts)) {
    return { ok: false, reason: 'bare_render_frame_without_declaration' };
  }

  return { ok: true };
};

export const hashHtml = (html: string): string =>
  createHash('sha256').update(html, 'utf8').digest('hex').slice(0, 32);

export const htmlAnimAssetId = (hash32: string): string => `ha_${hash32}`;

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const optionalTrimmedString = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined;

export const htmlAnimationJobs = (
  effects: readonly EffectItem[] | null | undefined,
  durationS: number
): HtmlAnimationJob[] => {
  if (!Array.isArray(effects) || !isFiniteNumber(durationS) || durationS < HTML_ANIM_MIN_DURATION_S) {
    return [];
  }

  const candidates: HtmlAnimationJob[] = [];
  for (let index = 0; index < effects.length; index += 1) {
    const effect = effects[index];
    if (!effect || effect.effect_id !== 'html_animation') {
      continue;
    }
    if (!isFiniteNumber(effect.start) || effect.start < 0 || effect.start >= durationS) {
      continue;
    }
    if (!isFiniteNumber(effect.duration_s) || effect.duration_s <= 0) {
      continue;
    }
    const creativeDirection = optionalTrimmedString(effect.creative_direction);
    if (!creativeDirection) {
      continue;
    }

    const remaining = durationS - effect.start;
    if (remaining < HTML_ANIM_MIN_DURATION_S) {
      continue;
    }
    const clampedDuration = Math.min(
      HTML_ANIM_MAX_DURATION_S,
      Math.max(HTML_ANIM_MIN_DURATION_S, effect.duration_s)
    );
    const effectiveDuration = Math.min(clampedDuration, remaining);
    const reason = optionalTrimmedString(effect.reason);
    const anchor = optionalTrimmedString(effect.anchor);
    const scriptReference = optionalTrimmedString(effect.script_reference);

    candidates.push({
      index,
      start: effect.start,
      end: effect.start + effectiveDuration,
      duration_s: effectiveDuration,
      creative_direction: creativeDirection,
      ...(reason !== undefined ? { reason } : {}),
      ...(anchor !== undefined ? { anchor } : {}),
      ...(scriptReference !== undefined ? { script_reference: scriptReference } : {}),
    });
  }

  candidates.sort((a, b) => a.start - b.start || a.index - b.index);

  const kept: HtmlAnimationJob[] = [];
  for (const job of candidates) {
    if (kept.length >= HTML_ANIM_MAX_PER_VIDEO) {
      break;
    }
    const prev = kept[kept.length - 1];
    if (prev && job.start < prev.end) {
      continue;
    }
    kept.push(job);
  }
  return kept;
};

export interface HtmlAnimationDecisionInput {
  words: SubtitleWord[];
  activity: readonly ActivityRow[];
  durationS: number;
}

export interface HtmlAnimationDecisionSlot {
  time_range: string;
  animation: string;
  start: number;
  end: number;
  duration_s: number;
  status: 'kept' | 'dropped';
  reason_code: string | null;
}

export interface HtmlAnimationDecisionResult {
  jobs: HtmlAnimationJob[];
  slots: HtmlAnimationDecisionSlot[];
  rawCount: number;
}

/** Builds the dedicated clarity-first prompt that chooses HTML animation moments from word timestamps. */
export const buildHtmlAnimationDecisionPrompt = (
  input: HtmlAnimationDecisionInput
): string => {
  const safeDuration = isFiniteNumber(input.durationS) && input.durationS > 0 ? input.durationS : 0;
  const words = spokenWords(Array.isArray(input.words) ? input.words : []);
  const wordLines = words.map(
    (w) => `[${(w.startMs / 1000).toFixed(2)}-${(w.endMs / 1000).toFixed(2)}s] ${w.text}`
  );
  const wordsBlock = wordLines.length > 0 ? wordLines.join('\n') : '- none';
  const activityBlock =
    Array.isArray(input.activity) && input.activity.length > 0
      ? activityText([...input.activity])
      : '- none';

  return `I will provide you with a short video script with word-level timestamps. Identify only the specific moments during the video when an animation would help the audience understand the key points more effectively, whether they relate to the problem, its cause, or the solution.

Requirements:
- Each animation should ideally last 2-6 seconds.
- Suggest 1-3 animations for every 60 seconds of video.
- Focus on making the intended message immediately clear.
- Never start an animation before 1.0 s, and avoid overlapping the busy ACTIVITY times below (slide changes, drawings, or board).

Note: Do not aim to fill this quota. Choose the minimum number of animations necessary to communicate the key points more clearly. It is perfectly acceptable to suggest only one animation, or none at all.
Clarity is the primary focus. Suggest animations only when they make the message easier to understand. Avoid decorative or unnecessary animations.

Output format: JSON only (an array of objects; return [] if none):
[
  {
    "time_range": "11.48-15.32s",
    "animation": "A short, plain-English description of what animation should be shown."
  }
]

WORD TIMESTAMPS (seconds, video duration ${safeDuration.toFixed(2)} s):
${wordsBlock}

ACTIVITY (busy times on screen - avoid overlapping these):
${activityBlock}`;
};

const JSON_FENCE_RE = /```(?:json)?\s*([\s\S]*?)```/gi;
const TIME_RANGE_RE = /^\s*(-?\d+(?:\.\d+)?)\s*s?\s*[-–—]\s*(-?\d+(?:\.\d+)?)\s*s?\s*$/i;

const tryParseJsonFromText = (text: string): { ok: true; value: unknown } | { ok: false } => {
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false };
  }
  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch {
    const startIdx = text.indexOf('[');
    const endIdx = text.lastIndexOf(']');
    if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
      return { ok: false };
    }
    try {
      return { ok: true, value: JSON.parse(text.slice(startIdx, endIdx + 1)) };
    } catch {
      return { ok: false };
    }
  }
};

const parseJsonObjectArray = (answer: string): Record<string, unknown>[] => {
  if (typeof answer !== 'string') {
    throw new AnswerError('ValueError');
  }

  let parsed: unknown;
  let found = false;

  const trimmed = answer.trim();
  if (trimmed) {
    try {
      parsed = JSON.parse(trimmed);
      found = true;
    } catch {
      // Fall through to markdown fence / bracket extraction.
    }
  }

  if (!found) {
    for (const match of answer.matchAll(JSON_FENCE_RE)) {
      const attempt = tryParseJsonFromText(match[1]);
      if (attempt.ok) {
        parsed = attempt.value;
        found = true;
        break;
      }
    }
  }

  if (!found) {
    const attempt = tryParseJsonFromText(answer);
    if (attempt.ok) {
      parsed = attempt.value;
      found = true;
    }
  }

  if (!found) {
    throw new AnswerError('ValueError');
  }
  if (!Array.isArray(parsed)) {
    throw new AnswerError('TypeError');
  }
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new AnswerError('TypeError');
    }
  }
  return parsed as Record<string, unknown>[];
};

const parseTimeRange = (raw: string): { start: number; end: number } | null => {
  const match = TIME_RANGE_RE.exec(raw);
  if (!match) {
    return null;
  }
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return null;
  }
  return { start, end };
};

interface DecisionCandidate {
  index: number;
  start: number;
  end: number;
  startMs: number;
  endMs: number;
  duration_s: number;
  animation: string;
}

/** Parses and validates model HTML animation decisions into kept jobs and full trace slots. */
export const parseHtmlAnimationDecisions = (
  answer: string,
  ctx: { durationS: number; activity: readonly ActivityRow[] }
): HtmlAnimationDecisionResult => {
  const entries = parseJsonObjectArray(answer);
  if (entries.length === 0) {
    return { jobs: [], slots: [], rawCount: 0 };
  }

  const durationValid = isFiniteNumber(ctx.durationS) && ctx.durationS > 0;
  const outputMs = durationValid ? pyRound(ctx.durationS * 1000) : 0;
  const minDurationMs = HTML_ANIM_MIN_DURATION_S * 1000;
  const maxDurationMs = HTML_ANIM_MAX_DURATION_S * 1000;
  const firstFreeMs = HTML_ANIM_FIRST_FREE_S * 1000;
  const activity = Array.isArray(ctx.activity) ? ctx.activity : [];
  const slots: HtmlAnimationDecisionSlot[] = [];
  const candidates: DecisionCandidate[] = [];

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const timeRange = typeof entry.time_range === 'string' ? entry.time_range.trim() : '';
    const animation = typeof entry.animation === 'string' ? entry.animation.trim() : '';
    const range = timeRange ? parseTimeRange(timeRange) : null;

    const drop = (
      reasonCode: string,
      start = 0,
      end = 0,
      durationS = 0
    ): void => {
      slots.push({
        time_range: timeRange,
        animation,
        start,
        end,
        duration_s: durationS,
        status: 'dropped',
        reason_code: reasonCode,
      });
    };

    if (!animation) {
      const s = range?.start ?? 0;
      const e = range?.end ?? 0;
      const d = range && e > s ? pyRound(e - s, 2) : 0;
      drop('empty_animation', s, e, d);
      continue;
    }

    if (!range || range.end <= range.start) {
      drop('invalid_time_range', range?.start ?? 0, range?.end ?? 0, 0);
      continue;
    }

    const { start, end: rawEnd } = range;
    if (!durationValid || start < 0 || rawEnd <= 0 || start >= ctx.durationS) {
      drop('out_of_bounds', start, rawEnd, pyRound(rawEnd - start, 2));
      continue;
    }

    const roundedStart = pyRound(start, 2);
    const startMs = pyRound(roundedStart * 1000);

    if (startMs < firstFreeMs) {
      drop('first_second_guard', start, rawEnd, pyRound(rawEnd - start, 2));
      continue;
    }

    const roundedMaxEnd = pyRound(roundedStart + HTML_ANIM_MAX_DURATION_S, 2);
    let roundedEnd = pyRound(Math.min(rawEnd, ctx.durationS, roundedMaxEnd), 2);
    let endMs = pyRound(roundedEnd * 1000);

    if (endMs > outputMs) {
      endMs = outputMs;
      roundedEnd = endMs / 1000;
    }

    if (endMs - startMs > maxDurationMs) {
      endMs = startMs + maxDurationMs;
      roundedEnd = endMs / 1000;
    }

    const windowMs = endMs - startMs;
    const durationS = pyRound(windowMs / 1000, 2);

    if (windowMs < minDurationMs) {
      drop('too_short', roundedStart, roundedEnd, durationS);
      continue;
    }

    const onActivity = activity.some(
      ([x, y]) => roundedStart < y + 0.01 && x - 0.01 < roundedEnd
    );
    if (onActivity) {
      drop('on_activity', roundedStart, roundedEnd, durationS);
      continue;
    }

    slots.push({
      time_range: timeRange,
      animation,
      start: roundedStart,
      end: roundedEnd,
      duration_s: durationS,
      status: 'kept',
      reason_code: null,
    });
    candidates.push({
      index,
      start: roundedStart,
      end: roundedEnd,
      startMs,
      endMs,
      duration_s: durationS,
      animation,
    });
  }

  candidates.sort((a, b) => a.startMs - b.startMs || a.index - b.index);

  const jobs: HtmlAnimationJob[] = [];
  let prevEndMs = -Infinity;
  for (const candidate of candidates) {
    if (candidate.startMs < prevEndMs) {
      slots[candidate.index].status = 'dropped';
      slots[candidate.index].reason_code = 'overlap';
      continue;
    }
    if (jobs.length >= HTML_ANIM_MAX_PER_VIDEO) {
      slots[candidate.index].status = 'dropped';
      slots[candidate.index].reason_code = 'over_cap';
      continue;
    }
    prevEndMs = candidate.endMs;
    jobs.push({
      index: candidate.index,
      start: candidate.start,
      end: candidate.end,
      duration_s: candidate.duration_s,
      creative_direction: candidate.animation,
      reason: 'html_animation',
    });
  }

  return {
    jobs,
    slots,
    rawCount: entries.length,
  };
};
