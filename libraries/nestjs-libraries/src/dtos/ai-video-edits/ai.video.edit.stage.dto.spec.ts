// TS2-01 (ai.video-editing, flow v2): the bodies of the phone's hand-over routes. Each is read as the routes read it (whitelist and
// forbidNonWhitelisted), with synthetic ids and numbers only.
import 'reflect-metadata';
import { ClassConstructor, plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  AiEditBrollResultsDto,
  AiEditClefWindowsDto,
  AiEditGateResultsDto,
  AiEditIconChecksDto,
  AiEditMusicOpeningsDto,
  AiEditPauseLabelsDto,
  AiEditPictureMeasuresDto,
  AiEditPlanRequestDto,
  AiEditSoundRequestDto,
} from '@gitroom/nestjs-libraries/dtos/ai-video-edits/ai.video.edit.stage.dto';

const errors = <T extends object>(cls: ClassConstructor<T>, body: unknown) =>
  validate(plainToInstance(cls, body) as object, { whitelist: true, forbidNonWhitelisted: true });
const accepts = async <T extends object>(cls: ClassConstructor<T>, body: unknown) => expect(await errors(cls, body)).toEqual([]);
const refuses = async <T extends object>(cls: ClassConstructor<T>, body: unknown) =>
  expect((await errors(cls, body)).length).toBeGreaterThan(0);

describe('ai.video-editing: clef-windows', () => {
  const body = { task_id: 'clef-1', source_duration_s: 61.5, windows: [{ t0_s: 0, t1_s: 10, upload_id: 'up-1' }] };

  it('accepts the windows and refuses a bad one', async () => {
    await accepts(AiEditClefWindowsDto, body);
    await refuses(AiEditClefWindowsDto, { ...body, windows: [] });
    await refuses(AiEditClefWindowsDto, { ...body, windows: [{ t0_s: -1, t1_s: 10, upload_id: 'up-1' }] });
    await refuses(AiEditClefWindowsDto, { ...body, windows: [{ t0_s: 0, t1_s: 10 }] });
    await refuses(AiEditClefWindowsDto, { ...body, task_id: 'bad id' });
    await refuses(AiEditClefWindowsDto, { ...body, source_duration_s: 'long' });
  });

  it('refuses a field that is not named', async () => {
    await refuses(AiEditClefWindowsDto, { ...body, extra: 1 });
  });
});

describe('ai.video-editing: pause-labels', () => {
  const pause = { n: 1, kind: 'pause', before: 4, after: 5, edge0_ms: 1000, edge1_ms: 1800, length_ms: 800 };
  const body = { phantom_word_idx: [2, 9], pauses: [pause] };

  it('accepts pauses, with null neighbours at the start and the end', async () => {
    await accepts(AiEditPauseLabelsDto, body);
    await accepts(AiEditPauseLabelsDto, { phantom_word_idx: [], pauses: [{ ...pause, kind: 'start', before: null }, { ...pause, n: 2, kind: 'end', after: null }] });
  });

  it('refuses a bad kind, a missing neighbour, a fraction and a negative index', async () => {
    await refuses(AiEditPauseLabelsDto, { ...body, pauses: [{ ...pause, kind: 'gap' }] });
    await refuses(AiEditPauseLabelsDto, { ...body, pauses: [{ ...pause, before: undefined }] });
    await refuses(AiEditPauseLabelsDto, { ...body, pauses: [{ ...pause, length_ms: 1.5 }] });
    await refuses(AiEditPauseLabelsDto, { ...body, phantom_word_idx: [-1] });
    await refuses(AiEditPauseLabelsDto, { pauses: [pause] });
  });
});

describe('ai.video-editing: plan-request', () => {
  it('accepts the cuts, with or without trimmed inputs, and refuses a body without cuts', async () => {
    await accepts(AiEditPlanRequestDto, { cuts: { cuts: [[0, 1000]] } });
    await accepts(AiEditPlanRequestDto, { cuts: {}, trimmed: { words: [] } });
    await refuses(AiEditPlanRequestDto, {});
    await refuses(AiEditPlanRequestDto, { cuts: 'x' });
    await refuses(AiEditPlanRequestDto, { cuts: {}, trimmed: 3 });
  });
});

describe('ai.video-editing: broll-results', () => {
  const ok = { chunk: 'c1', asset_id: 'broll_1', ok: true, cut: { start: 1.2, take: 3, speed: 1, loop: false }, cut_ms: 3000 };

  it('accepts a cut clip and a failed one', async () => {
    await accepts(AiEditBrollResultsDto, { task_id: 'b1', clips: [ok, { chunk: 'c2', asset_id: 'broll_2', ok: false, why: 'download_failed' }] });
  });

  it('refuses a cut clip without its cut, a bad asset id and a bad cut', async () => {
    await refuses(AiEditBrollResultsDto, { task_id: 'b1', clips: [{ chunk: 'c1', asset_id: 'broll_1', ok: true }] });
    await refuses(AiEditBrollResultsDto, { task_id: 'b1', clips: [{ ...ok, asset_id: 'clip_1' }] });
    await refuses(AiEditBrollResultsDto, { task_id: 'b1', clips: [{ ...ok, cut: { start: 1, take: 3, speed: 1 } }] });
    await refuses(AiEditBrollResultsDto, { clips: [ok] });
  });
});

describe('ai.video-editing: icon-checks', () => {
  const body = { task_id: 'i1', checks: [{ picture_id: 'e7', query: 'rocket', hits: [{ uuid: 'u-1', visible: true }] }] };

  it('accepts checks and refuses a bad hit', async () => {
    await accepts(AiEditIconChecksDto, body);
    await accepts(AiEditIconChecksDto, { task_id: 'i1', checks: [{ picture_id: 'e7', query: 'rocket', hits: [] }] });
    await refuses(AiEditIconChecksDto, { ...body, checks: [{ picture_id: 'e7', query: 'rocket', hits: [{ uuid: 'u-1', visible: 'yes' }] }] });
    await refuses(AiEditIconChecksDto, { ...body, checks: [{ picture_id: 'e7', hits: [] }] });
  });
});

describe('ai.video-editing: picture-measures', () => {
  const asset = {
    asset_uuid: 'u-1',
    lottie: true,
    ms: 2400,
    art: { bbox: [0, 0, 100, 80], aspect: 1.25, card: false, card_why: '' },
    trimmed: { asset_id: 'u-1-trim', aspect: 1.2, bbox: [0, 0, 90, 75], trimmed: true },
  };

  it('accepts a Lottie, a static picture and a cached one without art', async () => {
    await accepts(AiEditPictureMeasuresDto, { task_id: 'p1', assets: [asset] });
    await accepts(AiEditPictureMeasuresDto, { task_id: 'p1', assets: [{ ...asset, lottie: false, ms: undefined }] });
    await accepts(AiEditPictureMeasuresDto, { task_id: 'p1', assets: [{ ...asset, art: undefined }] });
  });

  it('refuses a bad box, a missing trim and a field that is not named', async () => {
    await refuses(AiEditPictureMeasuresDto, { task_id: 'p1', assets: [{ ...asset, art: { ...asset.art, bbox: [0, 0, 1] } }] });
    await refuses(AiEditPictureMeasuresDto, { task_id: 'p1', assets: [{ ...asset, trimmed: undefined }] });
    await refuses(AiEditPictureMeasuresDto, { task_id: 'p1', assets: [{ ...asset, url: 'x' }] });
  });
});

describe('ai.video-editing: gate-results', () => {
  it('accepts the check_cuts result and refuses another gate or a bad body', async () => {
    await accepts(AiEditGateResultsDto, { gate: 'check_cuts', ok: true, fails: [] });
    await accepts(AiEditGateResultsDto, { gate: 'check_cuts', ok: false, fails: ['cut_7_not_black'] });
    await refuses(AiEditGateResultsDto, { gate: 'check_sound', ok: true, fails: [] });
    await refuses(AiEditGateResultsDto, { gate: 'check_cuts', ok: 'yes', fails: [] });
    await refuses(AiEditGateResultsDto, { gate: 'check_cuts', ok: true });
    await refuses(AiEditGateResultsDto, { gate: 'check_cuts', ok: false, fails: [1] });
  });
});

describe('ai.video-editing: sound-request', () => {
  it('accepts the render length and the voice loudness and refuses bad numbers', async () => {
    await accepts(AiEditSoundRequestDto, { duration_s: 58.4, voice_lufs: -19.2 });
    await refuses(AiEditSoundRequestDto, { duration_s: 0, voice_lufs: -19 });
    await refuses(AiEditSoundRequestDto, { duration_s: 58, voice_lufs: 'loud' });
    await refuses(AiEditSoundRequestDto, { duration_s: 58 });
  });
});

describe('ai.video-editing: music-openings', () => {
  const opening = { file_id: 'm1', start_s: 12.5, deficit_db: 2.1 };

  it('accepts openings in candidate order, empty openings when skipped, and refuses a bad one', async () => {
    await accepts(AiEditMusicOpeningsDto, { task_id: 'o1', openings: [opening, { ...opening, file_id: 'm2', deficit_db: -1 }] });
    await accepts(AiEditMusicOpeningsDto, { task_id: 'o1', openings: [], skipped: [{ file_id: 'm1', reason: 'http_404', status: 404 }] });
    await accepts(AiEditMusicOpeningsDto, { task_id: 'o1', openings: [opening], skipped: [{ file_id: 'm2', reason: 'timeout' }] });
    await refuses(AiEditMusicOpeningsDto, { task_id: 'o1', openings: [{ file_id: 'm1', start_s: 1 }] });
    await refuses(AiEditMusicOpeningsDto, { task_id: 'o1', openings: [], skipped: [{ file_id: 'm1', reason: '' }] });
    await refuses(AiEditMusicOpeningsDto, { openings: [opening] });
  });
});
