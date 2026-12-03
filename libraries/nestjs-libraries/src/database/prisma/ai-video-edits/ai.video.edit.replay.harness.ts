// TS2-17 (ai.video-editing, flow v2): the replay of a proof run end to end (guide D6.13). Used by `ai.video.edit.replay.spec.ts` only; never by the
// server. It drives the flow service's steps in the order of the v2.0.0 workflow with in-memory stage rows and fakes for the model, Clef, IconScout and
// Pexels, and answers every phone task from the run's own files (the phone's facts: words, cuts.json, Clef window answers, picture measures, the B-roll it
// cut, the render's length and voice loudness, the music openings). The model answers are the run's saved `output-*.txt`.
import { readFileSync } from 'fs';
import { join } from 'path';
import { AiVideoEditFlowService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.flow.service';
import { AiVideoEditPicturesService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.pictures.service';
import { makePauseLabels, slideTimes } from '@gitroom/nestjs-libraries/ai-video-edit/v2/cuts/ai.edit.pause.labels';
import { REPLAY_RUNS, ReplayRunName, ReplayStage, loadReplayRun, promptHash } from '@gitroom/nestjs-libraries/ai-video-edit/v2/replay/ai.edit.replay';

export interface ReplayRow {
  editId: string;
  stage: string;
  taskId: string;
  request: any;
  answer?: any;
}

export interface ReplayPrompt {
  step: string;
  call: string;
  prompt: string;
}

export interface ReplayOutcome {
  run: ReplayRunName;
  editId: string;
  sessionId: string;
  // the prompts of the pause labels call (the sync route), and what the route made from the saved answer
  pause: { prompts: string[]; made: unknown };
  // every model call of the flow, in the order it was made
  prompts: ReplayPrompt[];
  rows: ReplayRow[];
  traces: any[];
  // what the workflow asked of the phone, in order
  asked: { taskId: string; kind: string; items: unknown[] }[];
  // what the gate result said
  gate: { go: boolean };
  // the sound step's answer to the phone's measure_openings task
  openings: { kind: string; items: unknown[] } | null;
}

const V2 = join(__dirname, '../../../ai-video-edit/v2');
const fixtureAt = (path: string) => JSON.parse(readFileSync(join(V2, path), 'utf8'));

// The model's answer of every call, by the call's name: the run's saved `output-*.txt`.
const ANSWER_OF = {
  text: 'text',
  effects: 'effects-plain',
  effects_clef: 'effects-clef',
  broll: 'broll',
  variation: 'variation',
  moments: 'sound-moments',
  music: 'sound-music',
} as const satisfies Record<string, ReplayStage>;

const SOUNDS_BASE_URL = 'https://cdn.replay.test';

// Runs the whole server side of one proof run, in the order of the workflow, and answers what it kept.
export const replayRun = async (run: ReplayRunName): Promise<ReplayOutcome> => {
  const name = REPLAY_RUNS[run];
  const saved = loadReplayRun(run);
  const trimmed = fixtureAt(`plan/__fixtures__/trimmed-${run}.json`);
  const clefFx = fixtureAt(`clef/__fixtures__/profile-${run}.json`);
  const effectsFx = fixtureAt(`effects/__fixtures__/effects-${run}.json`);
  const variationFx = fixtureAt(`variation/__fixtures__/variation-${run}.json`);
  const picturesFx = fixtureAt(`pictures/__fixtures__/pictures-${run}.json`);
  const soundFx = fixtureAt(`sound/__fixtures__/sound-${run}.json`);
  const pauseFx = fixtureAt(`cuts/__fixtures__/pause-labels-${run}.json`);
  const cutsJson = saved.json('cuts.json');
  const brollJson = saved.json('broll.json');

  const editId = name;
  const sessionId = `replay-session-${run}`;

  // ---- the sync route, step 6: the pause labels (the sim's saved answer, the saved prompt's hash) ----
  const pausePrompts: string[] = [];
  const made = await makePauseLabels(
    { words: pauseFx.words, phantomIdx: pauseFx.phantom_word_idx, pauses: pauseFx.pauses, slides: slideTimes(pauseFx.request.activity_map, pauseFx.request.chapters) },
    async (_step, prompt) => {
      pausePrompts.push(prompt);
      return { answer: saved.replayAnswer('pause-labels', promptHash(prompt)), why: null };
    }
  );

  // ---- the stage rows (jsonb: what is read back is a copy) ----
  const rows: ReplayRow[] = [];
  const same = (r: ReplayRow, e: string, s: string, t: string) => r.editId === e && r.stage === s && r.taskId === t;
  const copy = (d: ReplayRow): ReplayRow => ({ ...d, request: JSON.parse(JSON.stringify(d.request ?? {})), ...(d.answer === undefined ? {} : { answer: JSON.parse(JSON.stringify(d.answer)) }) });
  const stages = {
    put: async (d: ReplayRow) => {
      const at = rows.findIndex((r) => same(r, d.editId, d.stage, d.taskId));
      if (at >= 0) {
        rows[at] = { ...rows[at], ...copy(d) };
      } else {
        rows.push(copy(d));
      }
    },
    find: async (e: string, s: string, t: string) => rows.find((r) => same(r, e, s, t)) ?? null,
  };
  const phone = (stage: string, taskId: string, request: object, answer?: object) => rows.push(copy({ editId, stage, taskId, request, answer }));

  // ---- the edit as the phone created it: the words of the source and its event log ----
  const eventlog = trimmed.source.eventlog;
  const edit = {
    id: editId,
    sessionId,
    organizationId: 'org-1',
    status: 'TRANSCRIBING',
    level: 'heavy',
    aiCaptionId: null as string | null,
    language: trimmed.source.sub.language,
    words: trimmed.source.sub.words.map((w: any, i: number) => ({ i, w: w.text, start_ms: w.startMs, end_ms: w.endMs })),
    request: {
      video: { duration_ms: cutsJson.source_ms, width: eventlog.video.width, height: eventlog.video.height, fps: 30, source: 'in_app_recording' },
      activity_map: eventlog.activity_map,
      // the reference recording's log has no chapters: the sim read them from its old fixture (source time, `chapters-source.json`), a phone's request carries them
      chapters: eventlog.chapters ?? (saved.has('chapters-source.json') ? saved.json('chapters-source.json').chapters : null),
      facecam_track: eventlog.facecam_track,
      capabilities: variationFx.capabilities,
    },
  };
  const edits = {
    getEditById: async (id: string) => (id === editId ? edit : null),
    upload: async (_org: string, id: string) => ({ id, objectKey: `key-${id}`, status: 'completed', purpose: 'edit_proxy' }),
  };

  // ---- Clef: each window clip is `clip of key-w<k>`, its answer is the run's saved answer of window k ----
  const clef = {
    isConfigured: () => true,
    askClip: async (video: Buffer) => {
      const k = Number(/key-w(\d+)$/.exec(video.toString())![1]);
      return { answers: clefFx.answers[k], inputTokens: 0 };
    },
  };

  // ---- the model: the run's saved answers by call name; any other call (a picture pick) is a failure of the replay ----
  const prompts: ReplayPrompt[] = [];
  const model = {
    ask: async (_edit: unknown, call: { step: string; call: string; prompt: string; accept?: (text: string) => void }) => {
      prompts.push({ step: call.step, call: call.call, prompt: call.prompt });
      const stage = (ANSWER_OF as Record<string, ReplayStage | undefined>)[call.call];
      if (!stage) {
        throw new Error(`replay: the run has no saved answer for the model call ${call.call}`);
      }
      const answer = saved.replayAnswer(stage);
      call.accept?.(answer);
      return answer;
    },
  };

  // ---- Pexels: the video the sim took for each cut clip (the one query that found it answers it) ----
  const videos: { [query: string]: any[] } = {};
  for (const clip of Object.values<any>(brollJson.clips)) {
    const p = clip.pexels;
    videos[p.query] = [{ id: p.id, url: p.url, width: p.width, height: p.height, duration: p.duration, video_files: [{ file_type: 'video/mp4', width: p.width, height: p.height, link: p.link }] }];
  }
  const pexels = { isConfigured: () => true, search: async (query: string) => videos[query] ?? [] };

  // ---- IconScout and the picture cache: both proof runs' pictures are in the seeded cache (no search, no pick) ----
  const store: { [key: string]: any } = {};
  const cache = {
    find: async (keys: string[]) => Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]])),
    addMissing: async (entries: { [key: string]: any }) => {
      for (const [k, v] of Object.entries(entries)) {
        if (!(k in store)) {
          store[k] = v;
        }
      }
    },
    setAsset: async (key: string, asset: any) => {
      store[key] = asset;
    },
  };
  const iconscout = {
    searchItems: async (): Promise<never> => {
      throw new Error('replay: the proof runs\' pictures are all in the seeded cache, no IconScout search is expected');
    },
  };

  const traces: any[] = [];
  const trace = {
    record: async (_id: string, entry: unknown): Promise<void> => {
      traces.push(entry);
    },
  };
  const pictures = new AiVideoEditPicturesService(stages as any, edits as any, cache as any, iconscout as any, model as any, trace as any);
  pictures.retryDelayMs = 0;
  const service = new AiVideoEditFlowService(stages as any, edits as any, {} as any, trace as any, clef as any, model as any, pexels as any, pictures);

  // a task for the phone gets the next id of the edit (as the workflow's `ask`)
  const asked: ReplayOutcome['asked'] = [];
  let tasks = 0;
  const ask = async (task: { kind: any; items: unknown[] }) => {
    const taskId = `task-${++tasks}`;
    await service.askPhone(editId, taskId, task.kind, task.items);
    asked.push({ taskId, kind: task.kind, items: task.items });
    return taskId;
  };

  // ---- the order of the v2.0.0 workflow ----
  // step 1: Clef beside the phone's cuts; the phone sent its window clips
  const windows = clefFx.windows as [number, number][];
  phone('clef-windows', 'clef-1', { source_duration_s: clefFx.dur, windows: windows.map(([t0, t1], k) => ({ t0_s: t0, t1_s: t1, upload_id: `w${k}` })) });
  await service.clefProfile(editId, 'clef-1');

  // the plan request: the phone's cuts.json
  phone('plan-request', 'plan-1', { cuts: cutsJson, trimmed: {} });
  await service.planPrepare(editId, 'plan-1');

  // text, effects and B-roll calls read only the plan inputs: side by side
  await Promise.all([service.planText(editId), service.planEffects(editId), service.planBrollCall(editId)]);

  // B-roll, one clip at a time; the phone cuts it as the run's broll.json says. The variation and the pictures' round 0 run beside it (Q12 b)
  const firstClip = await service.planBroll(editId);
  const cutClips = async () => {
    let next = firstClip;
    while (next.ask) {
      const taskId = await ask(next.ask);
      const item = next.ask.items[0] as { chunk: string; asset_id: string };
      const clip = brollJson.clips[item.chunk];
      phone('broll-results', taskId, {
        task_id: taskId,
        clips: [clip ? { chunk: item.chunk, asset_id: item.asset_id, ok: true, cut: clip.cut, cut_ms: clip.cut_ms } : { chunk: item.chunk, asset_id: item.asset_id, ok: false, why: 'the run did not cut it' }],
      }, { accepted: true });
      next = await service.planBroll(editId, taskId);
    }
  };
  const [, first] = await Promise.all([service.planVariation(editId), service.planPictures(editId, 0), cutClips()]);

  // the pictures: the checks (none when every picture is cached) and the measures, one task at a time
  const trimOf = (asset: string) => Object.values<any>(picturesFx.facts).find((f) => f.asset.id === asset)?.trim;
  let step = first;
  let round = 0;
  let again = true;
  while (again) {
    if (++round > 20) {
      throw new Error('replay: the pictures did not end');
    }
    let answered: string | undefined;
    if (step.ask) {
      answered = await ask(step.ask);
      if (step.ask.kind === 'measure_pictures') {
        phone('picture-measures', answered, {
          task_id: answered,
          assets: (step.ask.items as any[]).map((item) => ({ asset_uuid: item.asset_uuid, lottie: item.lottie, trimmed: trimOf(item.asset_uuid) })),
        }, { accepted: true });
      } else {
        throw new Error(`replay: the run's pictures are cached, the phone was not expected to ${step.ask.kind}`);
      }
    }
    step = await service.planPictures(editId, round, answered);
    again = !!step.ask;
  }

  // the plan, its gates and its answer; the phone's gate result
  await service.planBuild(editId);
  await service.checkGates(editId);
  await service.answerPlan(editId);
  phone('gate-results', 'gate-1', { task_id: 'gate-1', gate: 'check-cuts', ok: true, fails: [] }, { go: 'render' });
  const gate = await service.gateResult(editId, 'gate-1');

  // the sound: the render's length and the voice loudness, the calls, the phone's check of the music openings, the answer
  const savedEnv = process.env.AI_EDIT_SOUNDS_BASE_URL;
  process.env.AI_EDIT_SOUNDS_BASE_URL = SOUNDS_BASE_URL;
  let openings: ReplayOutcome['openings'] = null;
  try {
    phone('sound-request', 'sound-1', { duration_s: soundFx.duration_s, voice_lufs: soundFx.voice_lufs });
    const { ask: openingsAsk } = await service.soundCalls(editId, 'sound-1');
    openings = openingsAsk;
    let opened: string | undefined;
    if (openingsAsk) {
      opened = await ask(openingsAsk);
      phone('music-openings', opened, { task_id: opened, openings: soundFx.openings }, { accepted: true });
    }
    await service.soundAnswer(editId, opened);
  } finally {
    if (savedEnv === undefined) {
      delete process.env.AI_EDIT_SOUNDS_BASE_URL;
    } else {
      process.env.AI_EDIT_SOUNDS_BASE_URL = savedEnv;
    }
  }

  return { run, editId, sessionId, pause: { prompts: pausePrompts, made }, prompts, rows, traces, asked, gate, openings };
};
