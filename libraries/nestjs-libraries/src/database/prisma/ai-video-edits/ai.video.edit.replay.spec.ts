// TS2-17 (ai.video-editing, flow v2): the replay of both proof runs end to end (guide D6.13). The run's phone facts (words, cuts.json, Clef window answers,
// picture measures, the B-roll it cut, the render length, voice loudness, music openings) and its saved model answers go through the flow service's steps in
// the workflow's order (`ai.video.edit.replay.harness.ts`); every prompt must equal the sim's, and the plan and the sound answer must equal the run's own
// plan.json and sounds.json (the session id is the edit's, the paths are the sim's). In-memory rows and fakes; no database, no Nest, no network, no model.
// A failure goes back to the card that owns the step (the failing assertion names the step).
import { readFileSync } from 'fs';
import { join } from 'path';
import { ReplayOutcome, replayRun } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.replay.harness';
import { REPLAY_RUNS, loadReplayRun } from '@gitroom/nestjs-libraries/ai-video-edit/v2/replay/ai.edit.replay';
import * as soundLibraryModule from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/ai.edit.sound.library';
import { libraryAsOf20261202, manifestsAsOf20261202 } from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/__fixtures__/sound-library-as-of';

jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.stage.repository', () => ({ AiVideoEditStageRepository: class {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edits.repository', () => ({ AiVideoEditsRepository: class {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edits.service', () => ({ AiVideoEditsService: class {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.edit.picture.cache.repository', () => ({ AiEditPictureCacheRepository: class {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.model.service', () => ({ AiVideoEditModelService: class {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.service', () => ({ TraceService: class {} }));
jest.mock('@gitroom/nestjs-libraries/upload/r2.uploader', () => ({
  readObject: jest.fn(async (key: string) => Buffer.from(`clip of ${key}`)),
}));

const fixtureAt = (path: string) => JSON.parse(readFileSync(join(__dirname, `../../../ai-video-edit/v2/${path}`), 'utf8'));
const picked = (o: any, keys: string[]) => Object.fromEntries(keys.map((k) => [k, o[k]]));

describe.each(['reference', 'newest'] as const)('ai.video-editing flow v2: replay of the %s proof run, server side end to end', (run) => {
  let out: ReplayOutcome;
  const saved = loadReplayRun(run);
  const row = (stage: string) => out.rows.find((r) => r.stage === stage)!;
  const prompt = (call: string) => out.prompts.filter((p) => p.call === call).map((p) => p.prompt);

  // both proof runs ran on 2026-12-02: they replay with the library of that day (the owner dropped the cartoon "thank you" effect on 2026-12-05)
  let librarySpies: jest.SpyInstance[] = [];
  beforeAll(async () => {
    librarySpies = [
      jest.spyOn(soundLibraryModule, 'soundLibrary').mockImplementation(libraryAsOf20261202),
      jest.spyOn(soundLibraryModule, 'soundManifests').mockImplementation(manifestsAsOf20261202),
    ];
    out = await replayRun(run);
  }, 120_000);
  afterAll(() => {
    librarySpies.forEach((spy) => spy.mockRestore());
  });

  it('asks the model exactly seven times, each call once, and never for a picture pick (every picture is in the seeded cache)', () => {
    expect(out.prompts.map((p) => `${p.step}:${p.call}`).sort()).toEqual(
      ['text:text', 'effects:effects', 'effects:effects_clef', 'broll:broll', 'variation:variation', 'sound:moments', 'sound:music'].sort()
    );
  });

  it('sends the sim\'s pause labels prompt (step 6) and keeps its labels', () => {
    const f = fixtureAt(`cuts/__fixtures__/pause-labels-${run}.json`);
    expect(out.pause.prompts).toEqual([saved.savedPrompt('pause-labels')]);
    expect(out.pause.prompts[0]).toBe(f.prompt);
    expect(out.pause.made).toEqual({ labels: f.labels, label_notes: f.label_notes, warmup_words: 0, warmup_note: f.warmup_note });
  });

  it('sends the sim\'s prompts of the text, effects (plain and Clef), B-roll and variation calls, from the inputs the steps built', () => {
    expect(prompt('text')).toEqual([fixtureAt(`text/__fixtures__/text-${run}.json`).prompt]);
    const effects = fixtureAt(`effects/__fixtures__/effects-${run}.json`);
    expect(prompt('effects')).toEqual([effects.prompt]);
    expect(prompt('effects_clef')).toEqual([effects.clef_prompt]);
    expect(prompt('broll')).toEqual([fixtureAt(`broll/__fixtures__/broll-${run}.json`).prompt]);
    expect(prompt('variation')).toEqual([fixtureAt(`variation/__fixtures__/variation-${run}.json`).prompt]);
  });

  it('sends the sim\'s prompts of the sound moments and music calls, with the run\'s own seed (the edit id is the run folder name)', () => {
    const f = fixtureAt(`sound/__fixtures__/sound-${run}.json`);
    expect(prompt('moments')).toEqual([f.moments_prompt]);
    expect(prompt('music')).toEqual([f.music_prompt]);
    expect(row('sound_picks').answer.seed).toBe(saved.json('sounds.json').seed);
  });

  it('builds the run\'s Clef profile from its saved window answers, and keeps the B-roll the phone cut as the run did', () => {
    expect(row('clef_profile').answer).toEqual(fixtureAt(`clef/__fixtures__/profile-${run}.json`).source_profile);
    const f = saved.json('broll.json');
    const clips = Object.fromEntries(Object.entries<any>(f.clips).map(([chunk, { file: _file, ...clip }]) => [chunk, clip]));
    expect(row('plan_broll').answer.clips).toEqual(clips);
    expect(row('plan_broll').answer.skipped).toEqual(f.skipped);
  });

  it('asks the phone the tasks of the workflow in order: one cut_broll per clip, the picture measures, the music openings', () => {
    const clips = Object.keys(saved.json('broll.json').clips).length;
    expect(out.asked.map((a) => a.kind)).toEqual([...Array(clips).fill('cut_broll'), 'measure_pictures', 'measure_openings']);
    expect(out.asked.map((a) => a.taskId)).toEqual(out.asked.map((_, k) => `task-${k + 1}`));
  });

  it('builds the run\'s plan.json (except the session id, which is the edit\'s), its placement table, its pictures table and its smooth-zoom report', () => {
    const plan = { ...saved.json('plan.json'), session_id: out.sessionId };
    const built = row('plan_build').answer;
    expect(built.plan).toEqual(plan);
    expect(built.placement).toEqual(saved.json('placement.json'));
    expect(built.pictures).toEqual(saved.json('pictures.json'));
    expect(built.smooth_zoom).toEqual(saved.json('smooth_zoom.json'));
  });

  it('passes both gates on that plan, answers the plan once the same, and goes to render when the phone says go', () => {
    const gates = out.traces.find((t) => t.step === 'gates' && t.kind === 'output');
    expect(gates).toMatchObject({ ok: true, payload: expect.objectContaining({ decision: 'gates_passed', fails: [] }) });
    expect(row('plan').answer).toEqual({ ...saved.json('plan.json'), session_id: out.sessionId });
    expect(out.rows.filter((r) => r.stage === 'plan')).toHaveLength(1);
    expect(out.gate).toEqual({ go: true });
  });

  it('answers the run\'s sounds.json numbers: the seed, every effect, the music, the inhales, with the URLs of the library files and no envelope', () => {
    const sounds = saved.json('sounds.json');
    const a = JSON.parse(JSON.stringify(row('sound').answer));
    expect(Object.keys(a).sort()).toEqual(['effects', 'inhales_ducked_s', 'music', 'seed']);
    expect(a.seed).toBe(sounds.seed);
    expect(a.inhales_ducked_s).toEqual(sounds.mix.inhales_ducked_s);
    const effectKeys = ['file_id', 'start_s', 'trim_from_s', 'play_s', 'fade_in_s', 'fade_out_s', 'volume_db', 'hit_s', 'cut', 'over_speech'];
    expect(a.effects.map((e: any) => picked(e, effectKeys))).toEqual(sounds.effects.map((e: any) => picked(e, effectKeys)));
    const musicKeys = ['file_id', 'starts_in_track_s', 'segments', 'crossfade_s', 'volume_db'];
    expect(picked(a.music, musicKeys)).toEqual(picked(sounds.music, musicKeys));
    expect([a.music.music_db, a.music.duck_db]).toEqual([sounds.mix.music_db, sounds.mix.duck_db]);
    expect(a.effects.every((e: any) => /^https:\/\/cdn\.replay\.test\/ai-edit\/assets\/sounds\/sfx\/.+\.wav$/.test(e.url) && /^[0-9a-f]{64}$/.test(e.sha256))).toBe(true);
    expect(a.music.url).toMatch(/^https:\/\/cdn\.replay\.test\/ai-edit\/assets\/sounds\/music\/.+/);
    // the sim's whole record (summary, notes) is in the trace only
    const report = out.traces.find((t) => t.step === 'sound' && t.kind === 'output');
    expect(report.payload).toMatchObject({ decision: 'sound_answered', summary: sounds.summary, seed: sounds.seed });
    expect(report.payload.notes).toEqual(sounds.notes);
  });

  it('keeps one row of each stage (a retried step would write the same row)', () => {
    for (const stage of ['plan_inputs', 'plan_text', 'plan_effects', 'plan_broll', 'plan_variation', 'plan_pictures', 'plan_build', 'sound_picks', 'sound']) {
      expect(out.rows.filter((r) => r.stage === stage)).toHaveLength(1);
    }
    expect(out.editId).toBe(REPLAY_RUNS[run]);
  });
});
