// ai.video-editing (S2): the `capabilities` of the engine request. `text_motions` and `text_features` are optional lists of
// plain names (absent means the legacy set only); an over-long list, an over-long name or a name with other characters is
// refused. Runs the body through the class-validator the route uses; needs no database and no Nest.
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  AI_EDIT_MAX_CHAPTERS,
  AI_EDIT_MAX_TEXT_CAPABILITIES,
  AiEditCapabilitiesDto,
  AiVideoEditCreateDto,
} from '@gitroom/nestjs-libraries/dtos/ai-video-edits/ai.video.edit.create.dto';
import {
  GOLDEN_FIXTURES,
  goldenRequest,
} from '@gitroom/nestjs-libraries/ai-video-edit/core/fixtures/edit.golden.fixtures';

const base = { effects: ['x_pop'], text_styles: ['sticker'] };
const check = (caps: Record<string, unknown>) =>
  validate(plainToInstance(AiEditCapabilitiesDto, caps), { whitelist: true, forbidNonWhitelisted: true });

describe('ai.video-editing: request capabilities', () => {
  it('accepts the legacy request, with neither list', async () => {
    expect(await check(base)).toEqual([]);
  });

  it('accepts both lists, and an empty list', async () => {
    expect(await check({ ...base, text_motions: ['pop', 'slide_left', 'typewriter'], text_features: ['box_gradient'] })).toEqual([]);
    expect(await check({ ...base, text_motions: [], text_features: [] })).toEqual([]);
  });

  it('keeps both lists on the instance, so the planner can read them', () => {
    const dto = plainToInstance(AiEditCapabilitiesDto, { ...base, text_motions: ['fade'], text_features: ['glow'] });
    expect(dto.text_motions).toEqual(['fade']);
    expect(dto.text_features).toEqual(['glow']);
  });

  it('accepts the whole create body of a golden request with the lists added', async () => {
    const request = goldenRequest(GOLDEN_FIXTURES[0]);
    const body = {
      sessionId: '2f1d1c9e-6f0a-4c55-9a39-0d3c6f1f8a11',
      level: 'basic',
      aiCaptionId: 'caption-1',
      request: { ...request, capabilities: { ...request.capabilities, text_motions: ['pop'], text_features: ['text_shadow'] } },
    };
    expect(await validate(plainToInstance(AiVideoEditCreateDto, body), { whitelist: true, forbidNonWhitelisted: true })).toEqual([]);
  });

  it.each(['text_motions', 'text_features'])('accepts %s at the cap and refuses one name more', async (key) => {
    const list = (n: number) => Array.from({ length: n }, (_v, i) => `name_${i}`);
    expect(await check({ ...base, [key]: list(AI_EDIT_MAX_TEXT_CAPABILITIES) })).toEqual([]);
    expect((await check({ ...base, [key]: list(AI_EDIT_MAX_TEXT_CAPABILITIES + 1) })).length).toBeGreaterThan(0);
  });

  it.each(['text_motions', 'text_features'])('refuses a %s that is not a list of plain names', async (key) => {
    expect((await check({ ...base, [key]: 'pop' })).length).toBeGreaterThan(0);
    expect((await check({ ...base, [key]: [1] })).length).toBeGreaterThan(0);
    expect((await check({ ...base, [key]: ['a'.repeat(65)] })).length).toBeGreaterThan(0);
    expect((await check({ ...base, [key]: [''] })).length).toBeGreaterThan(0);
    expect((await check({ ...base, [key]: ['Slide Left'] })).length).toBeGreaterThan(0);
    expect((await check({ ...base, [key]: ['pop; drop table'] })).length).toBeGreaterThan(0);
  });
});

// TS2: the optional `chapters` of the engine request. Synthetic titles and notes only.
describe('ai.video-editing: request chapters', () => {
  const request = goldenRequest(GOLDEN_FIXTURES[0]);
  const chapter = { start_ms: 4000, kind: 'text', title: 'Slide one', note: 'A short note' };
  const body = (chapters?: unknown) => ({
    sessionId: '2f1d1c9e-6f0a-4c55-9a39-0d3c6f1f8a11',
    level: 'basic',
    aiCaptionId: 'caption-1',
    request: { ...request, ...(chapters === undefined ? {} : { chapters }) },
  });
  const check = (chapters?: unknown) =>
    validate(plainToInstance(AiVideoEditCreateDto, body(chapters)), { whitelist: true, forbidNonWhitelisted: true });

  it('accepts a request without chapters (an older phone) and with an empty list', async () => {
    expect(await check()).toEqual([]);
    expect(await check([])).toEqual([]);
  });

  it('accepts chapters with and without title, note and region', async () => {
    expect(
      await check([
        chapter,
        { start_ms: 0, kind: 'image' },
        { start_ms: 9000, kind: 'other', region: { x: 0.1, y: 0.2, w: 0.5, h: 0.3 } },
      ])
    ).toEqual([]);
  });

  it('keeps the chapters, with their region, on the instance', () => {
    const dto = plainToInstance(AiVideoEditCreateDto, body([{ ...chapter, region: { x: 0, y: 0.1, w: 1, h: 0.4 } }]));
    expect(dto.request.chapters).toHaveLength(1);
    expect(dto.request.chapters![0].region).toEqual({ x: 0, y: 0.1, w: 1, h: 0.4 });
  });

  it('refuses a title of 121 characters and accepts 120', async () => {
    expect(await check([{ ...chapter, title: 'a'.repeat(120) }])).toEqual([]);
    expect((await check([{ ...chapter, title: 'a'.repeat(121) }])).length).toBeGreaterThan(0);
  });

  it('refuses a note of 601 characters and accepts 600', async () => {
    expect(await check([{ ...chapter, note: 'a'.repeat(600) }])).toEqual([]);
    expect((await check([{ ...chapter, note: 'a'.repeat(601) }])).length).toBeGreaterThan(0);
  });

  it('refuses a chapter with a negative or fractional start, or an unknown kind', async () => {
    expect((await check([{ ...chapter, start_ms: -1 }])).length).toBeGreaterThan(0);
    expect((await check([{ ...chapter, start_ms: 1.5 }])).length).toBeGreaterThan(0);
    expect((await check([{ ...chapter, kind: 'video' }])).length).toBeGreaterThan(0);
  });

  it('refuses a region outside the master frame and chapters that are not a list', async () => {
    expect((await check([{ ...chapter, region: { x: 0, y: 0, w: 1.2, h: 0.5 } }])).length).toBeGreaterThan(0);
    expect((await check([{ ...chapter, region: { x: 0, y: 0, w: 0.5 } }])).length).toBeGreaterThan(0);
    expect((await check({ start_ms: 0, kind: 'text' })).length).toBeGreaterThan(0);
  });

  it('accepts chapters at the cap and refuses one more', async () => {
    const list = (n: number) => Array.from({ length: n }, (_v, i) => ({ start_ms: i * 1000, kind: 'other' }));
    expect(await check(list(AI_EDIT_MAX_CHAPTERS))).toEqual([]);
    expect((await check(list(AI_EDIT_MAX_CHAPTERS + 1))).length).toBeGreaterThan(0);
  });
});

// TS2-01: the flow v2 fields of the engine request (`flow`, `switches`, `event_log_duration_ms`). Absent `flow` is today's flow.
describe('ai.video-editing: request flow v2 fields', () => {
  const request = goldenRequest(GOLDEN_FIXTURES[0]);
  const body = (extra: Record<string, unknown> = {}) => ({
    sessionId: '2f1d1c9e-6f0a-4c55-9a39-0d3c6f1f8a11',
    level: 'basic',
    aiCaptionId: 'caption-1',
    request: { ...request, ...extra },
  });
  // plain validation, as the create route's global pipe runs it (unknown keys are not stripped there)
  const check = (extra: Record<string, unknown> = {}) => validate(plainToInstance(AiVideoEditCreateDto, body(extra)));
  const allSwitches = {
    silence_trim: true,
    clef: true,
    clef_mood_to_text: false,
    smooth_zoom: true,
    effect_variety: false,
    zoom_blur: true,
    effect_collection: true,
    ec_effects: ['f_roll', 'tr_whip'],
    effect_variations: true,
    nonlinear_pace: true,
    first_second_guard: true,
    apply_broll: false,
    pictures: true,
    music_bed: true,
    sound_effects: true,
    clef_profile: true,
    text_overlays: true,
    html_animations: true,
  };

  it('accepts a request without any v2 field (an older phone)', async () => {
    expect(await check()).toEqual([]);
  });

  it('accepts flow v2 with every switch and the event log duration', async () => {
    expect(await check({ flow: 'v2', switches: allSwitches, event_log_duration_ms: 61000 })).toEqual([]);
  });

  it('accepts flow v2 with no switches, with some, and with an empty object', async () => {
    expect(await check({ flow: 'v2' })).toEqual([]);
    expect(await check({ flow: 'v2', switches: { clef: false } })).toEqual([]);
    expect(await check({ flow: 'v2', switches: {} })).toEqual([]);
  });

  it('keeps the v2 fields on the instance, so the workflow can read them', () => {
    const dto = plainToInstance(AiVideoEditCreateDto, body({ flow: 'v2', switches: allSwitches, event_log_duration_ms: 5 }));
    expect(dto.request.flow).toBe('v2');
    expect(dto.request.switches?.ec_effects).toEqual(['f_roll', 'tr_whip']);
    expect(dto.request.switches?.html_animations).toBe(true);
    expect(dto.request.event_log_duration_ms).toBe(5);
  });

  it('accepts html_animations as true, false, or omitted', async () => {
    expect(await check({ flow: 'v2', switches: { html_animations: true } })).toEqual([]);
    expect(await check({ flow: 'v2', switches: { html_animations: false } })).toEqual([]);
    expect(await check({ flow: 'v2', switches: {} })).toEqual([]);
    expect((await check({ flow: 'v2', switches: { html_animations: 'yes' } })).length).toBeGreaterThan(0);
  });

  it('refuses a flow other than v2', async () => {
    expect((await check({ flow: 'v3' })).length).toBeGreaterThan(0);
    expect((await check({ flow: 2 })).length).toBeGreaterThan(0);
  });

  it('refuses an unknown switch name, with the create route pipe and with the strict one', async () => {
    expect((await check({ flow: 'v2', switches: { ...allSwitches, turbo: true } })).length).toBeGreaterThan(0);
    const strict = await validate(plainToInstance(AiVideoEditCreateDto, body({ flow: 'v2', switches: { turbo: true } })), {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    expect(strict.length).toBeGreaterThan(0);
  });

  it('refuses a switch of the wrong type', async () => {
    expect((await check({ flow: 'v2', switches: { clef: 'yes' } })).length).toBeGreaterThan(0);
    expect((await check({ flow: 'v2', switches: { pictures: 1 } })).length).toBeGreaterThan(0);
    expect((await check({ flow: 'v2', switches: { ec_effects: true } })).length).toBeGreaterThan(0);
    expect((await check({ flow: 'v2', switches: { ec_effects: [1] } })).length).toBeGreaterThan(0);
    expect((await check({ flow: 'v2', switches: { ec_effects: ['Bad Name'] } })).length).toBeGreaterThan(0);
    expect((await check({ flow: 'v2', switches: 'all' })).length).toBeGreaterThan(0);
  });

  it('refuses an event log duration that is not a whole number of at least 0', async () => {
    expect((await check({ flow: 'v2', event_log_duration_ms: 1.5 })).length).toBeGreaterThan(0);
    expect((await check({ flow: 'v2', event_log_duration_ms: -1 })).length).toBeGreaterThan(0);
    expect((await check({ flow: 'v2', event_log_duration_ms: '5' })).length).toBeGreaterThan(0);
  });
});

// Flow v2 sends no proxy pieces (the Clef window clips of `clef-windows` replace them, guide S7 step 1): `proxyUploadIds` is required
// only for Standard and Heavy of today's flow.
describe('ai.video-editing: proxyUploadIds of the create body', () => {
  const request = goldenRequest(GOLDEN_FIXTURES[0]);
  const body = (level: string, flow?: 'v2', proxyUploadIds?: unknown) => ({
    sessionId: '2f1d1c9e-6f0a-4c55-9a39-0d3c6f1f8a11',
    level,
    aiCaptionId: 'caption-1',
    ...(proxyUploadIds === undefined ? {} : { proxyUploadIds }),
    request: { ...request, ...(flow ? { flow } : {}) },
  });
  // plain validation, as the create route's global pipe runs it
  const check = (b: Record<string, unknown>) => validate(plainToInstance(AiVideoEditCreateDto, b));

  it.each(['standard', 'heavy'])('accepts %s of flow v2 with no proxyUploadIds', async (level) => {
    expect(await check(body(level, 'v2'))).toEqual([]);
  });

  it.each(['standard', 'heavy'])('accepts %s of flow v2 with an empty list or a list that is sent (ignored)', async (level) => {
    expect(await check(body(level, 'v2', []))).toEqual([]);
    expect(await check(body(level, 'v2', ['up-1', 'up-2']))).toEqual([]);
  });

  it.each(['standard', 'heavy'])('still refuses %s of today\'s flow with no proxyUploadIds, or an empty list', async (level) => {
    const missing = await check(body(level));
    expect(missing.length).toBeGreaterThan(0);
    expect(missing.some((e) => e.property === 'proxyUploadIds')).toBe(true);
    expect((await check(body(level, undefined, []))).some((e) => e.property === 'proxyUploadIds')).toBe(true);
  });

  it.each(['standard', 'heavy'])('accepts %s of today\'s flow with proxy pieces', async (level) => {
    expect(await check(body(level, undefined, ['up-1']))).toEqual([]);
  });

  it('accepts basic with and without proxyUploadIds in both flows (unchanged)', async () => {
    expect(await check(body('basic'))).toEqual([]);
    expect(await check(body('basic', 'v2'))).toEqual([]);
    expect(await check(body('basic', undefined, []))).toEqual([]);
    expect(await check(body('basic', undefined, ['up-1']))).toEqual([]);
  });
});

// TSW-02: the outputs of the engine request. The phone lists the ratios it renders, 9:16 first and 16:9 last (a top strip, 1920 x 1080).
describe('ai.video-editing: request outputs (16:9)', () => {
  const request = goldenRequest(GOLDEN_FIXTURES[0]);
  const wide = { ratio: '16:9', crop: { x: 0, y: 0, w: 1, h: 0.2531 }, caption_band: { y0: 0.78, y1: 0.89 } };
  const body = (outputs: unknown[]) => ({
    sessionId: '2f1d1c9e-6f0a-4c55-9a39-0d3c6f1f8a11',
    level: 'basic',
    aiCaptionId: 'caption-1',
    request: { ...request, outputs },
  });
  const check = (outputs: unknown[]) => validate(plainToInstance(AiVideoEditCreateDto, body(outputs)));

  it('accepts the four ratios in the order the phone sends them, 16:9 last', async () => {
    expect(await check([...request.outputs, wide])).toEqual([]);
  });

  it('accepts 16:9 alone, with and without a caption band', async () => {
    expect(await check([wide])).toEqual([]);
    expect(await check([{ ratio: '16:9', crop: wide.crop }])).toEqual([]);
  });

  it('keeps 16:9 on the instance as the ratio the planner reads', () => {
    const dto = plainToInstance(AiVideoEditCreateDto, body([wide]));
    expect(dto.request.outputs[0].ratio).toBe('16:9');
  });

  it('still refuses another ratio and a fifth output', async () => {
    expect((await check([{ ...wide, ratio: '3:4' }])).length).toBeGreaterThan(0);
    expect((await check([...request.outputs, wide, wide])).length).toBeGreaterThan(0);
  });
});
