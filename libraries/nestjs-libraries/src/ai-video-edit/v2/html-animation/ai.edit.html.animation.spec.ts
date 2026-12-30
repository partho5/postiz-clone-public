import { MAX_HTML_BYTES } from '../../assets/edit.asset.files';
import { EffectItem } from '../effects/ai.edit.effects';
import {
  HTML_ANIM_DEFAULT_FADE_MS,
  HTML_ANIM_FPS,
  HTML_ANIM_HEIGHT,
  HTML_ANIM_MAX_DURATION_S,
  HTML_ANIM_MAX_PER_VIDEO,
  HTML_ANIM_MIN_DURATION_S,
  HTML_ANIM_WIDTH,
  buildHtmlAnimationPrompt,
  extractHtml,
  hashHtml,
  htmlAnimAssetId,
  htmlAnimationJobs,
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
    expect(HTML_ANIM_MAX_DURATION_S).toBe(5.0);
    expect(HTML_ANIM_DEFAULT_FADE_MS).toBe(150);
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
    it('filters, clamps to [2.0, 5.0], bounds to [0, durationS], sorts, and drops overlaps', () => {
      const effects: EffectItem[] = [
        { effect_id: 'icon', start: 1, duration_s: 2, creative_direction: 'not an html anim' },
        {
          effect_id: 'html_animation',
          start: 10,
          duration_s: 8,
          creative_direction: '  Too long gets clamped to 5  ',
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
          end: 15,
          duration_s: 5,
          creative_direction: 'Too long gets clamped to 5',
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
});
