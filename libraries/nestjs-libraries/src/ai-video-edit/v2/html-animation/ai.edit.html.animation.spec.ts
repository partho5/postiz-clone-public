import { MAX_HTML_BYTES } from '../../assets/edit.asset.files';
import { EffectItem } from '../effects/ai.edit.effects';
import { ActivityRow } from '../plan/ai.edit.abridge';
import { SubtitleWord } from '../plan/ai.edit.transcript';
import { AnswerError } from '../py/answer';
import { pyRound } from '../py/format';
import {
  HTML_ANIM_DEFAULT_FADE_MS,
  HTML_ANIM_FIRST_FREE_S,
  HTML_ANIM_FPS,
  HTML_ANIM_HEIGHT,
  HTML_ANIM_MAX_DURATION_S,
  HTML_ANIM_MAX_PER_VIDEO,
  HTML_ANIM_MIN_DURATION_S,
  HTML_ANIM_WIDTH,
  buildHtmlAnimationDecisionPrompt,
  buildHtmlAnimationPrompt,
  extractHtml,
  hashHtml,
  htmlAnimAssetId,
  htmlAnimationJobs,
  parseHtmlAnimationDecisions,
  validateAnimationHtml,
} from './ai.edit.html.animation';

const validHtml = (overrides: { script?: string; body?: string; head?: string } = {}): string => {
  const head = overrides.head ?? '<style>body{margin:0;overflow:hidden;background:#0f172a;}canvas{display:block;max-width:100vw;max-height:100vh;width:auto;height:auto;object-fit:contain;}</style>';
  const body = overrides.body ?? '<canvas id="stage" width="1280" height="720"></canvas>';
  const script =
    overrides.script ??
    `// pure synchronous renderer for timestamp t
const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');
function renderFrame(t) {
  // Clamp t to [0, 3]
  const s = Math.max(0, Math.min(3, t));
  ctx.setTransform(1,0,0,1,0,0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 1280, 720);
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(100 + s * 200, 180, 120, 120);
}
window.__ANIMATION__ = {
  canvas,
  width: 1280,
  height: 720,
  durationSec: 3,
  fps: 30,
  renderFrame
};
window.__ANIMATION__.renderFrame(0);
if (!window.__MANUAL_RENDER__) {
  const startMs = performance.now();
  const tick = (now) => {
    window.__ANIMATION__.renderFrame(((now - startMs) / 1000) % 3);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}`;
  return `<!doctype html>
<html>
<head><meta charset="utf-8">${head}</head>
<body>
${body}
<script>
${script}
</script>
</body>
</html>`;
};

describe('ai.edit.html.animation (Phase 3.1)', () => {
  it('exports the locked default constants', () => {
    expect(HTML_ANIM_WIDTH).toBe(1280);
    expect(HTML_ANIM_HEIGHT).toBe(720);
    expect(HTML_ANIM_FPS).toBe(30);
    expect(HTML_ANIM_MIN_DURATION_S).toBe(2.0);
    expect(HTML_ANIM_MAX_DURATION_S).toBe(6.0);
    expect(HTML_ANIM_DEFAULT_FADE_MS).toBe(150);
    expect(HTML_ANIM_FIRST_FREE_S).toBe(1.0);
    expect(HTML_ANIM_MAX_PER_VIDEO).toBe(18);
  });

  describe('buildHtmlAnimationPrompt', () => {
    it('interpolates duration, default dimensions, fps, and creative direction', () => {
      const prompt = buildHtmlAnimationPrompt({
        creativeDirection: 'Bar chart rises smoothly on navy background.',
        durationSec: 3.5,
      });

      expect(prompt.system).toContain('Total timeline duration MUST equal 3.5 seconds.');
      expect(prompt.system).toContain('width = 1280, height = 720 (16:9)');
      expect(prompt.system).toContain('width: 1280,     // even integer matching canvas.width');
      expect(prompt.system).toContain('height: 720,   // even integer matching canvas.height');
      expect(prompt.system).toContain('durationSec: 3.5,');
      expect(prompt.system).toContain('fps: 30,         // 30 (matches video output fps)');
      expect(prompt.system).toContain('if (!window.__MANUAL_RENDER__)');
      expect(prompt.system).toContain('never overlap each other, chart axes, or key subjects');
      expect(prompt.user).toBe(
        `Duration: 3.5 seconds\nCanvas size: 1280x720 (30 fps)\n\nVisual direction:\nBar chart rises smoothly on navy background.`
      );
    });

    it('supports overriding width, height, and fps', () => {
      const prompt = buildHtmlAnimationPrompt({
        creativeDirection: 'Pulse ring',
        durationSec: 4,
        width: 1920,
        height: 1080,
        fps: 60,
      });

      expect(prompt.system).toContain('width = 1920, height = 1080 (16:9)');
      expect(prompt.system).toContain('fps: 60,');
      expect(prompt.user).toContain('Canvas size: 1920x1080 (60 fps)');
    });
  });

  describe('extractHtml', () => {
    it('strips markdown ```html fences and surrounding prose', () => {
      const doc = validHtml();
      const raw = `Here is the animation:\n\n\`\`\`html\n${doc}\n\`\`\`\n\nHope it helps!`;
      expect(extractHtml(raw)).toBe(doc);
    });

    it('strips plain ``` fences and case-insensitive doctype', () => {
      const doc = '<!DOCTYPE HTML><html><body><canvas></canvas></body></HTML>';
      const raw = `Intro\n\`\`\`\n  ${doc}  \n\`\`\`\nOutro`;
      expect(extractHtml(raw)).toBe(doc);
    });

    it('extracts a document without markdown fences', () => {
      const doc = validHtml();
      expect(extractHtml(`Preamble\n${doc}\nTrailing notes`)).toBe(doc);
    });

    it('returns empty string when no complete html document is present', () => {
      expect(extractHtml('')).toBe('');
      expect(extractHtml('<html><body>no doctype</body></html>')).toBe('');
      expect(extractHtml('<!doctype html><html><body>truncated')).toBe('');
    });
  });

  describe('validateAnimationHtml', () => {
    it('accepts valid HTML with normal JS // comments', () => {
      expect(validateAnimationHtml(validHtml())).toEqual({ ok: true });
    });

    it('accepts valid HTML with arrow-assigned renderFrame', () => {
      const html = validHtml({
        script: `const canvas = document.getElementById('stage');
const renderFrame = (t) => { /* frame */ };
window.__ANIMATION__ = { canvas, width: 1280, height: 720, durationSec: 3, fps: 30, renderFrame };
renderFrame(0);
if (!window.__MANUAL_RENDER__) { requestAnimationFrame(() => window.__ANIMATION__.renderFrame(0)); }`,
      });
      expect(validateAnimationHtml(html)).toEqual({ ok: true });
    });

    it('accepts method shorthand when called via window.__ANIMATION__.renderFrame', () => {
      const html = validHtml({
        script: `const canvas = document.getElementById('stage');
window.__ANIMATION__ = {
  canvas,
  width: 1280,
  height: 720,
  durationSec: 3,
  fps: 30,
  renderFrame(t) { /* pure */ }
};
window.__ANIMATION__.renderFrame(0);
if (!window.__MANUAL_RENDER__) { requestAnimationFrame(() => window.__ANIMATION__.renderFrame(0)); }`,
      });
      expect(validateAnimationHtml(html)).toEqual({ ok: true });
    });

    it('catches method-shorthand-only renderFrame paired with bare renderFrame(0) call', () => {
      const html = validHtml({
        script: `const canvas = document.getElementById('stage');
window.__ANIMATION__ = {
  canvas,
  width: 1280,
  height: 720,
  durationSec: 3,
  fps: 30,
  renderFrame(t = Math.max(0, 0)) {
    // draws frame
  }
};
renderFrame(0);
if (!window.__MANUAL_RENDER__) {
  requestAnimationFrame(() => renderFrame(1));
}`,
      });
      expect(validateAnimationHtml(html)).toEqual({
        ok: false,
        reason: 'bare_render_frame_without_declaration',
      });
    });

    it('catches syntax errors via vm.Script without echoing script contents', () => {
      const html = validHtml({
        script: `const secret = "DO_NOT_ECHO_ME";
function renderFrame(t) { const x = ; }
window.__ANIMATION__ = { renderFrame };
if (!window.__MANUAL_RENDER__) { window.__ANIMATION__.renderFrame(0); }`,
      });
      const res = validateAnimationHtml(html);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.reason).toContain('script_syntax_error:');
        expect(res.reason).not.toContain('DO_NOT_ECHO_ME');
      }
    });

    it('catches oversized HTML beyond MAX_HTML_BYTES', () => {
      const pad = 'a'.repeat(MAX_HTML_BYTES + 1);
      const html = validHtml({ body: `<canvas id="stage"></canvas><!-- ${pad} -->` });
      expect(validateAnimationHtml(html)).toEqual({
        ok: false,
        reason: `exceeds_max_bytes:${MAX_HTML_BYTES}`,
      });
    });

    it('rejects missing doctype, closing html, inline script, or empty script', () => {
      expect(validateAnimationHtml('<html><body><canvas></canvas></body></html>')).toEqual({
        ok: false,
        reason: 'missing_doctype',
      });
      expect(validateAnimationHtml('<!doctype html><html><body><canvas></canvas></body>')).toEqual({
        ok: false,
        reason: 'missing_closing_html',
      });
      expect(
        validateAnimationHtml('<!doctype html><html><body><canvas></canvas></body></html>')
      ).toEqual({
        ok: false,
        reason: 'missing_inline_script',
      });
      expect(validateAnimationHtml(validHtml({ script: '   ' }))).toEqual({
        ok: false,
        reason: 'empty_inline_script',
      });
    });

    it('rejects missing or duplicate <canvas> elements', () => {
      expect(validateAnimationHtml(validHtml({ body: '<div></div>' }))).toEqual({
        ok: false,
        reason: 'missing_canvas',
      });
      expect(
        validateAnimationHtml(validHtml({ body: '<canvas id="a"></canvas><canvas id="b"></canvas>' }))
      ).toEqual({
        ok: false,
        reason: 'multiple_canvas_elements',
      });
    });

    it('rejects missing window.__ANIMATION__, renderFrame, or __MANUAL_RENDER__', () => {
      expect(
        validateAnimationHtml(
          validHtml({ script: 'function renderFrame(t){} const x = window.__MANUAL_RENDER__;' })
        )
      ).toEqual({ ok: false, reason: 'missing_animation_global' });

      expect(
        validateAnimationHtml(
          validHtml({ script: 'window.__ANIMATION__ = {}; if (!window.__MANUAL_RENDER__) {}' })
        )
      ).toEqual({ ok: false, reason: 'missing_render_frame' });

      expect(
        validateAnimationHtml(
          validHtml({
            script:
              'function renderFrame(t){} window.__ANIMATION__ = { renderFrame }; window.__ANIMATION__.renderFrame(0);',
          })
        )
      ).toEqual({ ok: false, reason: 'missing_manual_render_guard' });
    });

    it('ignores required markers that only appear inside JS comments', () => {
      const html = validHtml({
        script: `// window.__ANIMATION__ renderFrame __MANUAL_RENDER__
const x = 1;`,
      });
      expect(validateAnimationHtml(html)).toEqual({
        ok: false,
        reason: 'missing_animation_global',
      });
    });

    it.each([
      ['https:// URL', { script: 'const u = "https://cdn.example.com/lib.js";' }, 'external_url'],
      ['http:// URL', { script: 'const u = "http://example.com";' }, 'external_url'],
      ['protocol-relative src', { body: '<canvas></canvas><img src="//cdn.example.com/a.png">' }, 'protocol_relative_url'],
      ['protocol-relative url()', { head: '<style>body{background:url(//cdn.example.com/bg.png)}</style>' }, 'protocol_relative_url'],
      ['fetch(', { script: 'fetch("/api");' }, 'forbidden_fetch'],
      ['XMLHttpRequest', { script: 'new XMLHttpRequest();' }, 'forbidden_xhr'],
      ['WebSocket', { script: 'new WebSocket("ws://localhost");' }, 'forbidden_websocket'],
      ['EventSource', { script: 'new EventSource("/events");' }, 'forbidden_eventsource'],
      ['localStorage', { script: 'localStorage.getItem("k");' }, 'forbidden_local_storage'],
      ['sessionStorage', { script: 'sessionStorage.setItem("k", "v");' }, 'forbidden_session_storage'],
      ['document.cookie', { script: 'const c = document.cookie;' }, 'forbidden_cookie'],
      ['<script src=', { body: '<canvas></canvas><script src="app.js"></script>' }, 'external_script_src'],
      ['<img src=', { body: '<canvas></canvas><img src="a.png">' }, 'external_img_src'],
      ['<link href=', { head: '<link rel="stylesheet" href="style.css">' }, 'external_link_href'],
      ['<iframe', { body: '<canvas></canvas><iframe></iframe>' }, 'forbidden_iframe'],
      ['import ', { script: 'import foo from "./foo.js";' }, 'forbidden_import'],
      ['require(', { script: 'const fs = require("fs");' }, 'forbidden_require'],
      ['eval(', { script: 'eval("1+1");' }, 'forbidden_eval'],
      ['new Function', { script: 'new Function("return 1");' }, 'forbidden_new_function'],
    ])('rejects %s', (_label, overrides, expectedReason) => {
      const html = validHtml(overrides);
      expect(validateAnimationHtml(html)).toEqual({
        ok: false,
        reason: expectedReason,
      });
    });

    it.each([
      ['<button', '<canvas></canvas><button>Play</button>', 'forbidden_ui_tag:button'],
      ['<input', '<canvas></canvas><input type="range">', 'forbidden_ui_tag:input'],
      ['<select', '<canvas></canvas><select></select>', 'forbidden_ui_tag:select'],
      ['<textarea', '<canvas></canvas><textarea></textarea>', 'forbidden_ui_tag:textarea'],
      ['<audio', '<canvas></canvas><audio></audio>', 'forbidden_ui_tag:audio'],
      ['<video', '<canvas></canvas><video></video>', 'forbidden_ui_tag:video'],
    ])('rejects forbidden UI tag %s', (_label, body, expectedReason) => {
      expect(validateAnimationHtml(validHtml({ body }))).toEqual({
        ok: false,
        reason: expectedReason,
      });
    });
  });

  describe('hashHtml and htmlAnimAssetId', () => {
    it('produces a 32-char lowercase hex sha256 prefix and ha_ asset id', () => {
      const hash = hashHtml('<!doctype html><html></html>');
      expect(hash).toMatch(/^[0-9a-f]{32}$/);
      expect(hash).toBe(hashHtml('<!doctype html><html></html>'));
      expect(htmlAnimAssetId(hash)).toBe(`ha_${hash}`);
    });
  });

  describe('htmlAnimationJobs', () => {
    it('filters, clamps to [2.0, 6.0], bounds to [0, durationS], sorts, and drops overlaps', () => {
      const effects: EffectItem[] = [
        { effect_id: 'icon', start: 1, duration_s: 2, creative_direction: 'not an html anim' },
        {
          effect_id: 'html_animation',
          start: 10,
          duration_s: 8,
          creative_direction: '  Too long gets clamped to 6  ',
          reason: ' Explain growth ',
          anchor: 'revenue doubled',
          script_reference: 's4 [10.0-14.0]: our revenue doubled',
        },
        {
          effect_id: 'html_animation',
          start: 2,
          duration_s: 1.0,
          creative_direction: 'Too short gets clamped to 2',
        },
        {
          effect_id: 'html_animation',
          start: 3.5,
          duration_s: 3.0,
          creative_direction: 'Overlaps [2, 4] and must be dropped',
        },
        {
          effect_id: 'html_animation',
          start: 4,
          duration_s: 2.5,
          creative_direction: 'Starts right at prev.end (no overlap)',
        },
        { effect_id: 'html_animation', start: 18, duration_s: 0, creative_direction: 'Zero dur' },
        { effect_id: 'html_animation', start: 18, duration_s: -2, creative_direction: 'Neg dur' },
        { effect_id: 'html_animation', start: 18, duration_s: NaN, creative_direction: 'NaN dur' },
        { effect_id: 'html_animation', start: 18, duration_s: '3', creative_direction: 'Str dur' },
        { effect_id: 'html_animation', start: 18, creative_direction: 'Missing dur' },
        { effect_id: 'html_animation', start: 19, duration_s: 3, creative_direction: '   ' },
        { effect_id: 'html_animation', start: -1, duration_s: 3, creative_direction: 'Neg start' },
        { effect_id: 'html_animation', start: 30, duration_s: 3, creative_direction: 'At end' },
        { effect_id: 'html_animation', start: 28.5, duration_s: 3, creative_direction: 'Too close to end' },
        { effect_id: 'html_animation', start: 27, duration_s: 5, creative_direction: 'Bounded to end' },
      ];

      expect(htmlAnimationJobs(effects, 30)).toEqual([
        {
          index: 2,
          start: 2,
          end: 4,
          duration_s: 2,
          creative_direction: 'Too short gets clamped to 2',
        },
        {
          index: 4,
          start: 4,
          end: 6.5,
          duration_s: 2.5,
          creative_direction: 'Starts right at prev.end (no overlap)',
        },
        {
          index: 1,
          start: 10,
          end: 16,
          duration_s: 6,
          creative_direction: 'Too long gets clamped to 6',
          reason: 'Explain growth',
          anchor: 'revenue doubled',
          script_reference: 's4 [10.0-14.0]: our revenue doubled',
        },
        {
          index: 14,
          start: 27,
          end: 30,
          duration_s: 3,
          creative_direction: 'Bounded to end',
        },
      ]);
    });

    it('caps kept jobs at HTML_ANIM_MAX_PER_VIDEO', () => {
      const effects: EffectItem[] = Array.from({ length: 25 }, (_, i) => ({
        effect_id: 'html_animation',
        start: i * 3,
        duration_s: 2,
        creative_direction: `Scene ${i}`,
      }));

      const jobs = htmlAnimationJobs(effects, 120);
      expect(jobs).toHaveLength(HTML_ANIM_MAX_PER_VIDEO);
      expect(jobs[0].start).toBe(0);
      expect(jobs[jobs.length - 1].start).toBe((HTML_ANIM_MAX_PER_VIDEO - 1) * 3);
    });
  });

  describe('buildHtmlAnimationDecisionPrompt', () => {
    it('formats clarity-first instructions, spoken word timestamps, duration, and activity', () => {
      const words: SubtitleWord[] = [
        { text: 'What', startMs: 1380, endMs: 1500, type: 'word' },
        { text: ' ', startMs: 1500, endMs: 1800, type: 'spacing' },
        { text: 'causes', startMs: 1800, endMs: 2240 },
        { text: '[pause]', startMs: 2240, endMs: 2900, type: 'audio_event' },
        { text: 'bottlenecks?', startMs: 2900, endMs: 3600, type: 'word' },
      ];
      const activity: ActivityRow[] = [
        [9.79, 9.79, 'slide change'],
        [3.1, 5.2, 'drawing'],
      ];

      const prompt = buildHtmlAnimationDecisionPrompt({
        words,
        activity,
        durationS: 42.5,
      });

      expect(prompt).toContain('Each animation should ideally last 2-6 seconds.');
      expect(prompt).toContain('Suggest 1-3 animations for every 60 seconds of video.');
      expect(prompt).toContain(
        'Never start an animation before 1.0 s, and avoid overlapping the busy ACTIVITY times below (slide changes, drawings, or board).'
      );
      expect(prompt).toContain('Output format: JSON only (an array of objects; return [] if none):');
      expect(prompt).toContain('WORD TIMESTAMPS (seconds, video duration 42.50 s):');
      expect(prompt).toContain('[1.38-1.50s] What');
      expect(prompt).toContain('[1.80-2.24s] causes');
      expect(prompt).toContain('[2.90-3.60s] bottlenecks?');
      expect(prompt).not.toContain('[pause]');
      expect(prompt).not.toContain('[1.50-1.80s]');
      expect(prompt).toContain('ACTIVITY (busy times on screen - avoid overlapping these):');
      expect(prompt).toContain('- 9.79 s: slide change');
      expect(prompt).toContain('- 3.1-5.2 s: drawing');
    });

    it('renders "- none" when activity and spoken words are empty', () => {
      const prompt = buildHtmlAnimationDecisionPrompt({
        words: [{ text: '...', startMs: 0, endMs: 500, type: 'spacing' }],
        activity: [],
        durationS: 15,
      });

      expect(prompt).toContain('WORD TIMESTAMPS (seconds, video duration 15.00 s):\n- none');
      expect(prompt).toContain(
        'ACTIVITY (busy times on screen - avoid overlapping these):\n- none'
      );
    });
  });

  describe('parseHtmlAnimationDecisions', () => {
    it('parses valid JSON array, markdown fences, surrounding prose, and empty []', () => {
      const direct = parseHtmlAnimationDecisions(
        JSON.stringify([
          {
            time_range: '11.48-15.32s',
            animation: 'Pipeline diagram showing queue buildup.',
          },
        ]),
        { durationS: 30, activity: [] }
      );
      expect(direct.rawCount).toBe(1);
      expect(direct.jobs).toEqual([
        {
          index: 0,
          start: 11.48,
          end: 15.32,
          duration_s: 3.84,
          creative_direction: 'Pipeline diagram showing queue buildup.',
          reason: 'html_animation',
        },
      ]);
      expect(direct.slots).toEqual([
        {
          time_range: '11.48-15.32s',
          animation: 'Pipeline diagram showing queue buildup.',
          start: 11.48,
          end: 15.32,
          duration_s: 3.84,
          status: 'kept',
          reason_code: null,
        },
      ]);

      const fenced = parseHtmlAnimationDecisions(
        'Here are the animations:\n```json\n[{"time_range": "2.0-4.5s", "animation": "Bar chart rises"}]\n```\nDone.',
        { durationS: 20, activity: [] }
      );
      expect(fenced.jobs).toHaveLength(1);
      expect(fenced.jobs[0].start).toBe(2);
      expect(fenced.jobs[0].end).toBe(4.5);

      const proseWrapped = parseHtmlAnimationDecisions(
        'Selected moments:\n[{"time_range": "5.0-7.5s", "animation": "Flow arrow"}]\nEnd.',
        { durationS: 20, activity: [] }
      );
      expect(proseWrapped.jobs).toHaveLength(1);
      expect(proseWrapped.jobs[0].creative_direction).toBe('Flow arrow');

      const empty = parseHtmlAnimationDecisions('```json\n[]\n```', {
        durationS: 20,
        activity: [],
      });
      expect(empty).toEqual({ jobs: [], slots: [], rawCount: 0 });
    });

    it.each([
      ['not json', 'ValueError'],
      ['{"items": []}', 'TypeError'],
      ['```json\n{"time_range": "2-4s"}\n```', 'TypeError'],
      ['[123]', 'TypeError'],
      ['[null]', 'TypeError'],
      ['[{"time_range": "2-4s", "animation": "ok"},]', 'ValueError'],
      ['', 'ValueError'],
    ])('throws AnswerError for malformed or non-object-array output: %s', (raw, expectedClass) => {
      try {
        parseHtmlAnimationDecisions(raw, { durationS: 30, activity: [] });
        fail('Expected AnswerError');
      } catch (err) {
        expect(err).toBeInstanceOf(AnswerError);
        expect((err as AnswerError).pyClass).toBe(expectedClass);
      }
    });

    it('supports spaces, en-dash, em-dash, and optional s on either end of time_range', () => {
      const res = parseHtmlAnimationDecisions(
        JSON.stringify([
          { time_range: '2.00 - 4.25 s', animation: 'Spaces and trailing s' },
          { time_range: '5.50–8.00s', animation: 'En-dash' },
          { time_range: '10.0s — 12.5s', animation: 'Em-dash with s on both' },
          { time_range: '14.0-16.5', animation: 'No s suffix' },
        ]),
        { durationS: 30, activity: [] }
      );

      expect(res.jobs.map((j) => [j.start, j.end, j.duration_s])).toEqual([
        [2, 4.25, 2.25],
        [5.5, 8, 2.5],
        [10, 12.5, 2.5],
        [14, 16.5, 2.5],
      ]);
    });

    it('clamps > 6.0s down to 6.0s and clamps at durationS', () => {
      const res = parseHtmlAnimationDecisions(
        JSON.stringify([
          { time_range: '2.0-11.0s', animation: 'Clamped to 6s max' },
          { time_range: '27.0-32.0s', animation: 'Clamped to durationS' },
        ]),
        { durationS: 30, activity: [] }
      );

      expect(res.jobs).toEqual([
        {
          index: 0,
          start: 2,
          end: 8,
          duration_s: 6,
          creative_direction: 'Clamped to 6s max',
          reason: 'html_animation',
        },
        {
          index: 1,
          start: 27,
          end: 30,
          duration_s: 3,
          creative_direction: 'Clamped to durationS',
          reason: 'html_animation',
        },
      ]);
    });

    it('drops invalid, guarded, activity-overlapping, and self-overlapping slots while preserving trace slots', () => {
      const activity: ActivityRow[] = [
        [12.0, 13.5, 'drawing'],
        [20.0, 20.0, 'slide change'],
      ];
      const entries = [
        { time_range: '2.0-4.0s', animation: '   ' },
        { time_range: 'not-a-range', animation: 'Bad time range' },
        { time_range: '5.0-5.0s', animation: 'Zero length range' },
        { time_range: '30.0-33.0s', animation: 'Past duration' },
        { time_range: '-2.0-0.0s', animation: 'Before zero' },
        { time_range: '0.4-3.4s', animation: 'Starts in first second' },
        { time_range: '28.5-31.0s', animation: 'Too short after duration clamp' },
        { time_range: '2.0-3.5s', animation: 'Under 2s minimum' },
        { time_range: '10.0-12.0s', animation: 'Touches drawing within 0.01s tolerance' },
        { time_range: '18.0-22.0s', animation: 'Overlaps slide change' },
        { time_range: '14.0-17.0s', animation: 'Kept later slot' },
        { time_range: '6.0-9.0s', animation: 'Kept earlier slot' },
        { time_range: '7.5-10.0s', animation: 'Overlaps earlier kept slot' },
      ];

      const res = parseHtmlAnimationDecisions(JSON.stringify(entries), {
        durationS: 30,
        activity,
      });

      expect(res.rawCount).toBe(entries.length);
      expect(res.jobs).toEqual([
        {
          index: 11,
          start: 6,
          end: 9,
          duration_s: 3,
          creative_direction: 'Kept earlier slot',
          reason: 'html_animation',
        },
        {
          index: 10,
          start: 14,
          end: 17,
          duration_s: 3,
          creative_direction: 'Kept later slot',
          reason: 'html_animation',
        },
      ]);

      expect(res.slots).toHaveLength(entries.length);
      expect(res.slots.map((s) => [s.status, s.reason_code])).toEqual([
        ['dropped', 'empty_animation'],
        ['dropped', 'invalid_time_range'],
        ['dropped', 'invalid_time_range'],
        ['dropped', 'out_of_bounds'],
        ['dropped', 'out_of_bounds'],
        ['dropped', 'first_second_guard'],
        ['dropped', 'too_short'],
        ['dropped', 'too_short'],
        ['dropped', 'on_activity'],
        ['dropped', 'on_activity'],
        ['kept', null],
        ['kept', null],
        ['dropped', 'overlap'],
      ]);
      expect(res.slots[5].animation).toBe('Starts in first second');
      expect(res.slots[8].animation).toBe('Touches drawing within 0.01s tolerance');
      expect(res.slots[12].animation).toBe('Overlaps earlier kept slot');
    });

    it('caps kept jobs at HTML_ANIM_MAX_PER_VIDEO and marks extras as over_cap', () => {
      const entries = Array.from({ length: 20 }, (_, i) => {
        const start = 1.0 + i * 3.0;
        const end = start + 2.0;
        return {
          time_range: `${start.toFixed(2)}-${end.toFixed(2)}s`,
          animation: `Animation ${i}`,
        };
      });

      const res = parseHtmlAnimationDecisions(JSON.stringify(entries), {
        durationS: 100,
        activity: [],
      });

      expect(res.rawCount).toBe(20);
      expect(res.jobs).toHaveLength(HTML_ANIM_MAX_PER_VIDEO);
      expect(res.slots.filter((s) => s.status === 'kept')).toHaveLength(
        HTML_ANIM_MAX_PER_VIDEO
      );
      expect(res.slots[18]).toMatchObject({
        animation: 'Animation 18',
        status: 'dropped',
        reason_code: 'over_cap',
      });
      expect(res.slots[19]).toMatchObject({
        animation: 'Animation 19',
        status: 'dropped',
        reason_code: 'over_cap',
      });
    });

    it('rounds float timings consistently to ms so windows stay in [2000, 6000] and <= outputMs', () => {
      const exactTail = parseHtmlAnimationDecisions(
        JSON.stringify([
          { time_range: '11.4806-13.48s', animation: 'Tail flow diagram' },
        ]),
        { durationS: 13.48, activity: [] }
      );
      expect(exactTail.jobs).toEqual([
        {
          index: 0,
          start: 11.48,
          end: 13.48,
          duration_s: 2,
          creative_direction: 'Tail flow diagram',
          reason: 'html_animation',
        },
      ]);
      expect(exactTail.slots[0]).toMatchObject({
        start: 11.48,
        end: 13.48,
        duration_s: 2,
        status: 'kept',
        reason_code: null,
      });
      const tailStartMs = pyRound(exactTail.jobs[0].start * 1000);
      const tailEndMs = pyRound(exactTail.jobs[0].end * 1000);
      expect(tailEndMs - tailStartMs).toBe(2000);
      expect(tailEndMs).toBeLessThanOrEqual(pyRound(13.48 * 1000));

      const clampedToOutputMs = parseHtmlAnimationDecisions(
        JSON.stringify([
          { time_range: '11.48-14.0s', animation: 'Clamped to millisecond durationS' },
        ]),
        { durationS: 13.487, activity: [] }
      );
      expect(clampedToOutputMs.jobs).toHaveLength(1);
      expect(pyRound(clampedToOutputMs.jobs[0].end * 1000)).toBe(13487);
      expect(clampedToOutputMs.jobs[0].duration_s).toBe(2.01);

      const roundedTooShort = parseHtmlAnimationDecisions(
        JSON.stringify([
          { time_range: '11.486-13.48s', animation: 'Drops to 1990ms after rounding' },
        ]),
        { durationS: 13.48, activity: [] }
      );
      expect(roundedTooShort.jobs).toEqual([]);
      expect(roundedTooShort.slots[0]).toMatchObject({
        status: 'dropped',
        reason_code: 'too_short',
      });
    });

    it('keeps boundary-adjacent rounded ranges without 1 ms overlap', () => {
      const res = parseHtmlAnimationDecisions(
        JSON.stringify([
          { time_range: '11.4806-13.4804s', animation: 'First adjacent segment' },
          { time_range: '13.4804-16.0s', animation: 'Second adjacent segment' },
        ]),
        { durationS: 20, activity: [] }
      );

      expect(res.jobs).toEqual([
        {
          index: 0,
          start: 11.48,
          end: 13.48,
          duration_s: 2,
          creative_direction: 'First adjacent segment',
          reason: 'html_animation',
        },
        {
          index: 1,
          start: 13.48,
          end: 16,
          duration_s: 2.52,
          creative_direction: 'Second adjacent segment',
          reason: 'html_animation',
        },
      ]);
      expect(res.slots.map((s) => s.status)).toEqual(['kept', 'kept']);
      expect(pyRound(res.jobs[0].end * 1000)).toBeLessThanOrEqual(
        pyRound(res.jobs[1].start * 1000)
      );
    });
  });
});
