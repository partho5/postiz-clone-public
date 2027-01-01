// TS2-02 (ai.video-editing, flow v2): the steps of the v2 workflow. In-memory stage rows, a fake edit repository, a fake service of
// today's steps and a recording trace; needs no database, no Nest and no Temporal.
import { AiVideoEditFlowService, HTML_ANIM_CONCURRENCY, withoutWords } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.flow.service';
import { hashHtml, htmlAnimAssetId } from '@gitroom/nestjs-libraries/ai-video-edit/v2/html-animation/ai.edit.html.animation';
import { MUSE_CHAT_DEFAULT_MODEL, MuseEmptyContentError } from '@gitroom/nestjs-libraries/muse/muse.chat.service';
import { traceRow } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.service';
import { PexelsError } from '@gitroom/nestjs-libraries/ai-video-edit/assets/pexels.client';
import { CLEF_BANK } from '@gitroom/nestjs-libraries/ai-video-edit/v2/data/clef.bank';
import { parseCuts, storedPlanInputs, trimmedInputs } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/ai.edit.plan.inputs';
import { REPLAY_RUNS, loadReplayRun } from '@gitroom/nestjs-libraries/ai-video-edit/v2/replay/ai.edit.replay';
import { answerJson } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/answer';
import { parseOverlays } from '@gitroom/nestjs-libraries/ai-video-edit/v2/text/ai.edit.text';
import * as soundLibraryModule from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/ai.edit.sound.library';
import { libraryAsOf20261202, manifestsAsOf20261202 } from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/__fixtures__/sound-library-as-of';
import { readFileSync } from 'fs';
import { join } from 'path';

jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.stage.repository', () => ({
  AiVideoEditStageRepository: class {},
}));
jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edits.repository', () => ({
  AiVideoEditsRepository: class {},
}));
jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edits.service', () => ({
  AiVideoEditsService: class {},
}));
jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.model.service', () => ({
  AiVideoEditModelService: class {},
}));
jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.pictures.service', () => ({
  AiVideoEditPicturesService: class {},
}));
// the trace service is a stub; its pure `traceRow` is the real one (TSD-06: what a trace row keeps of a payload in `full` and in `meta` mode)
jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.repository', () => ({
  AiVideoEditTraceRepository: class {},
}));
jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.service', () => ({
  ...jest.requireActual('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.service'),
  TraceService: class {},
}));
jest.mock('@gitroom/nestjs-libraries/upload/r2.uploader', () => ({
  readObject: jest.fn(async (key: string) => Buffer.from(`clip of ${key}`)),
}));

const EDIT = 'edit-1';

// The sim's saved Clef answers of the reference run, as the profile in source seconds (TS2-05 fixture).
const profileFixture = JSON.parse(readFileSync(join(__dirname, '../../../ai-video-edit/v2/clef/__fixtures__/profile-reference.json'), 'utf8'));

interface Row {
  editId: string;
  stage: string;
  taskId: string;
  request: any;
  answer?: any;
}

// The valid answers to every window question, as Clef gives them.
const clefAnswers = (noul = 0.2) =>
  Object.fromEntries(CLEF_BANK.questions.map((q) => [q.id, q.type === 'noul' ? { noul } : { score: 1, probabilities: [0, 1, 0, 0] }]));

const build = (
  over: {
    status?: string;
    aiCaptionId?: string | null;
    words?: unknown;
    noSpeech?: boolean;
    clef?: Record<string, unknown>;
    request?: unknown;
    answer?: string | Error;
    level?: string;
    // the id of the edit (default EDIT): the sound seed is made from it (crc32 of the id, Q20)
    id?: string;
    // the model's answer by call name (`effects`, `effects_clef`, ...), instead of one answer for every call
    answerFor?: (call: string) => string | Error;
    // Pexels: the videos by query ('error' = a failed request); `configured` false = no key
    pexels?: { configured?: boolean; videos?: { [query: string]: any[] | 'error' } };
    // optional EditAssetsService stub for `planHtmlAnimations` (null omits the optional constructor arg)
    assets?: { saveHtmlAnimation: jest.Mock } | null;
    // custom `model.ask` implementation when concurrency/async timing needs to be controlled
    askImpl?: (edit: unknown, call: any) => Promise<string>;
  } = {}
) => {
  const rows: Row[] = [];
  const same = (r: Row, e: string, s: string, t: string) => r.editId === e && r.stage === s && r.taskId === t;
  const stages = {
    rows,
    put: jest.fn(async (d: Row) => {
      const at = rows.findIndex((r) => same(r, d.editId, d.stage, d.taskId));
      if (at >= 0) {
        rows[at] = { ...rows[at], ...d };
      } else {
        rows.push(d);
      }
    }),
    find: jest.fn(async (e: string, s: string, t: string) => rows.find((r) => same(r, e, s, t)) ?? null),
  };
  const edit = {
    id: over.id ?? EDIT,
    sessionId: 'session-1',
    organizationId: 'org-1',
    status: over.status ?? 'TRANSCRIBING',
    level: over.level ?? 'heavy',
    aiCaptionId: over.aiCaptionId ?? null,
    language: 'eng',
    request: over.request ?? { activity_map: [], facecam_track: [] },
    words: over.words ?? [
      { i: 0, w: 'Hello', start_ms: 100, end_ms: 400 },
      { i: 1, w: 'world.', start_ms: 450, end_ms: 900 },
    ],
  };
  const edits = {
    getEditById: jest.fn(async (id: string) => (id === edit.id ? edit : null)),
    upload: jest.fn(async (_org: string, id: string) =>
      id === 'other' ? { id, objectKey: 'k', status: 'completed', purpose: 'audio' } : { id, objectKey: `key-${id}`, status: 'completed', purpose: 'edit_proxy' }
    ),
  };
  const clef = {
    isConfigured: jest.fn(() => true),
    askClip: jest.fn(async () => ({ answers: clefAnswers(), inputTokens: 5 })),
    ...over.clef,
  };
  const steps = {
    transcribeEdit: jest.fn(async () => ({ noSpeech: over.noSpeech ?? false })),
    finishEdit: jest.fn(async () => undefined),
    failEdit: jest.fn(async () => undefined),
  };
  const trace = { record: jest.fn(async () => undefined) };
  // the model call: answers `over.answer` (or fails with it), and applies the step's `accept` as the real one does
  const model = {
    ask: jest.fn(async (_edit: unknown, call: { call: string; prompt: string; accept?: (text: string) => void }) => {
      if (over.askImpl) {
        return over.askImpl(_edit, call);
      }
      const answer = over.answerFor ? over.answerFor(call.call) : (over.answer ?? '');
      if (answer instanceof Error) {
        throw answer;
      }
      call.accept?.(answer);
      return answer;
    }),
  };
  const pexels = {
    isConfigured: jest.fn(() => over.pexels?.configured ?? true),
    search: jest.fn(async (query: string) => {
      const found = over.pexels?.videos?.[query];
      if (found === 'error') {
        throw new PexelsError('Pexels request failed (TimeoutError)');
      }
      return found ?? [];
    }),
  };
  // the picture rounds are the pictures service's (its own spec); here only that the step hands over to it
  const pictures = { round: jest.fn(async (_editId: string, _round: number, _answered?: string) => ({ ask: null as null | { kind: string; items: unknown[] } })) };
  const assets =
    over.assets === null
      ? undefined
      : (over.assets ?? {
          saveHtmlAnimation: jest.fn(async (input: { html: string; hash32?: string }) => {
            const hash32 = input.hash32 ?? hashHtml(input.html);
            return {
              assetId: htmlAnimAssetId(hash32),
              url: `https://media.test/ai-edit/assets/canvas-anim/${hash32}.html`,
              key: `ai-edit/assets/canvas-anim/${hash32}.html`,
              bytes: Buffer.byteLength(input.html, 'utf8'),
            };
          }),
        });
  const service = new AiVideoEditFlowService(
    stages as any,
    edits as any,
    steps as any,
    trace as any,
    clef as any,
    model as any,
    pexels as any,
    pictures as any,
    undefined,
    assets as any
  );
  return { service, stages, rows, edit, edits, steps, trace, clef, model, pexels, pictures, assets };
};

const traced = (h: ReturnType<typeof build>) => h.trace.record.mock.calls.map((c: any[]) => c[1]);
// TSD-06: what a trace row keeps of a recorded payload, in `full` mode (the whole redacted JSON) and in `meta` mode (counts only), under the 8 MiB
// cap, read back as the jsonb column gives it (plain JSON)
const ROW_CAP = 8388608;
const fullOf = (payload: unknown): any => JSON.parse(JSON.stringify(traceRow(payload, 'full', ROW_CAP).payload));
const metaOf = (payload: unknown): any => JSON.parse(JSON.stringify(traceRow(payload, 'meta', ROW_CAP).payload));
// the recorded decision row of a step
const decisionOf = (h: ReturnType<typeof build>, step: string, decision: string): any =>
  traced(h).find((t: any) => t.step === step && t.payload?.decision === decision);

describe('ai.video-editing flow v2: workflow steps', () => {
  describe('transcribe', () => {
    it('answers the words in the phone subtitle-file shape when the server transcribed the audio', async () => {
      const h = build();

      await expect(h.service.transcribe(EDIT)).resolves.toEqual({ noSpeech: false });

      expect(h.rows).toHaveLength(1);
      expect(h.rows[0]).toMatchObject({ editId: EDIT, stage: 'words', taskId: '' });
      expect(h.rows[0].answer).toEqual({
        words: [
          { text: 'Hello', startMs: 100, endMs: 400, type: 'word' },
          { text: 'world.', startMs: 450, endMs: 900, type: 'word' },
        ],
        segments: [],
        language: 'eng',
      });
    });

    it('answers no words when a caption was named (the phone has them) or when there was no speech', async () => {
      const caption = build({ aiCaptionId: 'cap-1' });
      await caption.service.transcribe(EDIT);
      expect(caption.rows).toEqual([]);

      const silent = build({ noSpeech: true });
      await expect(silent.service.transcribe(EDIT)).resolves.toEqual({ noSpeech: true });
      expect(silent.rows).toEqual([]);
    });
  });

  describe('markStage', () => {
    it('keeps one progress row that the next stage replaces', async () => {
      const h = build();

      await h.service.markStage(EDIT, 'plan');
      await h.service.markStage(EDIT, 'build');

      expect(h.rows).toHaveLength(1);
      expect(h.rows[0]).toMatchObject({ stage: 'progress', taskId: '', answer: { stage: 'build' } });
    });
  });

  describe('askPhone', () => {
    it('writes a phone_task row without an answer, replaces the same task id, and traces the decision with the items (TSD-06: in meta only their count)', async () => {
      const h = build();

      await h.service.askPhone(EDIT, 'task-1', 'cut_broll', [{ chunk: 'c1' }]);
      await h.service.askPhone(EDIT, 'task-1', 'cut_broll', [{ chunk: 'c1' }, { chunk: 'c2' }]);

      expect(h.rows).toHaveLength(1);
      expect(h.rows[0]).toMatchObject({ stage: 'phone_task', taskId: 'task-1', request: { kind: 'cut_broll', items: [{ chunk: 'c1' }, { chunk: 'c2' }] } });
      expect(h.rows[0].answer).toBeUndefined();
      expect(traced(h)[0]).toMatchObject({ step: 'phone', kind: 'decision', payload: { decision: 'phone_task', task_kind: 'cut_broll', task_id: 'task-1', item_count: 1 } });
      // TSD-06: the items sent ride next to their count in full mode; meta keeps their count only
      expect(fullOf(traced(h)[1].payload).items).toEqual([{ chunk: 'c1' }, { chunk: 'c2' }]);
      expect(metaOf(traced(h)[1].payload)).toMatchObject({ item_count: 2, items: { count: 2 } });
      expect(JSON.stringify(traced(h).map((t: any) => metaOf(t.payload)))).not.toContain('c1');
    });

    it('refuses a kind that no stage answers, without retrying', async () => {
      const h = build();

      await expect(h.service.askPhone(EDIT, 'task-1', 'nope' as any, [])).rejects.toMatchObject({ type: 'ai_edit_unknown_task', nonRetryable: true });
      expect(h.rows).toEqual([]);
    });
  });

  describe('gateResult', () => {
    it('says go when the route answered render, and keeps what the phone reported in the trace', async () => {
      const h = build();
      h.rows.push({ editId: EDIT, stage: 'gate-results', taskId: '', request: { gate: 'check_cuts', ok: true, fails: [] }, answer: { go: 'render' } });

      await expect(h.service.gateResult(EDIT, '')).resolves.toEqual({ go: true });

      expect(traced(h)[0]).toMatchObject({ step: 'gates', payload: { decision: 'render', ok: true, fails: [] } });
    });

    it('keeps the phone\'s whole report in the trace (TSD-06): whole in full mode, counts and sizes in meta', async () => {
      const h = build();
      const report = { gate: 'check_cuts', ok: false, fails: ['cut_1', 'cut_2'], ratio: 0.5, extra: { note: 'a longer text the phone sent' } };
      h.rows.push({ editId: EDIT, stage: 'gate-results', taskId: 't-1', request: report, answer: { go: 'stop' } });

      await h.service.gateResult(EDIT, 't-1');

      expect(fullOf(traced(h)[0].payload).request).toEqual(report);
      const meta = metaOf(traced(h)[0].payload);
      expect(meta.request).toMatchObject({ ok: false, fails: { count: 2 }, ratio: 0.5, extra: { note_chars: report.extra.note.length } });
      expect(JSON.stringify(meta)).not.toContain('a longer text');
    });

    it('says stop when the route answered stop, or when there is no row', async () => {
      const h = build();
      h.rows.push({ editId: EDIT, stage: 'gate-results', taskId: '', request: { gate: 'check_cuts', ok: false, fails: ['cut_1'] }, answer: { go: 'stop' } });

      await expect(h.service.gateResult(EDIT, '')).resolves.toEqual({ go: false });
      expect(traced(h)[0]).toMatchObject({ payload: { decision: 'stop', fails: ['cut_1'] } });
      await expect(h.service.gateResult(EDIT, 'other')).resolves.toEqual({ go: false });
    });
  });

  describe('fail', () => {
    it('writes the error code row, traces it and fails the edit with a refund', async () => {
      const h = build();

      await h.service.fail(EDIT, 'phone_timeout', 'plan', 'A text of ours');

      expect(h.rows).toEqual([{ editId: EDIT, stage: 'error', taskId: '', request: { code: 'phone_timeout' }, answer: { code: 'phone_timeout', message: 'A text of ours' } }]);
      expect(traced(h)[0]).toMatchObject({ step: 'fail', payload: { decision: 'flow_v2_failed', code: 'phone_timeout', stage: 'plan' } });
      expect(h.steps.failEdit).toHaveBeenCalledWith(EDIT, 'A text of ours', true);
    });

    it('writes no error row for an edit that already ended, and still lets the service close it', async () => {
      const h = build({ status: 'READY' });

      await h.service.fail(EDIT, 'stage_failed', 'sound');

      expect(h.rows).toEqual([]);
      expect(h.steps.failEdit).toHaveBeenCalledWith(EDIT, undefined, true);
    });

    it('keeps the code alone in the error row when the failing step wrote no text for the customer', async () => {
      const h = build();

      await h.service.fail(EDIT, 'gate_failed', 'build');

      expect(h.rows).toEqual([{ editId: EDIT, stage: 'error', taskId: '', request: { code: 'gate_failed' }, answer: { code: 'gate_failed' } }]);
    });
  });

  describe('finish', () => {
    it('settles the credits as today and traces whether the render report came', async () => {
      const h = build();

      await h.service.finish(EDIT, false);

      expect(h.steps.finishEdit).toHaveBeenCalledWith(EDIT);
      expect(traced(h)[0]).toMatchObject({ payload: { decision: 'finish', reason_code: 'render_report_missing' } });
    });
  });

  describe('clefProfile', () => {
    const windows = {
      source_duration_s: 15,
      windows: [
        { t0_s: 0, t1_s: 10, upload_id: 'u1' },
        { t0_s: 5, t1_s: 15, upload_id: 'u2' },
      ],
    };
    const withWindows = (h: ReturnType<typeof build>, request: unknown = windows) =>
      h.rows.push({ editId: EDIT, stage: 'clef-windows', taskId: 'task-1', request });
    const profileRow = (h: ReturnType<typeof build>) => h.rows.find((r) => r.stage === 'clef_profile');

    it('asks the sim questions about each window clip with the window state and keeps the profile in SRC seconds', async () => {
      const h = build();
      withWindows(h);

      await h.service.clefProfile(EDIT, 'task-1');

      expect(h.clef.askClip).toHaveBeenCalledTimes(2);
      const calls = h.clef.askClip.mock.calls as any[][];
      expect(calls.map((c) => c[0].toString()).sort()).toEqual(['clip of key-u1', 'clip of key-u2']);
      const states = Object.fromEntries(calls.map((c) => [c[0].toString(), c[1]]));
      expect(states['clip of key-u1']).toEqual({ transcript_with_times_in_clip: ['0.1s Hello', '0.5s world.'] });
      expect(states['clip of key-u2']).toBe('A clip from a talk video.');
      expect(Object.keys(calls[0][2])).toHaveLength(25);
      expect(profileRow(h)).toMatchObject({ taskId: '', request: { task_id: 'task-1' } });
      const profile = profileRow(h)!.answer;
      expect(profile.windows.map((w: any) => w.src_s)).toEqual([
        [0, 10],
        [5, 15],
      ]);
      expect(profile.source_ms).toBe(15000);
      expect(profile.families_on).toContain('mood:calm');
      expect(traced(h).map((t) => `${t.step}:${t.kind}`)).toEqual(['clef_profile:input', 'clef_profile:output', 'clef_profile:decision', 'clef_profile:metric']);
    });

    it('writes the candidates of the peaks on the clef_profile decision row (TSD-05): numbers only, the profile row carries none', async () => {
      const h = build();
      withWindows(h);

      await h.service.clefProfile(EDIT, 'task-1');

      const decision = traced(h).find((t: any) => t.step === 'clef_profile' && t.kind === 'decision' && t.payload?.decision === 'clef_profile');
      const rows = decision.payload.rows;
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r: any) => r.point === 'clef_peak')).toBe(true);
      expect(rows.find((r: any) => r.subject.qid === 'gesture').candidates).toHaveLength(2);
      expect(JSON.stringify(rows)).not.toContain('Hello');
      expect(JSON.stringify(profileRow(h)!.answer)).not.toContain('"point":');
    });

    it('does nothing a second time: a retried activity finds the kept profile', async () => {
      const h = build();
      withWindows(h);
      await h.service.clefProfile(EDIT, 'task-1');

      await h.service.clefProfile(EDIT, 'task-1');

      expect(h.clef.askClip).toHaveBeenCalledTimes(2);
    });

    it('keeps no profile when no window was answered, and says so in the trace; the edit goes on without Clef', async () => {
      const h = build({ clef: { askClip: jest.fn(async () => null) } });
      withWindows(h);

      await expect(h.service.clefProfile(EDIT, 'task-1')).resolves.toBeUndefined();

      expect(profileRow(h)).toBeUndefined();
      expect(traced(h)).toContainEqual(
        expect.objectContaining({ kind: 'decision', payload: expect.objectContaining({ decision: 'clef_off', reason_code: 'no_window_answered' }) })
      );
    });

    it('makes no call when Clef is not set up', async () => {
      const h = build({ clef: { isConfigured: jest.fn(() => false) } });
      withWindows(h);

      await h.service.clefProfile(EDIT, 'task-1');

      expect(h.clef.askClip).not.toHaveBeenCalled();
      expect(profileRow(h)).toBeUndefined();
    });

    it('leaves a clip that is not a completed proxy upload of the edit without an answer', async () => {
      const h = build();
      withWindows(h, { ...windows, windows: [windows.windows[0], { t0_s: 5, t1_s: 15, upload_id: 'other' }] });

      await h.service.clefProfile(EDIT, 'task-1');

      expect(h.clef.askClip).toHaveBeenCalledTimes(1);
      expect(profileRow(h)!.answer.windows[1].answers.gesture).toBeNull();
    });

    it('a video under 6 s has no windows and no profile', async () => {
      const h = build();
      withWindows(h, { source_duration_s: 4, windows: [{ t0_s: 0, t1_s: 4, upload_id: 'u1' }] });

      await h.service.clefProfile(EDIT, 'task-1');

      expect(h.clef.askClip).not.toHaveBeenCalled();
      expect(profileRow(h)).toBeUndefined();
    });

    it('fails without a retry when the stored windows are missing', async () => {
      const h = build();

      await expect(h.service.clefProfile(EDIT, 'task-1')).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_clef_windows_missing' });
    });
  });

  describe('planPrepare', () => {
    // two words (100-400, 450-900) of a 1000 ms source; the cut 80-420 takes the first word out
    const request = {
      video: { duration_ms: 1000, width: 1080, height: 2400, fps: 30, source: 'in_app_recording' },
      activity_map: [{ id: 'a1', type: 'slide_change', start_ms: 300, end_ms: 300, region: { x: 0, y: 0, w: 1, h: 1 }, strength: 1, source: 'event_log' }],
      chapters: [{ start_ms: 600, kind: 'text' }],
      facecam_track: [{ t_ms: 0, cx: 0.5, cy: 0.5, r: 0.3 }, { t_ms: 700, cx: 0.4, cy: 0.5, r: 0.3 }],
    };
    const plan = (h: ReturnType<typeof build>, cuts: unknown = { source_ms: 1000, output_ms: 660, cuts: [{ src_start_ms: 80, src_end_ms: 420 }] }) => {
      h.rows.push({ editId: EDIT, stage: 'plan-request', taskId: '', request: { cuts, trimmed: { words: [] } } });
    };
    const inputsRow = (h: ReturnType<typeof build>) => h.rows.find((r) => r.stage === 'plan_inputs');

    it('keeps the trimmed words and event log in output time, the cuts and no Clef profile when there is none', async () => {
      const h = build({ request });
      plan(h);

      await h.service.planPrepare(EDIT, '');

      expect(inputsRow(h)).toMatchObject({ editId: EDIT, stage: 'plan_inputs', taskId: '' });
      const answer = inputsRow(h)!.answer;
      expect(answer).toMatchObject({ source_ms: 1000, output_ms: 660, cuts: [{ src_start_ms: 80, src_end_ms: 420 }], clef: null });
      expect(answer.sub.words).toEqual([{ text: 'world.', startMs: 110, endMs: 560, type: 'word' }]);
      expect(answer.eventlog.video).toEqual({ duration_ms: 660, width: 1080, height: 2400, source_duration_ms: 1000 });
      expect(answer.eventlog.activity_map[0]).toMatchObject({ id: 'a1', start_ms: 80, end_ms: 80 });
      expect(answer.eventlog.chapters).toEqual([{ start_ms: 260, kind: 'text' }]);
      expect(answer.eventlog.facecam_track.map((f: any) => f.t_ms)).toEqual([0, 360]);
    });

    it('maps the stored Clef profile to output time', async () => {
      const h = build({ request });
      plan(h);
      h.rows.push({ editId: EDIT, stage: 'clef_profile', taskId: '', request: {}, answer: profileFixture.source_profile });

      await h.service.planPrepare(EDIT, '');

      const mapped = inputsRow(h)!.answer.clef;
      expect(mapped.windows.every((w: any) => Array.isArray(w.out_s))).toBe(true);
      expect(mapped.output_ms).toBe(660);
    });

    it('does nothing again for a repeat, and traces counts only (never a word)', async () => {
      const h = build({ request });
      plan(h);

      await h.service.planPrepare(EDIT, '');
      const puts = h.stages.put.mock.calls.length;
      await h.service.planPrepare(EDIT, '');

      expect(h.stages.put.mock.calls.length).toBe(puts);
      expect(traced(h)).toContainEqual(
        expect.objectContaining({
          step: 'plan_request',
          kind: 'decision',
          payload: expect.objectContaining({ decision: 'plan_inputs', cuts: 1, words_in: 2, words_out: 1, clef: false, phone_trimmed_ignored: true }),
        })
      );
      // TSD-06: the trimmed words and event log ride in full mode only; meta keeps counts (never a word)
      expect(JSON.stringify(traced(h).map((t: any) => metaOf(t.payload)))).not.toContain('world');
    });

    it('traces the trimmed words and event log as the plan_inputs row keeps them (TSD-06): whole in full mode, counts in meta', async () => {
      const h = build({ request });
      plan(h);

      await h.service.planPrepare(EDIT, '');

      const payload = decisionOf(h, 'plan_request', 'plan_inputs').payload;
      const stored = JSON.parse(JSON.stringify(inputsRow(h)!.answer));
      const full = fullOf(payload);
      expect(full.words).toEqual(stored.sub.words);
      expect(full.words).toEqual([{ text: 'world.', startMs: 110, endMs: 560, type: 'word' }]);
      expect(full.eventlog).toEqual(stored.eventlog);
      const meta = metaOf(payload);
      expect(meta).toMatchObject({ words_out: 1, words: { count: 1 }, eventlog: { activity_map: { count: 1 }, chapters: { count: 1 }, facecam_track: { count: 2 } } });
      expect(JSON.stringify(meta)).not.toContain('world');
    });

    it('fails without a retry when the request is missing or its cuts are not a cuts.json', async () => {
      await expect(build({ request }).service.planPrepare(EDIT, '')).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_plan_request_missing' });

      const bad = build({ request });
      plan(bad, { source_ms: 1000, cuts: [{ src_start_ms: 'x', src_end_ms: 5 }] });
      await expect(bad.service.planPrepare(EDIT, '')).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_plan_request_invalid' });
      expect(inputsRow(bad)).toBeUndefined();
    });
  });

  describe('planHtmlAnimationDecision', () => {
    const decisionRow = (h: ReturnType<typeof build>) => h.rows.find((r) => r.stage === 'plan_html_animation_decision');
    const gateOnRequest = {
      activity_map: [],
      facecam_track: [],
      switches: { html_animations: true },
      capabilities: { effects: ['html_animation', 'tr_whip'] },
    };
    const withInputs = (h: ReturnType<typeof build>, outputMs = 30_000) => {
      h.rows.push({
        editId: EDIT,
        stage: 'plan_inputs',
        taskId: '',
        request: {},
        answer: {
          source_ms: outputMs,
          output_ms: outputMs,
          cuts: [],
          sub: {
            words: [
              { text: 'First', startMs: 200, endMs: 600, type: 'word' },
              { text: 'Compare', startMs: 4000, endMs: 4500, type: 'word' },
              { text: 'two', startMs: 4600, endMs: 4900, type: 'word' },
              { text: 'paths', startMs: 5000, endMs: 5500, type: 'word' },
            ],
            segments: [],
          },
          eventlog: {
            video: { duration_ms: outputMs, width: 1080, height: 1920 },
            activity_map: [{ start_ms: 12000, end_ms: 14000, type: 'slide_change' }],
            facecam_track: [],
          },
          clef: null,
        },
      });
    };

    it('calls Haiku at medium effort and logs Option B decision slots (kept + dropped)', async () => {
      const h = build({
        level: 'heavy',
        request: gateOnRequest,
        answer: JSON.stringify([
          { time_range: '0.20-3.20s', animation: 'Too early intro graphic' },
          { time_range: '4.00-7.00s', animation: 'Split comparison of two paths' },
          { time_range: '12.50-15.50s', animation: 'Chart overlapping slide change' },
        ]),
      });
      withInputs(h);

      await h.service.planHtmlAnimationDecision(EDIT);

      expect(h.model.ask).toHaveBeenCalledTimes(1);
      expect(h.model.ask.mock.calls[0][1]).toMatchObject({
        step: 'html_animation_decision',
        call: 'html_animation_decision',
        effort: 'medium',
        timeoutMs: 300_000,
        prompt: expect.stringContaining('WORD TIMESTAMPS'),
      });
      expect(h.model.ask.mock.calls[0][1].provider).toBeUndefined();

      const stored = decisionRow(h)!.answer;
      expect(stored.rawCount).toBe(3);
      expect(stored.jobs).toEqual([
        {
          index: 1,
          start: 4,
          end: 7,
          duration_s: 3,
          creative_direction: 'Split comparison of two paths',
          reason: 'html_animation',
        },
      ]);
      expect(stored.slots).toEqual([
        {
          time_range: '0.20-3.20s',
          animation: 'Too early intro graphic',
          start: 0.2,
          end: 3.2,
          duration_s: 3,
          status: 'dropped',
          reason_code: 'first_second_guard',
        },
        {
          time_range: '4.00-7.00s',
          animation: 'Split comparison of two paths',
          start: 4,
          end: 7,
          duration_s: 3,
          status: 'kept',
          reason_code: null,
        },
        {
          time_range: '12.50-15.50s',
          animation: 'Chart overlapping slide change',
          start: 12.5,
          end: 15.5,
          duration_s: 3,
          status: 'dropped',
          reason_code: 'on_activity',
        },
      ]);

      const decision = decisionOf(h, 'html_animation_decision', 'html_animation_decision');
      expect(decision.kind).toBe('decision');
      expect(decision.payload).toMatchObject({
        decision: 'html_animation_decision',
        requested: 3,
        kept: 1,
        dropped: 2,
        slots: stored.slots,
      });

      const empty = build({ level: 'heavy', request: gateOnRequest, answer: '[]' });
      withInputs(empty);
      await empty.service.planHtmlAnimationDecision(EDIT);
      expect(decisionRow(empty)!.answer).toEqual({ jobs: [], slots: [], rawCount: 0 });
      expect(decisionOf(empty, 'html_animation_decision', 'html_animation_decision_none').payload).toMatchObject({
        decision: 'html_animation_decision_none',
        requested: 0,
        kept: 0,
        dropped: 0,
        slots: [],
      });
    });

    it('stores empty decision and traces disabled when gate is off', async () => {
      for (const opts of [
        { level: 'standard', request: gateOnRequest },
        { level: 'heavy', request: { ...gateOnRequest, switches: { html_animations: false } } },
        { level: 'heavy', request: { ...gateOnRequest, capabilities: { effects: ['tr_whip'] } } },
      ]) {
        const off = build(opts);
        await off.service.planHtmlAnimationDecision(EDIT);

        expect(off.model.ask).not.toHaveBeenCalled();
        expect(decisionRow(off)!.answer).toEqual({ jobs: [], slots: [], rawCount: 0 });
        expect(decisionOf(off, 'html_animation_decision', 'html_animation_decision_off').payload).toMatchObject({
          decision: 'html_animation_decision_off',
          reason_code: 'disabled',
          requested: 0,
          kept: 0,
          dropped: 0,
          slots: [],
        });
      }
    });

    it('fails open on model error or invalid JSON without aborting the edit', async () => {
      const rateLimit = Object.assign(new Error('rate limited'), { name: 'RateLimitError' });
      const errH = build({ level: 'heavy', request: gateOnRequest, answer: rateLimit });
      withInputs(errH);

      await expect(errH.service.planHtmlAnimationDecision(EDIT)).resolves.toBeUndefined();
      expect(decisionRow(errH)!.answer).toEqual({ jobs: [], slots: [], rawCount: 0 });
      expect(decisionOf(errH, 'html_animation_decision', 'html_animation_decision_failed').payload).toMatchObject({
        decision: 'html_animation_decision_failed',
        reason_code: 'model_error',
        error_class: 'RateLimitError',
        requested: 0,
        kept: 0,
        dropped: 0,
        slots: [],
      });

      const badH = build({ level: 'heavy', request: gateOnRequest, answer: 'Sorry, not JSON.' });
      withInputs(badH);

      await expect(badH.service.planHtmlAnimationDecision(EDIT)).resolves.toBeUndefined();
      expect(decisionRow(badH)!.answer).toEqual({ jobs: [], slots: [], rawCount: 0 });
      expect(decisionOf(badH, 'html_animation_decision', 'html_animation_decision_failed').payload).toMatchObject({
        decision: 'html_animation_decision_failed',
        reason_code: 'bad_shape',
        error_class: 'AnswerError',
        requested: 0,
        kept: 0,
        dropped: 0,
        slots: [],
      });
    });

    it('is idempotent on repeat and fails without retry when plan_inputs is missing', async () => {
      const h = build({
        level: 'heavy',
        request: gateOnRequest,
        answer: JSON.stringify([{ time_range: '4.00-7.00s', animation: 'Flow diagram' }]),
      });
      withInputs(h);

      await h.service.planHtmlAnimationDecision(EDIT);
      await h.service.planHtmlAnimationDecision(EDIT);

      expect(h.model.ask).toHaveBeenCalledTimes(1);

      const missing = build({ level: 'heavy', request: gateOnRequest });
      await expect(missing.service.planHtmlAnimationDecision(EDIT)).rejects.toMatchObject({
        nonRetryable: true,
        type: 'ai_edit_plan_inputs_missing',
      });
    });
  });

  describe('planText', () => {
    const planFixture = (run: string) => JSON.parse(readFileSync(join(__dirname, `../../../ai-video-edit/v2/plan/__fixtures__/trimmed-${run}.json`), 'utf8'));
    const textFixture = (run: string) => JSON.parse(readFileSync(join(__dirname, `../../../ai-video-edit/v2/text/__fixtures__/text-${run}.json`), 'utf8'));
    const clefFixture = (run: string) => JSON.parse(readFileSync(join(__dirname, `../../../ai-video-edit/v2/clef/__fixtures__/profile-${run}.json`), 'utf8'));
    // the plan inputs the planner keeps for a proof run, as `planPrepare` writes them
    const withInputs = (h: ReturnType<typeof build>, run: string, clef = true) => {
      const f = planFixture(run);
      const cuts = parseCuts(f.cuts);
      const stored = storedPlanInputs(cuts, trimmedInputs(cuts, f.source), clef ? clefFixture(run).source_profile : null);
      h.rows.push({ editId: EDIT, stage: 'plan_inputs', taskId: '', request: {}, answer: JSON.parse(JSON.stringify(stored)) });
    };
    const textRow = (h: ReturnType<typeof build>) => h.rows.find((r) => r.stage === 'plan_text');

    it.each(['reference', 'newest'] as const)('sends the sim\'s prompt for the %s proof run and keeps the overlays of the saved answer', async (run) => {
      const h = build({ answer: loadReplayRun(run).replayAnswer('text') });
      withInputs(h, run);

      await h.service.planText(EDIT);

      expect(h.model.ask).toHaveBeenCalledTimes(1);
      expect(h.model.ask.mock.calls[0][1]).toMatchObject({ step: 'text', call: 'text', prompt: textFixture(run).prompt });
      expect(textRow(h)).toMatchObject({ editId: EDIT, stage: 'plan_text', taskId: '', answer: { overlays: textFixture(run).overlays } });
    });

    it('asks again with the same request when the answer is no usable JSON, and keeps nothing', async () => {
      const h = build({ answer: 'Sorry, no.' });
      withInputs(h, 'newest');

      await expect(h.service.planText(EDIT)).rejects.toBeInstanceOf(Error);

      expect(textRow(h)).toBeUndefined();
      expect(traced(h)).toContainEqual(expect.objectContaining({ step: 'text', kind: 'error', ok: false }));
    });

    it('lets a failed call go on as it came, so the activity is tried again (3 tries) and then the edit fails', async () => {
      const boom = new Error('x');
      boom.name = 'APIConnectionError';
      const h = build({ answer: boom });
      withInputs(h, 'newest');

      await expect(h.service.planText(EDIT)).rejects.toBe(boom);
      await expect(h.service.planText(EDIT)).rejects.toBe(boom);

      expect(h.model.ask).toHaveBeenCalledTimes(2);
      expect(h.model.ask.mock.calls[0][1].prompt).toBe(h.model.ask.mock.calls[1][1].prompt);
      expect(textRow(h)).toBeUndefined();
    });

    it('leaves the mood section out when the switch clef_mood_to_text is off, and makes no call when text_overlays is off', async () => {
      const mood = build({ answer: '{"overlays": []}', request: { switches: { clef_mood_to_text: false } } });
      withInputs(mood, 'newest');
      await mood.service.planText(EDIT);
      expect(mood.model.ask.mock.calls[0][1].prompt).not.toContain('KNOWN MOOD');
      expect(textRow(mood)).toMatchObject({ answer: { overlays: [] } });

      const off = build({ request: { switches: { text_overlays: false } } });
      withInputs(off, 'newest');
      await off.service.planText(EDIT);
      expect(off.model.ask).not.toHaveBeenCalled();
      expect(textRow(off)).toMatchObject({ answer: { overlays: [] } });
      expect(traced(off)).toContainEqual(expect.objectContaining({ step: 'text', payload: expect.objectContaining({ decision: 'text_off' }) }));
    });

    it('does nothing a second time and never puts a word in the trace', async () => {
      const h = build({ answer: loadReplayRun('newest').replayAnswer('text') });
      withInputs(h, 'newest');

      await h.service.planText(EDIT);
      await h.service.planText(EDIT);

      expect(h.model.ask).toHaveBeenCalledTimes(1);
      // TSD-06: the overlays ride in full mode only; meta keeps their count (never a word)
      expect(JSON.stringify(traced(h).map((t: any) => metaOf(t.payload)))).not.toContain(textFixture('newest').overlays[0].overlay_text);
    });

    it('traces the overlays kept next to their count (TSD-06): whole in full mode, a count in meta', async () => {
      const h = build({ answer: loadReplayRun('newest').replayAnswer('text') });
      withInputs(h, 'newest');

      await h.service.planText(EDIT);

      const overlays = textFixture('newest').overlays;
      const payload = decisionOf(h, 'text', 'text_overlays').payload;
      expect(fullOf(payload)).toMatchObject({ overlays: overlays.length, overlays_list: JSON.parse(JSON.stringify(overlays)) });
      expect(metaOf(payload)).toMatchObject({ overlays: overlays.length, overlays_list: { count: overlays.length } });
    });

    it('fails without a retry when the plan inputs are missing', async () => {
      await expect(build().service.planText(EDIT)).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_plan_inputs_missing' });
    });

    it('threads decided htmlAnimationWindows into buildTextPrompt when gate is on', async () => {
      const h = build({
        level: 'heavy',
        request: { switches: { html_animations: true }, capabilities: { effects: ['html_animation'] } },
        answer: '{"overlays": []}',
      });
      withInputs(h, 'newest');
      h.rows.push({
        editId: EDIT,
        stage: 'plan_html_animation_decision',
        taskId: '',
        request: {},
        answer: {
          jobs: [{ index: 0, start: 4, end: 7, duration_s: 3, creative_direction: 'Flow diagram' }],
          slots: [],
          rawCount: 1,
        },
      });

      await h.service.planText(EDIT);

      expect(h.model.ask.mock.calls[0][1].prompt).toContain('4-7');
    });
  });

  describe('planEffects', () => {
    const fixtureAt = (path: string) => JSON.parse(readFileSync(join(__dirname, `../../../ai-video-edit/v2/${path}`), 'utf8'));
    const effectsFixture = (run: string) => fixtureAt(`effects/__fixtures__/effects-${run}.json`);
    // the plan inputs the planner keeps for a proof run (with the run's cuts and, for the reference, the chapters the sim read from its fixture)
    const withInputs = (h: ReturnType<typeof build>, run: string, clef = true) => {
      const f = fixtureAt(`plan/__fixtures__/trimmed-${run}.json`);
      const fx = effectsFixture(run);
      const cuts = parseCuts({ ...f.cuts, cuts: fx.cuts });
      const made = trimmedInputs(cuts, f.source);
      if (fx.chapters && !made.eventlog.chapters) {
        made.eventlog.chapters = fx.chapters;
      }
      const stored = storedPlanInputs(cuts, made, clef ? fixtureAt(`clef/__fixtures__/profile-${run}.json`).source_profile : null);
      h.rows.push({ editId: EDIT, stage: 'plan_inputs', taskId: '', request: {}, answer: JSON.parse(JSON.stringify(stored)) });
    };
    const answersOf = (run: 'reference' | 'newest') => (call: string) => loadReplayRun(run).replayAnswer(call === 'effects' ? 'effects-plain' : 'effects-clef');
    const effectsRow = (h: ReturnType<typeof build>) => h.rows.find((r) => r.stage === 'plan_effects');

    it.each(['reference', 'newest'] as const)('sends the sim\'s two prompts for the %s proof run and keeps the merged effects of the saved answers', async (run) => {
      const f = effectsFixture(run);
      const h = build({ answerFor: answersOf(run) });
      withInputs(h, run);

      await h.service.planEffects(EDIT);

      const calls = h.model.ask.mock.calls.map((c: any[]) => c[1]);
      expect(calls.map((c: any) => [c.step, c.call, c.prompt])).toEqual([
        ['effects', 'effects', f.prompt],
        ['effects', 'effects_clef', f.clef_prompt],
      ]);
      expect(effectsRow(h)).toMatchObject({ editId: EDIT, stage: 'plan_effects', taskId: '' });
      expect(effectsRow(h)!.answer).toEqual({ effects: f.merged, clef_merge: f.merge_info, problems: f.check_merged });
      expect(traced(h)).toContainEqual(
        expect.objectContaining({ step: 'effects', kind: 'decision', payload: expect.objectContaining({ decision: 'effects', clef_call: 'merged', effects: f.merged.length }) })
      );
    });

    it('makes the single call without a Clef profile', async () => {
      const f = effectsFixture('newest');
      const h = build({ answerFor: answersOf('newest') });
      withInputs(h, 'newest', false);

      await h.service.planEffects(EDIT);

      expect(h.model.ask).toHaveBeenCalledTimes(1);
      expect(h.model.ask.mock.calls[0][1].prompt).toBe(f.prompt);
      expect(effectsRow(h)!.answer).toEqual({ effects: f.plain, clef_merge: null, problems: f.check_plain });
      expect(traced(h)).toContainEqual(expect.objectContaining({ payload: expect.objectContaining({ decision: 'effects', clef_call: 'none' }) }));
    });

    it('keeps the plain answer when the Clef call fails or answers no JSON of the shape', async () => {
      const f = effectsFixture('reference');
      for (const [bad, clefCall] of [[new Error('clef down'), 'failed'], ['Sorry, no.', 'bad_shape']] as const) {
        const h = build({ answerFor: (call) => (call === 'effects' ? answersOf('reference')(call) : bad) });
        withInputs(h, 'reference');

        await h.service.planEffects(EDIT);

        expect(effectsRow(h)!.answer).toEqual({ effects: f.plain, clef_merge: null, problems: f.check_plain });
        expect(traced(h)).toContainEqual(expect.objectContaining({ payload: expect.objectContaining({ decision: 'effects', clef_call: clefCall }) }));
      }
    });

    it('asks again with the same request when the plain answer is no usable JSON or the call fails, and keeps nothing', async () => {
      const bad = build({ answerFor: () => 'Sorry, no.' });
      withInputs(bad, 'newest');
      await expect(bad.service.planEffects(EDIT)).rejects.toBeInstanceOf(Error);
      expect(effectsRow(bad)).toBeUndefined();
      expect(traced(bad)).toContainEqual(expect.objectContaining({ step: 'effects', kind: 'error', ok: false }));

      const boom = new Error('x');
      boom.name = 'APIConnectionError';
      const down = build({ answerFor: (call) => (call === 'effects' ? boom : 'ignored') });
      withInputs(down, 'newest');
      await expect(down.service.planEffects(EDIT)).rejects.toBe(boom);
      await expect(down.service.planEffects(EDIT)).rejects.toBe(boom);
      expect(down.model.ask.mock.calls.filter((c: any[]) => c[1].call === 'effects')).toHaveLength(2);
      expect(effectsRow(down)).toBeUndefined();
    });

    it('has no picture parts at Basic and drops a picture the model names anyway', async () => {
      const answer = JSON.stringify({
        effects: [
          { script_reference: 'x', effect_id: 'icon', anchor: 'x', start: 5, end: 6, visual: 'a thing' },
          { script_reference: 'x', effect_id: 'tr_whip', anchor: 'x', start: 9, end: 9.2, visual: null },
        ],
      });
      const h = build({ level: 'basic', answer });
      withInputs(h, 'newest', false);

      await h.service.planEffects(EDIT);

      expect(h.model.ask).toHaveBeenCalledTimes(1);
      expect(h.model.ask.mock.calls[0][1].prompt).not.toContain('PICTURES (');
      expect(h.model.ask.mock.calls[0][1].prompt).toContain('No stretch longer than 8 s may pass');
      expect((effectsRow(h)!.answer as any).effects.map((e: any) => e.effect_id)).toEqual(['tr_whip']);
      expect(traced(h)).toContainEqual(expect.objectContaining({ payload: expect.objectContaining({ decision: 'effects', pictures_dropped: 1 }) }));
    });

    it('does nothing a second time and never puts a word in the trace', async () => {
      const f = effectsFixture('reference');
      const h = build({ answerFor: answersOf('reference') });
      withInputs(h, 'reference');

      await h.service.planEffects(EDIT);
      await h.service.planEffects(EDIT);

      expect(h.model.ask).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(traced(h))).not.toContain(f.plain[0].script_reference);
      expect(JSON.stringify(traced(h))).not.toContain(f.plain[0].reason);
    });

    it('traces the effects kept, the Clef merge and the plain answer next to their counts (TSD-06), without their spoken text; meta keeps counts', async () => {
      const f = effectsFixture('reference');
      const h = build({ answerFor: answersOf('reference') });
      withInputs(h, 'reference');

      await h.service.planEffects(EDIT);

      const payload = decisionOf(h, 'effects', 'effects').payload;
      const full = fullOf(payload);
      expect(full.effects_list).toEqual(JSON.parse(JSON.stringify(withoutWords(f.merged))));
      expect(full.plain_list).toEqual(JSON.parse(JSON.stringify(withoutWords(f.plain))));
      expect(full.clef_merge).toEqual(f.merge_info);
      // every field but the spoken text stays: the id, the times, the visual
      expect(full.effects_list.map((e: any) => [e.effect_id, e.start, e.end])).toEqual(f.merged.map((e: any) => [e.effect_id, e.start, e.end]));
      for (const e of [...full.effects_list, ...full.plain_list]) {
        expect(e.script_reference).toBeUndefined();
        expect(e.anchor).toBeUndefined();
        expect(e.reason).toBeUndefined();
      }
      expect(full).toMatchObject({ effects: f.merged.length, plain: f.plain.length, added: f.merge_info.added.length, skipped: f.merge_info.skipped.length });
      const meta = metaOf(payload);
      expect(meta).toMatchObject({
        effects: f.merged.length,
        effects_list: { count: f.merged.length },
        plain_list: { count: f.plain.length },
        clef_merge: { added: { count: f.merge_info.added.length }, skipped: { count: f.merge_info.skipped.length } },
      });
      // the stage row the variation reads is as before
      expect(effectsRow(h)!.answer).toEqual({ effects: f.merged, clef_merge: f.merge_info, problems: f.check_merged });
    });

    it('withoutWords strips creative_direction alongside script_reference, anchor, and reason', () => {
      const stripped = withoutWords([
        {
          effect_id: 'html_animation',
          start: 4,
          end: 7,
          duration_s: 3,
          script_reference: 's1 [4-7]: Put your phone away.',
          anchor: 'phone away',
          reason: 'illustrates bedtime habit',
          creative_direction: 'A person places their phone on a nightstand.',
        },
      ]);
      expect(stripped).toEqual([{ effect_id: 'html_animation', start: 4, end: 7, duration_s: 3 }]);
    });

    it('threads decided htmlAnimationWindows into planEffects, strips creative_direction from traces, and drops stray html_animation', async () => {
      const secretDirection = 'Unique bedtime scene marker';
      const answer = JSON.stringify({
        effects: [
          {
            script_reference: 'x',
            effect_id: 'html_animation',
            anchor: 'x',
            start: 4,
            end: 5.5,
            duration_s: 1.5,
            creative_direction: secretDirection,
            reason: 'illustrates habit',
          },
          { script_reference: 'x', effect_id: 'tr_whip', anchor: 'x', start: 9, end: 9.2, visual: null },
        ],
      });

      const on = build({
        level: 'heavy',
        request: { activity_map: [], facecam_track: [], switches: { html_animations: true }, capabilities: { effects: ['html_animation', 'tr_whip'] } },
        answer,
      });
      withInputs(on, 'newest', false);
      on.rows.push({
        editId: EDIT,
        stage: 'plan_html_animation_decision',
        taskId: '',
        request: {},
        answer: {
          jobs: [{ index: 0, start: 4, end: 6, duration_s: 2, creative_direction: secretDirection }],
          slots: [],
          rawCount: 1,
        },
      });
      await on.service.planEffects(EDIT);
      const sentPrompt = on.model.ask.mock.calls[0][1].prompt as string;
      expect(sentPrompt).not.toContain('HTML CANVAS ANIMATIONS');
      expect(sentPrompt).toContain('- 4-6 s: html animation');
      expect(sentPrompt).toContain('- no picture: 4.0-6.0 s');
      const onEffects = (effectsRow(on)!.answer as any).effects;
      expect(onEffects.map((e: any) => e.effect_id)).toEqual(['tr_whip']);
      const onCandidates = traced(on).find((t: any) => t.payload?.decision === 'candidates')?.payload?.rows ?? [];
      expect(onCandidates.some((r: any) => r.candidates?.[0]?.reason === 'html_animation_disabled')).toBe(true);
      expect(JSON.stringify(traced(on))).not.toContain(secretDirection);

      const off = build({
        level: 'heavy',
        request: { activity_map: [], facecam_track: [], switches: { html_animations: false }, capabilities: { effects: ['html_animation', 'tr_whip'] } },
        answer,
      });
      withInputs(off, 'newest', false);
      await off.service.planEffects(EDIT);
      expect(off.model.ask.mock.calls[0][1].prompt).not.toContain('HTML CANVAS ANIMATIONS');
      expect(off.model.ask.mock.calls[0][1].prompt).not.toContain('html animation');
      expect((effectsRow(off)!.answer as any).effects.map((e: any) => e.effect_id)).toEqual(['tr_whip']);
      expect(traced(off)).toContainEqual(expect.objectContaining({ payload: expect.objectContaining({ decision: 'effects', pictures_dropped: 0 }) }));
      const offCandidates = traced(off).find((t: any) => t.payload?.decision === 'candidates')?.payload?.rows ?? [];
      expect(offCandidates.some((r: any) => r.candidates?.[0]?.reason === 'html_animation_disabled')).toBe(true);
      expect(JSON.stringify(traced(off))).not.toContain(secretDirection);
    });

    it('filters non-facecam plain effects overlapping decided htmlAnimationWindows before saving plan_effects', async () => {
      const answer = JSON.stringify({
        effects: [
          { script_reference: 'x', effect_id: 'tr_whip', anchor: 'x', start: 4.5, end: 4.7, visual: null },
          { script_reference: 'x', effect_id: 'v_push_in', anchor: 'x', start: 5.0, end: 7.0, visual: null },
          { script_reference: 'x', effect_id: 'f_step_aside', anchor: 'x', start: 4.2, end: 5.8, visual: null },
          { script_reference: 'x', effect_id: 'tr_flash_cut', anchor: 'x', start: 9.0, end: 9.2, visual: null },
        ],
      });
      const h = build({
        level: 'heavy',
        request: {
          activity_map: [],
          facecam_track: [],
          switches: { html_animations: true },
          capabilities: { effects: ['html_animation', 'tr_whip', 'v_push_in', 'f_step_aside', 'tr_flash_cut'] },
        },
        answer,
      });
      withInputs(h, 'newest', false);
      h.rows.push({
        editId: EDIT,
        stage: 'plan_html_animation_decision',
        taskId: '',
        request: {},
        answer: {
          jobs: [{ index: 0, start: 4, end: 6, duration_s: 2, creative_direction: 'Visual demo' }],
          slots: [],
          rawCount: 1,
        },
      });

      await h.service.planEffects(EDIT);

      const savedEffects = (effectsRow(h)!.answer as any).effects;
      expect(savedEffects.map((e: any) => e.effect_id)).toEqual(['f_step_aside', 'tr_flash_cut']);
      const candidates = traced(h).find((t: any) => t.payload?.decision === 'candidates')?.payload?.rows ?? [];
      expect(
        candidates.filter((r: any) => r.candidates?.[0]?.reason === 'on_activity' && r.candidates?.[0]?.detail?.activity === 'html animation')
      ).toHaveLength(2);
    });

    it('preserves sanitized html_animation items when plan_html_animation_decision is absent (v2.0.2 in-flight compatibility)', async () => {
      const secretDirection = 'In-flight v2.0.2 chart';
      const answer = JSON.stringify({
        effects: [
          {
            script_reference: 'x',
            effect_id: 'html_animation',
            anchor: 'x',
            start: 4,
            end: 7,
            duration_s: 3,
            creative_direction: secretDirection,
            reason: 'chart',
          },
          { script_reference: 'x', effect_id: 'tr_whip', anchor: 'x', start: 9, end: 9.2, visual: null },
        ],
      });
      const h = build({
        level: 'heavy',
        request: { activity_map: [], facecam_track: [], switches: { html_animations: true }, capabilities: { effects: ['html_animation', 'tr_whip'] } },
        answer,
      });
      withInputs(h, 'newest', false);

      await h.service.planEffects(EDIT);

      const savedEffects = (effectsRow(h)!.answer as any).effects;
      expect(savedEffects.map((e: any) => e.effect_id)).toEqual(['html_animation', 'tr_whip']);
      expect(savedEffects[0]).toMatchObject({ effect_id: 'html_animation', start: 4, end: 7, duration_s: 3 });
      expect(JSON.stringify(traced(h))).not.toContain(secretDirection);
    });

    it('traces the candidates of the merge and the check (TSD-04): one row per Clef item and per problem; the stage row carries none', async () => {
      const f = effectsFixture('reference');
      const h = build({ answerFor: answersOf('reference') });
      withInputs(h, 'reference');

      await h.service.planEffects(EDIT);

      const candidates = traced(h).filter((t: any) => t.step === 'effects' && t.kind === 'decision' && t.payload?.decision === 'candidates');
      expect(candidates).toHaveLength(1);
      const rows = candidates[0].payload.rows;
      expect(rows.filter((r: any) => r.point === 'effect_merge' && r.picked !== null)).toHaveLength(f.merge_info.added.length);
      expect(rows.filter((r: any) => r.point === 'effect_check').map((r: any) => r.note)).toEqual(f.check_merged);
      // the stage row the variation reads is as before
      expect(effectsRow(h)!.answer).toEqual({ effects: f.merged, clef_merge: f.merge_info, problems: f.check_merged });
      expect(JSON.stringify(effectsRow(h)!.answer)).not.toContain('"point":');
    });

    it('fails without a retry when the plan inputs are missing or the level is not known', async () => {
      await expect(build().service.planEffects(EDIT)).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_plan_inputs_missing' });

      const odd = build({ level: 'gold' });
      withInputs(odd, 'newest');
      await expect(odd.service.planEffects(EDIT)).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_level_unknown' });
      expect(odd.model.ask).not.toHaveBeenCalled();
    });
  });

  describe('planBrollCall and planBroll', () => {
    const fixtureAt = (path: string) => JSON.parse(readFileSync(join(__dirname, `../../../ai-video-edit/v2/${path}`), 'utf8'));
    const brollFixture = (run: string) => fixtureAt(`broll/__fixtures__/broll-${run}.json`);
    // the plan inputs the planner keeps for a proof run (the run's cuts and, for the reference, the chapters the sim read from its fixture)
    const withInputs = (h: ReturnType<typeof build>, run: string, outputMs?: number) => {
      const f = fixtureAt(`plan/__fixtures__/trimmed-${run}.json`);
      const fx = fixtureAt(`effects/__fixtures__/effects-${run}.json`);
      const cuts = parseCuts({ ...f.cuts, cuts: fx.cuts });
      const made = trimmedInputs(cuts, f.source);
      if (fx.chapters && !made.eventlog.chapters) {
        made.eventlog.chapters = fx.chapters;
      }
      const stored = storedPlanInputs(cuts, made, null);
      h.rows.push({ editId: EDIT, stage: 'plan_inputs', taskId: '', request: {}, answer: { ...JSON.parse(JSON.stringify(stored)), ...(outputMs ? { output_ms: outputMs } : {}) } });
    };
    const brollRow = (h: ReturnType<typeof build>) => h.rows.find((r) => r.stage === 'plan_broll');
    // a Pexels video as the search answers it, with one 1080 x 1920 mp4
    const video = (id: number, duration = 20, extra: object = {}) => ({
      id,
      url: `https://www.pexels.com/video/${id}/`,
      width: 1080,
      height: 1920,
      duration,
      video_files: [{ file_type: 'video/mp4', width: 1080, height: 1920, link: `https://videos.pexels.com/${id}.mp4` }],
      ...extra,
    });
    const cutOf = (chunk: string, cutMs: number, over: object = {}) => ({ chunk, asset_id: 'broll_1', ok: true, cut: { start: 1, take: 2.3, speed: 1, loop: false }, cut_ms: cutMs, ...over });
    const answered = (h: ReturnType<typeof build>, taskId: string, clips: object[]) =>
      h.rows.push({ editId: EDIT, stage: 'broll-results', taskId, request: { task_id: taskId, clips }, answer: { accepted: true } });

    describe('planBrollCall', () => {
      it.each(['reference', 'newest'] as const)('sends the sim\'s prompt for the %s proof run and keeps the choices of the saved answer', async (run) => {
        const f = brollFixture(run);
        const h = build({ answer: loadReplayRun(run).replayAnswer('broll') });
        withInputs(h, run);

        await h.service.planBrollCall(EDIT);

        expect(h.model.ask.mock.calls.map((c: any[]) => [c[1].step, c[1].call, c[1].prompt])).toEqual([['broll', 'broll', f.prompt]]);
        expect(brollRow(h)).toMatchObject({ editId: EDIT, stage: 'plan_broll', taskId: '' });
        expect(brollRow(h)!.answer).toMatchObject({ output_ms: f.dur_ms, max: f.max, chunks: f.scored, choices: f.choices, rejected: f.rejected, clips: {}, used: [], next: 0, pending: null });
        expect(traced(h)).toContainEqual(
          expect.objectContaining({ step: 'broll', kind: 'decision', payload: expect.objectContaining({ decision: 'broll_choices', choices: f.choices.length }) })
        );
      });

      it('keeps no choice, asks no model and goes on when Pexels has no key', async () => {
        const h = build({ pexels: { configured: false } });
        withInputs(h, 'reference');

        await expect(h.service.planBrollCall(EDIT)).resolves.toBeUndefined();

        expect(h.model.ask).not.toHaveBeenCalled();
        expect(brollRow(h)!.answer).toMatchObject({ choices: [], pending: null });
        expect(traced(h)).toContainEqual(expect.objectContaining({ payload: expect.objectContaining({ decision: 'broll_off', reason_code: 'not_configured' }) }));
      });

      it('makes no call for a video with no middle to put a clip in', async () => {
        const h = build();
        withInputs(h, 'reference', 8000);

        await h.service.planBrollCall(EDIT);

        expect(h.model.ask).not.toHaveBeenCalled();
        expect(brollRow(h)!.answer).toMatchObject({ choices: [], chunks: [] });
        expect(brollRow(h)!.answer.log[0]).toContain('no chunks, no model call');
      });

      it('never stops the edit when the call fails: no B-roll, the reason class in the trace', async () => {
        const h = build({ answer: new TypeError('x') });
        withInputs(h, 'reference');

        await expect(h.service.planBrollCall(EDIT)).resolves.toBeUndefined();

        expect(brollRow(h)!.answer).toMatchObject({ choices: [] });
        expect(traced(h)).toContainEqual(
          expect.objectContaining({ payload: expect.objectContaining({ decision: 'broll_off', reason_code: 'model_call_failed', error_class: 'TypeError' }) })
        );
      });

      it('reads an answer with no JSON as no choice, as the sim does, and does not ask again', async () => {
        const h = build({ answer: 'Sorry, I cannot.' });
        withInputs(h, 'reference');

        await h.service.planBrollCall(EDIT);

        expect(h.model.ask).toHaveBeenCalledTimes(1);
        expect(brollRow(h)!.answer).toMatchObject({ choices: [] });
      });

      it('does nothing a second time, and fails without a retry when the plan inputs are missing', async () => {
        const h = build({ answer: loadReplayRun('reference').replayAnswer('broll') });
        withInputs(h, 'reference');
        await h.service.planBrollCall(EDIT);

        await h.service.planBrollCall(EDIT);

        expect(h.model.ask).toHaveBeenCalledTimes(1);
        await expect(build().service.planBrollCall(EDIT)).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_plan_inputs_missing' });
      });

      it('excludes candidate chunks overlapping plan_effects html_animation windows when the gate is ON', async () => {
        const f = brollFixture('reference');
        const target = f.chunks[1];
        const secretDirection = 'SECRET_CREATIVE_DIRECTION_DO_NOT_TRACE';
        const h = build({
          level: 'heavy',
          request: { activity_map: [], facecam_track: [], capabilities: { effects: ['html_animation'] } },
          answer: '{"chunks": [], "choices": []}',
        });
        withInputs(h, 'reference');
        h.rows.push({
          editId: EDIT,
          stage: 'plan_effects',
          taskId: '',
          request: {},
          answer: {
            effects: [
              {
                effect_id: 'html_animation',
                start: (target.start_ms + 500) / 1000,
                end: (target.start_ms + 3000) / 1000,
                duration_s: 2.5,
                creative_direction: secretDirection,
              },
            ],
          },
        });

        await h.service.planBrollCall(EDIT);

        expect(h.model.ask).toHaveBeenCalledTimes(1);
        const sentPrompt = h.model.ask.mock.calls[0][1].prompt as string;
        expect(sentPrompt).not.toContain(`\n${target.id} [`);
        expect(sentPrompt).toContain(`\n${f.chunks[0].id} [`);
        expect(sentPrompt).not.toContain(secretDirection);
        expect(brollRow(h)!.answer.chunks.map((c: any) => c.id)).toEqual(
          f.chunks.filter((c: any) => c.id !== target.id).map((c: any) => c.id)
        );
        expect(traced(h)).toContainEqual(
          expect.objectContaining({
            step: 'broll',
            kind: 'decision',
            payload: expect.objectContaining({ decision: 'broll_choices', html_animation_excluded_count: 1 }),
          })
        );
        expect(JSON.stringify(traced(h))).not.toContain(secretDirection);
      });

      it('ignores plan_effects html_animation items when the gate is OFF and skips reading plan_effects', async () => {
        const f = brollFixture('reference');
        const target = f.chunks[1];
        const h = build({
          level: 'heavy',
          request: { activity_map: [], facecam_track: [], switches: { html_animations: false }, capabilities: { effects: ['html_animation'] } },
          answer: loadReplayRun('reference').replayAnswer('broll'),
        });
        withInputs(h, 'reference');
        h.rows.push({
          editId: EDIT,
          stage: 'plan_effects',
          taskId: '',
          request: {},
          answer: {
            effects: [
              {
                effect_id: 'html_animation',
                start: (target.start_ms + 500) / 1000,
                end: (target.start_ms + 3000) / 1000,
                duration_s: 2.5,
                creative_direction: 'bar chart',
              },
            ],
          },
        });

        await h.service.planBrollCall(EDIT);

        expect(h.stages.find.mock.calls.some((c: any[]) => c[1] === 'plan_effects')).toBe(false);
        expect(h.model.ask.mock.calls[0][1].prompt).toBe(f.prompt);
        expect(brollRow(h)!.answer.chunks.map((c: any) => c.id)).toEqual(f.chunks.map((c: any) => c.id));
      });

      it('keeps all chunks when the gate is ON but plan_effects is absent', async () => {
        const f = brollFixture('reference');
        const h = build({
          level: 'heavy',
          request: { activity_map: [], facecam_track: [], capabilities: { effects: ['html_animation'] } },
          answer: loadReplayRun('reference').replayAnswer('broll'),
        });
        withInputs(h, 'reference');

        await h.service.planBrollCall(EDIT);

        expect(h.model.ask.mock.calls[0][1].prompt).toBe(f.prompt);
        expect(brollRow(h)!.answer.chunks.map((c: any) => c.id)).toEqual(f.chunks.map((c: any) => c.id));
      });

      it('skips the model call with excluded_by_html_animation when every candidate chunk overlaps html_animation', async () => {
        const f = brollFixture('reference');
        const h = build({
          level: 'heavy',
          request: { activity_map: [], facecam_track: [], capabilities: { effects: ['html_animation'] } },
        });
        withInputs(h, 'reference');
        h.rows.push({
          editId: EDIT,
          stage: 'plan_effects',
          taskId: '',
          request: {},
          answer: {
            effects: f.chunks.map((c: any, idx: number) => ({
              effect_id: 'html_animation',
              start: (c.start_ms + 100) / 1000,
              end: (c.start_ms + 2100) / 1000,
              duration_s: 2,
              creative_direction: `anim ${idx}`,
            })),
          },
        });

        await h.service.planBrollCall(EDIT);

        expect(h.model.ask).not.toHaveBeenCalled();
        expect(brollRow(h)!.answer).toMatchObject({ chunks: [], choices: [] });
        expect(traced(h)).toContainEqual(
          expect.objectContaining({
            step: 'broll',
            kind: 'decision',
            payload: expect.objectContaining({
              decision: 'broll_none',
              reason_code: 'excluded_by_html_animation',
              html_animation_excluded_count: f.chunks.length,
            }),
          })
        );
      });

      it('excludes candidate chunks overlapping plan_html_animation_decision without reading plan_effects', async () => {
        const f = brollFixture('reference');
        const target = f.chunks[1];
        const secretDirection = 'SECRET_DECISION_DIRECTION_DO_NOT_TRACE';
        const h = build({
          level: 'heavy',
          request: { activity_map: [], facecam_track: [], capabilities: { effects: ['html_animation'] } },
          answer: '{"chunks": [], "choices": []}',
        });
        withInputs(h, 'reference');
        h.rows.push({
          editId: EDIT,
          stage: 'plan_html_animation_decision',
          taskId: '',
          request: {},
          answer: {
            jobs: [
              {
                index: 0,
                start: (target.start_ms + 500) / 1000,
                end: (target.start_ms + 3000) / 1000,
                duration_s: 2.5,
                creative_direction: secretDirection,
              },
            ],
            slots: [],
            rawCount: 1,
          },
        });

        await h.service.planBrollCall(EDIT);

        expect(h.stages.find.mock.calls.some((c: any[]) => c[1] === 'plan_effects')).toBe(false);
        const sentPrompt = h.model.ask.mock.calls[0][1].prompt as string;
        expect(sentPrompt).not.toContain(`\n${target.id} [`);
        expect(sentPrompt).toContain(`\n${f.chunks[0].id} [`);
        expect(sentPrompt).not.toContain(secretDirection);
        expect(brollRow(h)!.answer.chunks.map((c: any) => c.id)).toEqual(
          f.chunks.filter((c: any) => c.id !== target.id).map((c: any) => c.id)
        );
        expect(traced(h)).toContainEqual(
          expect.objectContaining({
            step: 'broll',
            kind: 'decision',
            payload: expect.objectContaining({ decision: 'broll_choices', html_animation_excluded_count: 1 }),
          })
        );
      });
    });

    describe('planBroll', () => {
      const f = brollFixture('reference');
      const [first, second] = f.choices;
      // each chunk's `show` finds the video the sim took; the second chunk also lists the first clip's video before its own (it is used)
      const pexels = {
        videos: {
          [first.show]: [video(f.clips[first.chunk].pexels.id, f.clips[first.chunk].pexels.duration)],
          [second.show]: [video(f.clips[first.chunk].pexels.id), video(f.clips[second.chunk].pexels.id, f.clips[second.chunk].pexels.duration)],
        },
      };
      const prepared = async (extra: Parameters<typeof build>[0] = {}) => {
        const h = build({ answer: loadReplayRun('reference').replayAnswer('broll'), pexels, ...extra });
        withInputs(h, 'reference');
        await h.service.planBrollCall(EDIT);
        return h;
      };

      it('picks the first choice\'s clip and asks for it as one cut_broll item; a repeat of the step asks for the same clip without a second search', async () => {
        const h = await prepared();

        const ask = await h.service.planBroll(EDIT);

        const saved = f.clips[first.chunk];
        expect(ask).toEqual({
          ask: {
            kind: 'cut_broll',
            items: [
              { chunk: first.chunk, n: 1, asset_id: 'broll_1', pexels_id: saved.pexels.id, link: `https://videos.pexels.com/${saved.pexels.id}.mp4`, width: 1080, height: 1920, pexels_duration_s: saved.pexels.duration, cut_ms: saved.cut_ms },
            ],
          },
        });
        expect(h.pexels.search).toHaveBeenCalledTimes(1);
        expect(h.pexels.search).toHaveBeenCalledWith(first.show);
        expect(brollRow(h)!.answer).toMatchObject({ next: 1, used: [], pending: { chunk: first.chunk } });

        await expect(h.service.planBroll(EDIT)).resolves.toEqual(ask);
        expect(h.pexels.search).toHaveBeenCalledTimes(1);
      });

      it('adds the Pexels id to `used` only when the clip was cut (Q11): the next search skips it, a failed cut frees the id', async () => {
        const h = await prepared();
        await h.service.planBroll(EDIT);
        answered(h, 'task-1', [cutOf(first.chunk, f.clips[first.chunk].cut_ms)]);

        const next = await h.service.planBroll(EDIT, 'task-1');

        const saved2 = f.clips[second.chunk];
        expect(next.ask!.items).toEqual([expect.objectContaining({ chunk: second.chunk, n: 2, asset_id: 'broll_2', pexels_id: saved2.pexels.id, cut_ms: saved2.cut_ms })]);
        expect(brollRow(h)!.answer).toMatchObject({ used: [f.clips[first.chunk].pexels.id], clips: { [first.chunk]: { n: 1, asset_id: 'broll_1', cut_ms: f.clips[first.chunk].cut_ms } } });
        expect(brollRow(h)!.answer.log.join('\n')).toContain(`skip ${f.clips[first.chunk].pexels.id}: already used in this video`);

        // the second clip failed on the phone: no clip, the id stays free, nothing is left to ask
        answered(h, 'task-2', [{ chunk: second.chunk, asset_id: 'broll_2', ok: false, why: 'too_short' }]);
        await expect(h.service.planBroll(EDIT, 'task-2')).resolves.toEqual({ ask: null });
        expect(brollRow(h)!.answer).toMatchObject({
          used: [f.clips[first.chunk].pexels.id],
          pending: null,
          skipped: [{ chunk: second.chunk, show: second.show, why: 'too_short' }],
          answered: ['task-1', 'task-2'],
        });
        expect(Object.keys(brollRow(h)!.answer.clips)).toEqual([first.chunk]);
      });

      it('traces the candidates of each round trip (TSD-05): every Pexels result, the settle and the skipped choices; the state row carries none', async () => {
        const h = await prepared();
        await h.service.planBroll(EDIT);
        answered(h, 'task-1', [{ chunk: first.chunk, asset_id: 'broll_1', ok: false, why: 'download_failed' }]);
        await h.service.planBroll(EDIT, 'task-1');

        const candidates = traced(h).filter((t: any) => t.step === 'broll' && t.kind === 'decision' && t.payload?.decision === 'candidates');
        expect(candidates).toHaveLength(2);
        expect(candidates[0].payload.rows).toEqual([
          expect.objectContaining({ point: 'broll_pick', subject: expect.objectContaining({ chunk: first.chunk, query: first.show }), picked: String(f.clips[first.chunk].pexels.id) }),
        ]);
        expect(candidates[1].payload.rows.map((r: any) => r.point)).toEqual(['broll_settle', 'broll_skipped', 'broll_pick']);
        expect(candidates[1].payload.rows[0].candidates[0]).toMatchObject({ ok: false, reason: 'phone:download_failed' });
        expect(JSON.stringify(brollRow(h)!.answer)).not.toContain('"point":');
      });

      it('traces the whole cut_broll item sent on the broll_pick row and the phone\'s clips on the settle row (TSD-06); meta keeps no link', async () => {
        const h = await prepared();
        const ask = await h.service.planBroll(EDIT);
        const sent = ask.ask!.items[0] as any;
        const clip = cutOf(first.chunk, f.clips[first.chunk].cut_ms);
        answered(h, 'task-1', [clip]);
        await h.service.planBroll(EDIT, 'task-1');

        const pick = decisionOf(h, 'broll', 'broll_pick').payload;
        expect(fullOf(pick)).toMatchObject({ chunk: sent.chunk, pexels_id: sent.pexels_id, n: 1, item: JSON.parse(JSON.stringify(sent)) });
        const meta = metaOf(pick);
        expect(meta.item).toMatchObject({ asset_id: 'broll_1', pexels_id: sent.pexels_id, n: 1, link_chars: sent.link.length });
        expect(JSON.stringify(meta)).not.toContain('videos.pexels.com');
        expect(fullOf(decisionOf(h, 'broll', 'broll_cut').payload).phone_clips).toEqual([clip]);
        expect(metaOf(decisionOf(h, 'broll', 'broll_cut').payload).phone_clips).toEqual({ count: 1 });
      });

      it('traces no candidates row when a repeat of the step only asks for the same clip again', async () => {
        const h = await prepared();
        await h.service.planBroll(EDIT);
        await h.service.planBroll(EDIT);

        expect(traced(h).filter((t: any) => t.step === 'broll' && t.payload?.decision === 'candidates')).toHaveLength(1);
      });

      it('settles a task once: a repeat of the step after the answer changes nothing', async () => {
        const h = await prepared();
        await h.service.planBroll(EDIT);
        answered(h, 'task-1', [{ chunk: first.chunk, asset_id: 'broll_1', ok: false, why: 'download_failed' }]);

        await h.service.planBroll(EDIT, 'task-1');
        const once = JSON.parse(JSON.stringify(brollRow(h)!.answer));
        await h.service.planBroll(EDIT, 'task-1');

        expect(brollRow(h)!.answer.skipped.filter((x: any) => x.why === 'download_failed')).toHaveLength(1);
        expect(brollRow(h)!.answer.answered).toEqual(once.answered);
      });

      it('numbers the next clip after the clips that were cut, so a failed one leaves no gap', async () => {
        const h = await prepared();
        await h.service.planBroll(EDIT);
        answered(h, 'task-1', [{ chunk: first.chunk, asset_id: 'broll_1', ok: false, why: 'too_short' }]);

        const next = await h.service.planBroll(EDIT, 'task-1');

        expect(next.ask!.items[0]).toMatchObject({ chunk: second.chunk, n: 1, asset_id: 'broll_1' });
      });

      it('skips a choice Pexels has no usable clip for, logs it, and goes on to the next one', async () => {
        const h = await prepared({ pexels: { videos: { [first.show]: 'error', [first.show_backup]: [], [second.show]: [video(77)] } } });

        const ask = await h.service.planBroll(EDIT);

        expect(ask.ask!.items[0]).toMatchObject({ chunk: second.chunk, n: 1, pexels_id: 77 });
        expect(brollRow(h)!.answer.skipped).toEqual([{ chunk: first.chunk, show: first.show, why: 'no usable Pexels clip (show and backup)' }]);
        expect(brollRow(h)!.answer.log.join('\n')).toContain('Pexels request failed (TimeoutError)');
        expect(h.pexels.search.mock.calls.map((c: any[]) => c[0])).toEqual([first.show, first.show_backup, second.show]);
      });

      it('asks for nothing when no choice has a clip, and the edit goes on', async () => {
        const h = await prepared({ pexels: { videos: {} } });

        await expect(h.service.planBroll(EDIT)).resolves.toEqual({ ask: null });

        expect(brollRow(h)!.answer.skipped).toHaveLength(2);
        expect(traced(h)).toContainEqual(expect.objectContaining({ payload: expect.objectContaining({ decision: 'broll_done', clips: 0, skipped: 2 }) }));
      });

      it('asks for nothing when the model chose no clip', async () => {
        const h = build({ answer: '{"chunks": [], "choices": []}' });
        withInputs(h, 'reference');
        await h.service.planBrollCall(EDIT);

        await expect(h.service.planBroll(EDIT)).resolves.toEqual({ ask: null });
        expect(h.pexels.search).not.toHaveBeenCalled();
      });

      it('fails without a retry when the choices were never made', async () => {
        await expect(build().service.planBroll(EDIT)).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_broll_missing' });
      });
    });
  });

  describe('planVariation', () => {
    const fixtureAt = (path: string) => JSON.parse(readFileSync(join(__dirname, `../../../ai-video-edit/v2/${path}`), 'utf8'));
    const variationFixture = (run: string) => fixtureAt(`variation/__fixtures__/variation-${run}.json`);
    // the floats the sim prints as `41.0` read back as `41`: only a note differs by it
    const floats = (value: unknown) => JSON.parse(JSON.stringify(value).replace(/(\d)\.0\b/g, '$1'));
    // the rows the planner has when the variation starts: the plan inputs (with the run's cuts and chapters), the text overlays and the merged effects of the saved answers
    const withDecisions = (h: ReturnType<typeof build>, run: 'reference' | 'newest', decisions = true) => {
      const f = fixtureAt(`plan/__fixtures__/trimmed-${run}.json`);
      const fx = variationFixture(run);
      const cuts = parseCuts({ ...f.cuts, cuts: fx.cuts });
      const made = trimmedInputs(cuts, f.source);
      if (fx.chapters && !made.eventlog.chapters) {
        made.eventlog.chapters = fx.chapters;
      }
      const stored = storedPlanInputs(cuts, made, null);
      h.rows.push({ editId: EDIT, stage: 'plan_inputs', taskId: '', request: {}, answer: JSON.parse(JSON.stringify(stored)) });
      if (decisions) {
        const saved = loadReplayRun(run);
        h.rows.push({ editId: EDIT, stage: 'plan_text', taskId: '', request: {}, answer: { overlays: parseOverlays(saved.replayAnswer('text')) } });
        h.rows.push({ editId: EDIT, stage: 'plan_effects', taskId: '', request: {}, answer: { effects: answerJson(saved.replayAnswer('effects'), 'effects') } });
      }
    };
    const variationRow = (h: ReturnType<typeof build>) => h.rows.find((r) => r.stage === 'plan_variation');

    it.each(['reference', 'newest'] as const)('sends the sim\'s prompt for the %s proof run and keeps the items of the saved answer', async (run) => {
      const f = variationFixture(run);
      const h = build({ answer: loadReplayRun(run).replayAnswer('variation'), request: { capabilities: f.capabilities } });
      withDecisions(h, run);

      await h.service.planVariation(EDIT);

      expect(h.model.ask).toHaveBeenCalledTimes(1);
      expect(h.model.ask.mock.calls[0][1]).toMatchObject({ step: 'variation', call: 'variation', prompt: f.prompt });
      expect(variationRow(h)).toMatchObject({ editId: EDIT, stage: 'plan_variation', taskId: '' });
      expect(floats(variationRow(h)!.answer)).toEqual(
        floats({ palette: f.palette, color_names: f.color_names, items: f.items, timing_notes: f.timing_notes, variation_notes: f.variation_notes })
      );
      expect(traced(h)).toContainEqual(
        expect.objectContaining({ step: 'variation', kind: 'decision', payload: expect.objectContaining({ decision: 'variation', items: f.items.length }) })
      );
    });

    it('asks again with the same request when the answer is no usable JSON or the call fails, and keeps nothing', async () => {
      const bad = build({ answer: 'Sorry, no.' });
      withDecisions(bad, 'newest');
      await expect(bad.service.planVariation(EDIT)).rejects.toBeInstanceOf(Error);
      expect(variationRow(bad)).toBeUndefined();
      expect(traced(bad)).toContainEqual(expect.objectContaining({ step: 'variation', kind: 'error', ok: false }));

      const boom = new Error('x');
      boom.name = 'APIConnectionError';
      const down = build({ answer: boom });
      withDecisions(down, 'newest');
      await expect(down.service.planVariation(EDIT)).rejects.toBe(boom);
      await expect(down.service.planVariation(EDIT)).rejects.toBe(boom);
      expect(down.model.ask.mock.calls[0][1].prompt).toBe(down.model.ask.mock.calls[1][1].prompt);
      expect(variationRow(down)).toBeUndefined();
    });

    it.each(['reference', 'newest'] as const)('traces the candidates of the variation for the %s proof run (TSD-04); the stage row carries none', async (run) => {
      const f = variationFixture(run);
      const h = build({ answer: loadReplayRun(run).replayAnswer('variation'), request: { capabilities: f.capabilities } });
      withDecisions(h, run);

      await h.service.planVariation(EDIT);

      const candidates = traced(h).filter((t: any) => t.step === 'variation' && t.kind === 'decision' && t.payload?.decision === 'candidates');
      expect(candidates).toHaveLength(1);
      const rows = candidates[0].payload.rows;
      expect(rows.filter((r: any) => r.point === 'variation_choice').map((r: any) => r.subject.id)).toEqual(f.items.map((i: any) => i.id));
      expect(floats(variationRow(h)!.answer)).toEqual(
        floats({ palette: f.palette, color_names: f.color_names, items: f.items, timing_notes: f.timing_notes, variation_notes: f.variation_notes })
      );
      expect(JSON.stringify(variationRow(h)!.answer)).not.toContain('"point":');
    });

    it('traces the items with their variation and the options each was offered next to the counts (TSD-06); meta keeps counts', async () => {
      const f = variationFixture('newest');
      const h = build({ answer: loadReplayRun('newest').replayAnswer('variation'), request: { capabilities: f.capabilities } });
      withDecisions(h, 'newest');

      await h.service.planVariation(EDIT);

      const payload = decisionOf(h, 'variation', 'variation').payload;
      const full = fullOf(payload);
      expect(floats(full.items_list)).toEqual(floats(f.items));
      expect(floats(full.items_list)).toEqual(floats(variationRow(h)!.answer.items));
      expect(Object.keys(full.options).sort()).toEqual(f.items.map((i: any) => i.id).sort());
      expect(metaOf(payload)).toMatchObject({ items: f.items.length, items_list: { count: f.items.length } });
    });

    it('does nothing a second time', async () => {
      const h = build({ answer: loadReplayRun('newest').replayAnswer('variation') });
      withDecisions(h, 'newest');

      await h.service.planVariation(EDIT);
      await h.service.planVariation(EDIT);

      expect(h.model.ask).toHaveBeenCalledTimes(1);
      expect(h.rows.filter((r) => r.stage === 'plan_variation')).toHaveLength(1);
    });

    it('keeps the defaults of every item when the model chose nothing', async () => {
      const h = build({ answer: '{"choices": []}' });
      withDecisions(h, 'newest');

      await h.service.planVariation(EDIT);

      const items = (variationRow(h)!.answer as any).items as Array<{ variation: object }>;
      expect(items.length).toBeGreaterThan(0);
      expect(items.every((i) => Object.keys(i.variation).length === 0)).toBe(true);
    });

    it('fails without a retry when the plan inputs or the text and effects decisions are missing, or the level is not known', async () => {
      await expect(build().service.planVariation(EDIT)).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_plan_inputs_missing' });

      const none = build();
      withDecisions(none, 'newest', false);
      await expect(none.service.planVariation(EDIT)).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_plan_decisions_missing' });

      const odd = build({ level: 'gold' });
      withDecisions(odd, 'newest');
      await expect(odd.service.planVariation(EDIT)).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_level_unknown' });
      expect(odd.model.ask).not.toHaveBeenCalled();
    });
  });

  describe('pictures', () => {
    it('hands every round to the pictures service and answers its task, under a metric row of the stage', async () => {
      const h = build();
      h.pictures.round.mockResolvedValueOnce({ ask: { kind: 'check_icons', items: [{ picture_id: 'e1' }] } });

      await expect(h.service.planPictures(EDIT, 0)).resolves.toEqual({ ask: { kind: 'check_icons', items: [{ picture_id: 'e1' }] } });
      await expect(h.service.planPictures(EDIT, 1, 'task-1')).resolves.toEqual({ ask: null });

      expect(h.pictures.round.mock.calls).toEqual([
        [EDIT, 0, undefined],
        [EDIT, 1, 'task-1'],
      ]);
      expect(traced(h).map((t: any) => [t.step, t.kind])).toEqual([
        ['pictures', 'metric'],
        ['pictures', 'metric'],
      ]);
    });

    it('does not retry a failure that the pictures service marked as final', async () => {
      const h = build();
      h.pictures.round.mockRejectedValueOnce(Object.assign(new Error('missing'), { type: 'ai_edit_phone_answer_missing', nonRetryable: true }));

      await expect(h.service.planPictures(EDIT, 1, 'task-1')).rejects.toMatchObject({ type: 'ai_edit_phone_answer_missing' });

      expect(traced(h)).toEqual([expect.objectContaining({ step: 'pictures', kind: 'error', ok: false })]);
    });
  });

  describe('planBuild', () => {
    const planFixture = (run: string) => JSON.parse(readFileSync(join(__dirname, `../../../ai-video-edit/v2/plan/build/__fixtures__/plan-${run}.json`), 'utf8'));
    // the rows the build has when it starts: the plan inputs, the variation answer, the phone's picture facts and the B-roll the phone cut (the run's, as the sim kept them)
    const withRows = (h: ReturnType<typeof build>, run: 'reference' | 'newest', only: { pictures?: boolean; broll?: boolean } = {}) => {
      const f = planFixture(run);
      h.rows.push({
        editId: EDIT,
        stage: 'plan_inputs',
        taskId: '',
        request: {},
        answer: { source_ms: f.cuts.source_ms, output_ms: f.cuts.output_ms, cuts: f.cuts.cuts, sub: { words: f.words, segments: [] }, eventlog: f.eventlog, clef: null },
      });
      h.rows.push({ editId: EDIT, stage: 'plan_variation', taskId: '', request: {}, answer: JSON.parse(JSON.stringify(f.decisions)) });
      if (only.pictures !== false) {
        h.rows.push({
          editId: EDIT,
          stage: 'plan_pictures',
          taskId: '',
          request: {},
          answer: {
            phase: 'measured',
            jobs: [],
            assets: Object.fromEntries(Object.entries<any>(f.facts).map(([key, x]) => [key, x.asset])),
            failed: {},
            searches: [],
            check_items: [],
            measure_items: [],
            measures: Object.fromEntries(Object.values<any>(f.facts).map((x) => [x.asset.id, { art: x.asset.art, trim: x.trim }])),
            log: [],
          },
        });
      }
      if (only.broll !== false) {
        // the state the job keeps: the sim's broll.json plus what the round trips add (the Pexels ids used, the next choice, the open task, the settled tasks)
        h.rows.push({ editId: EDIT, stage: 'plan_broll', taskId: '', request: {}, answer: JSON.parse(JSON.stringify({ ...f.broll, used: [], next: 0, pending: null, answered: [] })) });
      }
      return f;
    };
    const buildRow = (h: ReturnType<typeof build>) => h.rows.find((r) => r.stage === 'plan_build');

    it.each(['reference', 'newest'] as const)('builds the %s proof run\'s plan.json from the stored rows and keeps it for the gates', async (run) => {
      const h = build();
      const f = withRows(h, run);

      await h.service.planBuild(EDIT);

      expect(buildRow(h)).toMatchObject({ editId: EDIT, stage: 'plan_build', taskId: '' });
      const answer = JSON.parse(JSON.stringify(buildRow(h)!.answer));
      expect(answer.plan).toEqual({ ...f.saved.plan, session_id: 'session-1' });
      expect(answer.placement).toEqual(f.saved.placement);
      expect(answer.pictures).toEqual(f.saved.pictures);
      expect(answer.smooth_zoom).toEqual(f.saved.smooth_zoom);
      expect(traced(h)).toContainEqual(
        expect.objectContaining({ step: 'build', kind: 'decision', payload: expect.objectContaining({ decision: 'plan', level: 'heavy', items: f.saved.plan.items.length, log: expect.any(Array) }) })
      );
    });

    it.each(['reference', 'newest'] as const)('traces the candidates of the %s proof run\'s build (TSD-04); the plan_build row carries none', async (run) => {
      const h = build();
      const f = withRows(h, run);

      await h.service.planBuild(EDIT);

      const candidates = traced(h).filter((t: any) => t.step === 'build' && t.kind === 'decision' && t.payload?.decision === 'candidates');
      expect(candidates).toHaveLength(1);
      const points = new Set(candidates[0].payload.rows.map((r: any) => r.point));
      for (const point of ['build_options', 'text_place', 'text_zone', 'priority_pass']) {
        expect(points.has(point)).toBe(true);
      }
      const answer = JSON.parse(JSON.stringify(buildRow(h)!.answer));
      expect(answer.plan).toEqual({ ...f.saved.plan, session_id: 'session-1' });
      expect(answer.placement).toEqual(f.saved.placement);
      expect(JSON.stringify(answer)).not.toContain('"point":');
    });

    it('traces what the plan_build row keeps next to the counts (TSD-06): the plan, the placement and its order, the pictures; meta keeps counts', async () => {
      const h = build();
      const f = withRows(h, 'reference');

      await h.service.planBuild(EDIT);

      const payload = decisionOf(h, 'build', 'plan').payload;
      const full = fullOf(payload);
      const kept = JSON.parse(JSON.stringify(buildRow(h)!.answer));
      expect(full.plan).toEqual({ ...f.saved.plan, session_id: 'session-1' });
      expect(full.placement).toEqual(f.saved.placement);
      expect(full.placement_order).toEqual(kept.placement_order);
      expect(full.pictures).toEqual(kept.pictures);
      expect(full.smooth_zoom).toEqual(kept.smooth_zoom);
      expect(full.items).toBe(f.saved.plan.items.length);
      const meta = metaOf(payload);
      expect(meta).toMatchObject({
        items: f.saved.plan.items.length,
        plan: { items: { count: f.saved.plan.items.length }, assets: { count: f.saved.plan.assets.length } },
        placement_order: { count: kept.placement_order.length },
        pictures: { count: kept.pictures.length },
      });
    });

    it('builds a plan with no picture and no clip when the job has no pictures row and no B-roll row', async () => {
      const h = build();
      withRows(h, 'reference', { pictures: false, broll: false });

      await h.service.planBuild(EDIT);

      const plan = (buildRow(h)!.answer as any).plan;
      expect(plan.items.length).toBeGreaterThan(0);
      expect(plan.items.some((i: any) => i.effect === 'i_scale_pop' || i.effect === 'b_roll')).toBe(false);
      expect(plan.assets).toEqual([]);
    });

    it('does nothing a second time', async () => {
      const h = build();
      withRows(h, 'newest');

      await h.service.planBuild(EDIT);
      await h.service.planBuild(EDIT);

      expect(h.rows.filter((r) => r.stage === 'plan_build')).toHaveLength(1);
      expect(h.stages.put.mock.calls.filter(([d]: any[]) => d.stage === 'plan_build')).toHaveLength(1);
    });

    it('fails without a retry when the plan inputs or the variation are missing, or the level is not known', async () => {
      await expect(build().service.planBuild(EDIT)).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_plan_inputs_missing' });

      const odd = build({ level: 'gold' });
      withRows(odd, 'newest');
      await expect(odd.service.planBuild(EDIT)).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_level_unknown' });
      expect(buildRow(odd)).toBeUndefined();
    });

    it('reads plan_html_animations in planBuild when gate is on, tolerates missing row, and skips DB read when gate is off', async () => {
      const htmlAnim = {
        assetId: 'ha_0123456789abcdef0123456789abcdef',
        url: 'https://media.test/ai-edit/assets/canvas-anim/0123456789abcdef0123456789abcdef.html',
        start_ms: 0,
        end_ms: 2500,
        native_duration_ms: 2500,
        width: 1280,
        height: 720,
        fade_ms: 150,
        reason: 'html_animation',
      };
      const gateOnRequest = {
        activity_map: [],
        facecam_track: [],
        switches: { html_animations: true },
        capabilities: { effects: ['html_animation'] },
      };

      const withAnim = build({ level: 'heavy', request: gateOnRequest });
      withRows(withAnim, 'reference');
      withAnim.rows.push({
        editId: EDIT,
        stage: 'plan_html_animations',
        taskId: '',
        request: {},
        answer: { animations: [htmlAnim], requested: 1, placed: 1, retried: 0, dropped: 0 },
      });
      await withAnim.service.planBuild(EDIT);
      const builtPlan = (buildRow(withAnim)!.answer as any).plan;
      expect(builtPlan.items).toContainEqual(
        expect.objectContaining({
          effect: 'html_animation',
          start_ms: 0,
          end_ms: 2500,
          params: expect.objectContaining({ asset: htmlAnim.assetId, clip_in_ms: 0, fade_ms: 150 }),
          reason: 'html_animation',
        })
      );
      expect(builtPlan.assets).toContainEqual({
        id: htmlAnim.assetId,
        url: htmlAnim.url,
        kind: 'html_animation',
        native_duration_ms: 2500,
        width: 1280,
        height: 720,
      });

      const baseline = build({ level: 'heavy' });
      withRows(baseline, 'reference');
      await baseline.service.planBuild(EDIT);
      const baselinePlan = (buildRow(baseline)!.answer as any).plan;

      const missingRow = build({ level: 'heavy', request: gateOnRequest });
      withRows(missingRow, 'reference');
      await missingRow.service.planBuild(EDIT);
      expect(missingRow.stages.find).toHaveBeenCalledWith(EDIT, 'plan_html_animations', '');
      expect((buildRow(missingRow)!.answer as any).plan).toEqual(baselinePlan);

      const gateOff = build({
        level: 'heavy',
        request: { activity_map: [], facecam_track: [], switches: { html_animations: false }, capabilities: { effects: ['html_animation'] } },
      });
      withRows(gateOff, 'reference');
      gateOff.rows.push({
        editId: EDIT,
        stage: 'plan_html_animations',
        taskId: '',
        request: {},
        answer: { animations: [htmlAnim], requested: 1, placed: 1, retried: 0, dropped: 0 },
      });
      await gateOff.service.planBuild(EDIT);
      expect(gateOff.stages.find).not.toHaveBeenCalledWith(EDIT, 'plan_html_animations', '');
      expect((buildRow(gateOff)!.answer as any).plan).toEqual(baselinePlan);
    });

    it('inserts a valid v_push_in fallback when plan_html_animation_decision has a slot dropped by plan_html_animations and passes checkGates', async () => {
      const gateOnRequest = {
        activity_map: [],
        facecam_track: [],
        switches: { html_animations: true },
        capabilities: { effects: ['html_animation'] },
      };
      const h = build({ level: 'heavy', request: gateOnRequest });
      withRows(h, 'reference');
      h.rows.push(
        {
          editId: EDIT,
          stage: 'plan_html_animation_decision',
          taskId: '',
          request: {},
          answer: {
            jobs: [{ index: 0, start: 8, end: 11, duration_s: 3, creative_direction: 'Dropped animation slot' }],
            slots: [],
            rawCount: 1,
          },
        },
        {
          editId: EDIT,
          stage: 'plan_html_animations',
          taskId: '',
          request: {},
          answer: { animations: [], requested: 1, placed: 0, retried: 1, dropped: 1 },
        }
      );

      await h.service.planBuild(EDIT);
      const builtPlan = (buildRow(h)!.answer as any).plan;
      expect(builtPlan.items).toContainEqual(
        expect.objectContaining({
          layer: 'video',
          effect: 'v_push_in',
          target: 'full_frame',
          start_ms: 8000,
          end_ms: 11000,
          params: { scale_to: 1.08, ease: 'out_cubic', curve: 'smooth' },
          reason: 'html_animation_fallback',
        })
      );
      expect(builtPlan.items.map((it: any) => it.id)).toEqual(builtPlan.items.map((_: any, idx: number) => `e${idx + 1}`));

      await h.service.checkGates(EDIT);
      const gates = traced(h).find((t: any) => t.step === 'gates' && t.kind === 'output');
      expect(gates).toMatchObject({ ok: true, payload: expect.objectContaining({ decision: 'gates_passed', fails: [] }) });
    });
  });

  describe('planHtmlAnimations', () => {
    const validHtml = (marker = 'box') => `<!doctype html>
<html>
<head><meta charset="utf-8"><style>body{margin:0;overflow:hidden;background:#0f172a;}</style></head>
<body>
<canvas id="stage" width="1280" height="720"></canvas>
<script>
const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');
const tag = ${JSON.stringify(marker)};
function renderFrame(t) {
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 1280, 720);
}
window.__ANIMATION__ = { canvas, width: 1280, height: 720, durationSec: 3, fps: 30, renderFrame };
window.__ANIMATION__.renderFrame(0);
if (!window.__MANUAL_RENDER__) {
  requestAnimationFrame(() => window.__ANIMATION__.renderFrame(0));
}
</script>
</body>
</html>`;

    const methodShorthandBugHtml = `<!doctype html>
<html>
<body>
<canvas id="stage" width="1280" height="720"></canvas>
<script>
const canvas = document.getElementById('stage');
window.__ANIMATION__ = {
  canvas, width: 1280, height: 720, durationSec: 3, fps: 30,
  renderFrame(t) {}
};
renderFrame(0);
if (!window.__MANUAL_RENDER__) { requestAnimationFrame(() => renderFrame(1)); }
</script>
</body>
</html>`;

    const gateOnRequest = {
      activity_map: [],
      facecam_track: [],
      switches: { html_animations: true },
      capabilities: { effects: ['html_animation'] },
    };

    const seed = (h: ReturnType<typeof build>, effects: any[], outputMs = 60_000) => {
      h.rows.push({
        editId: EDIT,
        stage: 'plan_inputs',
        taskId: '',
        request: {},
        answer: { source_ms: outputMs, output_ms: outputMs, cuts: [], sub: { words: [], segments: [] }, eventlog: { video: { duration_ms: outputMs, width: 1080, height: 1920 }, activity_map: [], facecam_track: [] }, clef: null },
      });
      h.rows.push({ editId: EDIT, stage: 'plan_effects', taskId: '', request: {}, answer: { effects } });
    };
    const stageRow = (h: ReturnType<typeof build>) => h.rows.find((r) => r.stage === 'plan_html_animations');

    it('returns stored summary without calling Muse when plan_html_animations already exists (idempotent)', async () => {
      const h = build({ level: 'heavy', request: gateOnRequest });
      const stored = {
        animations: [{ assetId: 'ha_abc', url: 'https://media.test/ha_abc.html', start_ms: 1000, end_ms: 4000, native_duration_ms: 3000, width: 1280, height: 720, fade_ms: 150, reason: 'html_animation' }],
        requested: 1,
        placed: 1,
        retried: 0,
        dropped: 0,
      };
      h.rows.push({ editId: EDIT, stage: 'plan_html_animations', taskId: '', request: {}, answer: stored });

      await expect(h.service.planHtmlAnimations(EDIT)).resolves.toEqual(stored);
      expect(h.model.ask).not.toHaveBeenCalled();
      expect(h.assets!.saveHtmlAnimation).not.toHaveBeenCalled();
    });

    it('skips Muse and persists empty summary when gate is off or there are no jobs', async () => {
      for (const opts of [
        { level: 'standard', request: gateOnRequest },
        { level: 'heavy', request: { ...gateOnRequest, switches: { html_animations: false } } },
        { level: 'heavy', request: { ...gateOnRequest, capabilities: { effects: ['tr_whip'] } } },
      ]) {
        const off = build(opts);
        seed(off, [{ effect_id: 'html_animation', start: 2, duration_s: 3, creative_direction: 'SECRET_DIR_OFF' }]);
        await expect(off.service.planHtmlAnimations(EDIT)).resolves.toEqual({ animations: [], requested: 0, placed: 0, retried: 0, dropped: 0 });
        expect(off.model.ask).not.toHaveBeenCalled();
        expect(stageRow(off)!.answer).toEqual({ animations: [], requested: 0, placed: 0, retried: 0, dropped: 0 });
        expect(JSON.stringify(traced(off))).not.toContain('SECRET_DIR_OFF');
      }

      const noJobs = build({ level: 'heavy', request: gateOnRequest });
      seed(noJobs, [{ effect_id: 'tr_whip', start: 2, duration_s: 0.3 }]);
      await expect(noJobs.service.planHtmlAnimations(EDIT)).resolves.toEqual({ animations: [], requested: 0, placed: 0, retried: 0, dropped: 0 });
      expect(noJobs.model.ask).not.toHaveBeenCalled();
    });

    it('runs jobs in parallel with bounded concurrency of 3 and passes Meta/AiCost metadata', async () => {
      let inFlight = 0;
      let maxInFlight = 0;
      const h = build({
        level: 'heavy',
        request: gateOnRequest,
        askImpl: async (_edit, call) => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((r) => setTimeout(r, 15));
          inFlight -= 1;
          return `\`\`\`html\n${validHtml(call.prompt.slice(-8))}\n\`\`\``;
        },
      });
      seed(h, [
        { effect_id: 'html_animation', start: 20, duration_s: 3, creative_direction: 'Scene E' },
        { effect_id: 'html_animation', start: 2, duration_s: 3, creative_direction: 'Scene A' },
        { effect_id: 'html_animation', start: 6, duration_s: 3, creative_direction: 'Scene B' },
        { effect_id: 'html_animation', start: 11, duration_s: 3, creative_direction: 'Scene C' },
        { effect_id: 'html_animation', start: 15, duration_s: 3, creative_direction: 'Scene D' },
      ]);

      const summary = await h.service.planHtmlAnimations(EDIT);

      expect(HTML_ANIM_CONCURRENCY).toBe(3);
      expect(maxInFlight).toBe(3);
      expect(summary.requested).toBe(5);
      expect(summary.placed).toBe(5);
      expect(summary.retried).toBe(0);
      expect(summary.dropped).toBe(0);
      expect(summary.animations.map((a) => a.start_ms)).toEqual([2000, 6000, 11000, 15000, 20000]);
      expect(h.model.ask).toHaveBeenCalledTimes(5);
      for (const [, call] of h.model.ask.mock.calls) {
        expect(call).toMatchObject({
          step: 'html_animation',
          call: 'html_animation',
          provider: 'meta',
          model: MUSE_CHAT_DEFAULT_MODEL,
          effort: 'medium',
          system: expect.stringContaining('window.__ANIMATION__'),
          prompt: expect.stringContaining('Visual direction:'),
        });
      }
      expect(h.assets!.saveHtmlAnimation).toHaveBeenCalledTimes(5);
    });

    it('retries once on method-shorthand ReferenceError bug and on MuseEmptyContentError, never leaking creative_direction', async () => {
      const secretDir1 = 'UNIQUE_SECRET_DIRECTION_ALPHA_991';
      const secretDir2 = 'UNIQUE_SECRET_DIRECTION_BETA_992';
      const secretRef = 'UNIQUE_TRANSCRIPT_QUOTE_GAMMA_993';
      let slot1Calls = 0;
      let slot2Calls = 0;
      const h = build({
        level: 'heavy',
        request: gateOnRequest,
        askImpl: async (_edit, call) => {
          if (call.prompt.includes(secretDir1)) {
            slot1Calls += 1;
            return slot1Calls === 1 ? methodShorthandBugHtml : validHtml('fixed-1');
          }
          slot2Calls += 1;
          if (slot2Calls === 1) {
            throw new MuseEmptyContentError('length', 16000, 16000);
          }
          return validHtml('fixed-2');
        },
      });
      seed(h, [
        { effect_id: 'html_animation', start: 2, duration_s: 3, creative_direction: secretDir1, script_reference: secretRef, reason: 'QUOTE_REASON_1' },
        { effect_id: 'html_animation', start: 8, duration_s: 2.5, creative_direction: secretDir2, reason: 'QUOTE_REASON_2' },
      ]);

      const summary = await h.service.planHtmlAnimations(EDIT);

      expect(summary).toMatchObject({ requested: 2, placed: 2, retried: 2, dropped: 0 });
      const retryCalls = h.model.ask.mock.calls.map((c: any[]) => c[1]).filter((c: any) => c.call === 'html_animation_retry');
      expect(retryCalls).toHaveLength(2);
      expect(retryCalls[0].prompt).toContain('bare_render_frame_without_declaration');
      expect(retryCalls[1].prompt).toContain('empty_content');
      for (const anim of summary.animations) {
        expect(anim.reason).toBe('html_animation');
        expect(anim.end_ms - anim.start_ms).toBeGreaterThanOrEqual(2000);
        expect(anim.end_ms - anim.start_ms).toBeLessThanOrEqual(6000);
      }
      const serialized = JSON.stringify({ summary, row: stageRow(h), traces: traced(h) });
      for (const forbidden of [secretDir1, secretDir2, secretRef, 'QUOTE_REASON_1', 'QUOTE_REASON_2', '<!doctype html>']) {
        expect(serialized).not.toContain(forbidden);
      }
    });

    it('drops only failing slots (invalid twice, model error, R2 failure) without failing the edit', async () => {
      const okHtml = validHtml('survivor');
      const okHash = hashHtml(okHtml);
      const h = build({
        level: 'heavy',
        request: gateOnRequest,
        askImpl: async (_edit, call) => {
          if (call.prompt.includes('BAD_TWICE')) return 'not html at all';
          if (call.prompt.includes('MODEL_ERR')) throw Object.assign(new Error('rate limit'), { name: 'RateLimitError' });
          if (call.prompt.includes('STORAGE_ERR')) return validHtml('storage-fail');
          return okHtml;
        },
        assets: {
          saveHtmlAnimation: jest.fn(async (input: { html: string; hash32?: string }) => {
            if (input.html.includes('storage-fail')) {
              throw Object.assign(new Error('R2 down'), { name: 'ServiceUnavailable' });
            }
            const hash32 = input.hash32 ?? hashHtml(input.html);
            return {
              assetId: htmlAnimAssetId(hash32),
              url: `https://media.test/ai-edit/assets/canvas-anim/${hash32}.html`,
              key: `ai-edit/assets/canvas-anim/${hash32}.html`,
              bytes: Buffer.byteLength(input.html, 'utf8'),
            };
          }),
        },
      });
      seed(h, [
        { effect_id: 'html_animation', start: 2, duration_s: 3, creative_direction: 'BAD_TWICE' },
        { effect_id: 'html_animation', start: 6, duration_s: 3, creative_direction: 'MODEL_ERR' },
        { effect_id: 'html_animation', start: 10, duration_s: 3, creative_direction: 'STORAGE_ERR' },
        { effect_id: 'html_animation', start: 14, duration_s: 3, creative_direction: 'OK_SLOT' },
      ]);

      const summary = await h.service.planHtmlAnimations(EDIT);

      expect(summary).toMatchObject({ requested: 4, placed: 1, retried: 1, dropped: 3 });
      expect(summary.animations.map((a) => [a.assetId, a.start_ms, a.end_ms])).toEqual([[htmlAnimAssetId(okHash), 14000, 17000]]);
      const decision = decisionOf(h, 'html_animation', 'html_animations');
      expect(decision.payload.slots).toEqual([
        expect.objectContaining({ slot_index: 0, retried: true, outcome: 'dropped', reason_code: 'empty_html' }),
        expect.objectContaining({ slot_index: 1, retried: false, outcome: 'dropped', reason_code: 'model_error', error_class: 'RateLimitError' }),
        expect.objectContaining({ slot_index: 2, retried: false, outcome: 'dropped', reason_code: 'storage_failed', error_class: 'ServiceUnavailable' }),
        expect.objectContaining({ slot_index: 3, retried: false, outcome: 'placed', asset_id: htmlAnimAssetId(okHash), hash: okHash }),
      ]);
    });

    it('reuses identical assetId safely when two slots generate identical HTML (duplicate hash32 upsert)', async () => {
      const sameHtml = validHtml('shared');
      const sameHash = hashHtml(sameHtml);
      const h = build({
        level: 'heavy',
        request: gateOnRequest,
        askImpl: async () => sameHtml,
      });
      seed(h, [
        { effect_id: 'html_animation', start: 2, duration_s: 3, creative_direction: 'First' },
        { effect_id: 'html_animation', start: 8, duration_s: 3, creative_direction: 'Second' },
      ]);

      const summary = await h.service.planHtmlAnimations(EDIT);

      expect(summary).toMatchObject({ requested: 2, placed: 2, retried: 0, dropped: 0 });
      expect(summary.animations.map((a) => a.assetId)).toEqual([htmlAnimAssetId(sameHash), htmlAnimAssetId(sameHash)]);
      expect(h.assets!.saveHtmlAnimation).toHaveBeenCalledTimes(2);
    });

    it('clamps rounded windows to [2000, 6000] and skips Muse when EditAssetsService is unavailable', async () => {
      const rounded = build({ level: 'heavy', request: gateOnRequest, askImpl: async () => validHtml('round') });
      seed(rounded, [
        { effect_id: 'html_animation', start: 0.1006, duration_s: 2.0, creative_direction: 'Min edge' },
        { effect_id: 'html_animation', start: 5.1004, duration_s: 6.0, creative_direction: 'Max edge' },
      ], 20_000);
      const roundSummary = await rounded.service.planHtmlAnimations(EDIT);
      expect(roundSummary.placed).toBe(2);
      for (const anim of roundSummary.animations) {
        expect(anim.end_ms - anim.start_ms).toBeGreaterThanOrEqual(2000);
        expect(anim.end_ms - anim.start_ms).toBeLessThanOrEqual(6000);
      }

      const noAssets = build({ level: 'heavy', request: gateOnRequest, assets: null });
      seed(noAssets, [{ effect_id: 'html_animation', start: 2, duration_s: 3, creative_direction: 'Skipped' }]);
      await expect(noAssets.service.planHtmlAnimations(EDIT)).resolves.toEqual({ animations: [], requested: 1, placed: 0, retried: 0, dropped: 1 });
      expect(noAssets.model.ask).not.toHaveBeenCalled();
      expect(decisionOf(noAssets, 'html_animation', 'html_animations_skipped').payload.reason_code).toBe('assets_service_unavailable');
    });

    it('reads jobs from plan_html_animation_decision when present without reading plan_effects', async () => {
      const html = validHtml('from-decision');
      const h = build({
        level: 'heavy',
        request: gateOnRequest,
        askImpl: async () => html,
      });
      h.rows.push({
        editId: EDIT,
        stage: 'plan_inputs',
        taskId: '',
        request: {},
        answer: {
          source_ms: 30_000,
          output_ms: 30_000,
          cuts: [],
          sub: { words: [], segments: [] },
          eventlog: { video: { duration_ms: 30_000, width: 1080, height: 1920 }, activity_map: [], facecam_track: [] },
          clef: null,
        },
      });
      h.rows.push({
        editId: EDIT,
        stage: 'plan_html_animation_decision',
        taskId: '',
        request: {},
        answer: {
          jobs: [{ index: 0, start: 4, end: 7, duration_s: 3, creative_direction: 'Decided diagram' }],
          slots: [],
          rawCount: 1,
        },
      });

      const summary = await h.service.planHtmlAnimations(EDIT);

      expect(h.stages.find.mock.calls.some((c: any[]) => c[1] === 'plan_effects')).toBe(false);
      expect(summary).toMatchObject({ requested: 1, placed: 1, retried: 0, dropped: 0 });
      expect(summary.animations).toHaveLength(1);
      expect(summary.animations[0]).toMatchObject({ start_ms: 4000, end_ms: 7000, native_duration_ms: 3000, reason: 'html_animation' });
      expect(h.model.ask).toHaveBeenCalledTimes(1);
      expect(h.model.ask.mock.calls[0][1].prompt).toContain('Decided diagram');
    });
  });

  describe('checkGates and answerPlan', () => {
    const planFixture = (run: string) => JSON.parse(readFileSync(join(__dirname, `../../../ai-video-edit/v2/plan/build/__fixtures__/plan-${run}.json`), 'utf8'));
    // the rows the gates read: the plan inputs, the variation, the B-roll the phone cut, and the plan the build kept (the run's own, as the build gave it)
    const withBuilt = (h: ReturnType<typeof build>, run: 'reference' | 'newest') => {
      const f = planFixture(run);
      h.rows.push({
        editId: EDIT,
        stage: 'plan_inputs',
        taskId: '',
        request: {},
        answer: { source_ms: f.cuts.source_ms, output_ms: f.cuts.output_ms, cuts: f.cuts.cuts, sub: { words: f.words, segments: [] }, eventlog: f.eventlog, clef: null },
      });
      h.rows.push({ editId: EDIT, stage: 'plan_variation', taskId: '', request: {}, answer: JSON.parse(JSON.stringify(f.decisions)) });
      h.rows.push({ editId: EDIT, stage: 'plan_broll', taskId: '', request: {}, answer: JSON.parse(JSON.stringify({ ...f.broll, used: [], next: 0, pending: null, answered: [] })) });
      // a jsonb column keeps no key order: the row is sorted as Postgres sorts keys, and says the build's order beside it
      const sorted = (o: any) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.length - b.length || a.localeCompare(b)));
      h.rows.push({
        editId: EDIT,
        stage: 'plan_build',
        taskId: '',
        request: {},
        answer: JSON.parse(JSON.stringify({ plan: f.saved.plan, placement: sorted(f.saved.placement), placement_order: Object.keys(f.saved.placement), pictures: f.saved.pictures, smooth_zoom: f.saved.smooth_zoom })),
      });
      return f;
    };

    it.each(['reference', 'newest'] as const)('passes the %s proof run\'s plan, traces the sim\'s lines and answers the plan row of the poll', async (run) => {
      const h = build();
      const f = withBuilt(h, run);

      await h.service.checkGates(EDIT);
      await h.service.answerPlan(EDIT);

      const gates = traced(h).find((t: any) => t.step === 'gates' && t.kind === 'output');
      expect(gates).toMatchObject({ ok: true, payload: expect.objectContaining({ decision: 'gates_passed', fails: [] }) });
      expect((gates as any).payload.word_sync[0]).toMatch(/^id /);
      expect((gates as any).payload.layout.slice(-1)[0]).toMatch(/^--- layout: .*; OK$/);
      // TSD-06: every line of both gates and each gate's verdict; meta keeps the counts of the lines
      expect(fullOf((gates as any).payload)).toMatchObject({ word_sync_ok: true, layout_ok: true, word_sync: (gates as any).payload.word_sync, layout: (gates as any).payload.layout });
      expect(metaOf((gates as any).payload)).toMatchObject({ word_sync_ok: true, layout_ok: true, word_sync: { count: (gates as any).payload.word_sync.length } });
      expect(h.rows.find((r) => r.stage === 'plan')).toMatchObject({ editId: EDIT, taskId: '', answer: f.saved.plan });
    });

    it('stops the edit for a broken plan: not retried, no plan answered, the lines stay in the trace', async () => {
      const h = build();
      withBuilt(h, 'reference');
      const row = h.rows.find((r) => r.stage === 'plan_build')!;
      // a picture off the top band (the sim's selftest case)
      delete row.answer.plan.items.find((i: any) => i.effect === 'i_scale_pop').params.band;

      await expect(h.service.checkGates(EDIT)).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_gate_failed' });

      expect(h.rows.find((r) => r.stage === 'plan')).toBeUndefined();
      expect(traced(h)).toContainEqual(
        expect.objectContaining({ step: 'gates', kind: 'output', ok: false, payload: expect.objectContaining({ decision: 'gates_failed', fails: expect.arrayContaining([expect.stringContaining('not on the top band')]) }) })
      );
    });

    it('fails without a retry when the build, the plan inputs or the variation are missing, or the level is not known', async () => {
      await expect(build().service.checkGates(EDIT)).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_plan_inputs_missing' });
      await expect(build().service.answerPlan(EDIT)).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_plan_inputs_missing' });

      const odd = build({ level: 'gold' });
      withBuilt(odd, 'newest');
      await expect(odd.service.checkGates(EDIT)).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_level_unknown' });
    });

    it('answers the same plan row again for a repeat', async () => {
      const h = build();
      withBuilt(h, 'newest');

      await h.service.answerPlan(EDIT);
      await h.service.answerPlan(EDIT);

      expect(h.rows.filter((r) => r.stage === 'plan')).toHaveLength(1);
    });
  });

  describe('soundCalls and soundAnswer', () => {
    const fixtureAt = (path: string) => JSON.parse(readFileSync(join(__dirname, `../../../ai-video-edit/v2/${path}`), 'utf8'));
    const BASE = 'https://cdn.test/';
    let savedBase: string | undefined;
    // the proof runs ran on 2026-12-02: the service reads the library of that day (the owner dropped the cartoon "thank you" effect on 2026-12-05)
    let librarySpies: jest.SpyInstance[] = [];
    beforeEach(() => {
      savedBase = process.env.AI_EDIT_SOUNDS_BASE_URL;
      process.env.AI_EDIT_SOUNDS_BASE_URL = BASE;
      librarySpies = [
        jest.spyOn(soundLibraryModule, 'soundLibrary').mockImplementation(libraryAsOf20261202),
        jest.spyOn(soundLibraryModule, 'soundManifests').mockImplementation(manifestsAsOf20261202),
      ];
    });
    afterEach(() => {
      librarySpies.forEach((spy) => spy.mockRestore());
      if (savedBase === undefined) {
        delete process.env.AI_EDIT_SOUNDS_BASE_URL;
      } else {
        process.env.AI_EDIT_SOUNDS_BASE_URL = savedBase;
      }
    });

    // the rows the sound step reads: the plan inputs (the run's cuts with their inhales, its Clef profile), the variation and the plan the build kept,
    // and the phone's `sound-request` (the render's length and the voice loudness the run's sounds.json shows)
    const withRows = (h: ReturnType<typeof build>, run: 'reference' | 'newest', over: { clef?: boolean; request?: boolean } = {}) => {
      const trimmed = fixtureAt(`plan/__fixtures__/trimmed-${run}.json`);
      const planFx = fixtureAt(`plan/build/__fixtures__/plan-${run}.json`);
      const f = fixtureAt(`sound/__fixtures__/sound-${run}.json`);
      const cuts = parseCuts(planFx.cuts);
      const stored = storedPlanInputs(cuts, trimmedInputs(cuts, trimmed.source), over.clef === false ? null : fixtureAt(`clef/__fixtures__/profile-${run}.json`).source_profile);
      h.rows.push({ editId: h.edit.id, stage: 'plan_inputs', taskId: '', request: {}, answer: JSON.parse(JSON.stringify(stored)) });
      h.rows.push({ editId: h.edit.id, stage: 'plan_variation', taskId: '', request: {}, answer: JSON.parse(JSON.stringify(planFx.decisions)) });
      h.rows.push({ editId: h.edit.id, stage: 'plan_build', taskId: '', request: {}, answer: JSON.parse(JSON.stringify({ plan: planFx.saved.plan, placement: {}, placement_order: [] })) });
      if (over.request !== false) {
        h.rows.push({ editId: h.edit.id, stage: 'sound-request', taskId: '', request: { duration_s: f.duration_s, voice_lufs: f.voice_lufs } });
      }
      return f;
    };
    const answers = (run: 'reference' | 'newest') => (call: string) => loadReplayRun(run).replayAnswer(call === 'moments' ? 'sound-moments' : 'sound-music');
    const row = (h: ReturnType<typeof build>, stage: string) => h.rows.find((r) => r.stage === stage);
    const calls = (h: ReturnType<typeof build>) => h.model.ask.mock.calls.map((c: any[]) => c[1]);

    it.each(['reference', 'newest'] as const)('sends the sim\'s two prompts for the %s proof run side by side, keeps the picks and asks the phone to measure the candidates', async (run) => {
      const h = build({ id: REPLAY_RUNS[run], answerFor: answers(run) });
      const f = withRows(h, run);

      const { ask } = await h.service.soundCalls(h.edit.id, '');

      expect(calls(h)).toEqual([
        expect.objectContaining({ step: 'sound', call: 'moments', prompt: f.moments_prompt }),
        expect.objectContaining({ step: 'sound', call: 'music', prompt: f.music_prompt }),
      ]);
      const picks = row(h, 'sound_picks')!;
      expect(picks).toMatchObject({ editId: h.edit.id, taskId: '' });
      expect(picks.answer.seed).toBe(f.seed);
      expect(JSON.parse(JSON.stringify(picks.answer.effects))).toEqual(f.effects);
      expect(ask).toEqual({ kind: 'measure_openings', items: expect.any(Array) });
      expect(ask!.items.length).toBe(5);
      expect(ask!.items[0]).toMatchObject({
        file_id: f.music_calls[0].file_id,
        url: expect.stringMatching(/^https:\/\/cdn\.test\/ai-edit\/assets\/sounds\/music\/.+/),
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        start_s: f.music_calls[0].start_s,
        duration_ms: expect.any(Number),
      });
      expect(traced(h)).toContainEqual(expect.objectContaining({ step: 'sound', kind: 'decision', payload: expect.objectContaining({ decision: 'sound_picks', seed: f.seed, effects: f.effects.length }) }));
    });

    it.each(['reference', 'newest'] as const)('answers the %s proof run\'s sounds.json numbers, the URLs and hashes, the inhales and no envelope, once the phone measured the openings', async (run) => {
      const h = build({ id: REPLAY_RUNS[run], answerFor: answers(run) });
      const f = withRows(h, run);
      await h.service.soundCalls(h.edit.id, '');
      h.rows.push({ editId: h.edit.id, stage: 'music-openings', taskId: 'task-9', request: { task_id: 'task-9', openings: f.openings } });

      await h.service.soundAnswer(h.edit.id, 'task-9');

      const sound = row(h, 'sound')!;
      expect(sound).toMatchObject({ editId: h.edit.id, taskId: '' });
      const a = JSON.parse(JSON.stringify(sound.answer));
      expect(Object.keys(a).sort()).toEqual(['effects', 'inhales_ducked_s', 'music', 'seed']);
      expect(a.seed).toBe(f.seed);
      expect(a.inhales_ducked_s).toEqual(f.saved.inhales_ducked_s);
      expect(a.effects).toHaveLength(f.saved.effects.length);
      a.effects.forEach((e: any, k: number) => {
        const want = f.saved.effects[k];
        expect(e).toMatchObject({
          file_id: want.file_id,
          start_s: want.start_s,
          trim_from_s: want.trim_from_s,
          play_s: want.play_s,
          fade_in_s: want.fade_in_s,
          fade_out_s: want.fade_out_s,
          volume_db: want.volume_db,
          hit_s: want.hit_s,
          cut: want.cut,
          over_speech: want.over_speech,
        });
        expect(e.url).toMatch(/^https:\/\/cdn\.test\/ai-edit\/assets\/sounds\/sfx\/.+\.wav$/);
        expect(e.sha256).toMatch(/^[0-9a-f]{64}$/);
      });
      const want = f.saved.music;
      expect(a.music).toMatchObject({
        file_id: want.file_id,
        starts_in_track_s: want.starts_in_track_s,
        segments: want.segments,
        crossfade_s: want.crossfade_s,
        volume_db: want.volume_db,
        music_db: -16,
        duck_db: 6,
      });
      expect(a.music.url).toMatch(/^https:\/\/cdn\.test\/ai-edit\/assets\/sounds\/music\/.+/);
      const report = traced(h).find((t: any) => t.step === 'sound' && t.kind === 'output');
      expect(report).toMatchObject({ payload: expect.objectContaining({ decision: 'sound_answered', summary: f.saved.summary, seed: f.seed }) });
      expect((report as any).payload.notes).toEqual(f.saved.notes);
    });

    it('traces the candidates of every sound choice (TSD-03): the pools, the moments, the effects and the music in soundCalls, the opening in soundAnswer', async () => {
      const h = build({ id: REPLAY_RUNS.newest, answerFor: answers('newest') });
      const f = withRows(h, 'newest');
      await h.service.soundCalls(h.edit.id, '');
      const picks = JSON.parse(JSON.stringify(row(h, 'sound_picks')!.answer));
      h.rows.push({ editId: h.edit.id, stage: 'music-openings', taskId: 'task-9', request: { task_id: 'task-9', openings: f.openings } });

      await h.service.soundAnswer(h.edit.id, 'task-9');

      const candidates = traced(h).filter((t: any) => t.step === 'sound' && t.kind === 'decision' && t.payload?.decision === 'candidates');
      expect(candidates).toHaveLength(2);
      const points = (t: any) => [...new Set(t.payload.rows.map((r: any) => r.point))];
      expect(points(candidates[0])).toEqual(['sound_library', 'sound_moment', 'sound_effect', 'music_shortlist']);
      expect(points(candidates[1])).toEqual(['music_opening']);
      const effects = candidates[0].payload.rows.filter((r: any) => r.point === 'sound_effect' && r.picked !== null).map((r: any) => r.picked);
      expect(effects).toEqual(picks.effects.map((e: any) => e.file_id));
      expect(candidates[1].payload.rows[0].picked).toBe(row(h, 'sound')!.answer.music.file_id);
      // the stage row the phone reads carries no candidates
      expect(JSON.stringify(row(h, 'sound_picks')!.answer)).not.toContain('"point":');
      expect(JSON.stringify(row(h, 'sound')!.answer)).not.toContain('"point":');
    });

    it('traces the whole picks on the sound_picks and sound_answered rows (TSD-06); meta keeps counts', async () => {
      const h = build({ id: REPLAY_RUNS.newest, answerFor: answers('newest') });
      const f = withRows(h, 'newest');
      await h.service.soundCalls(h.edit.id, '');
      h.rows.push({ editId: h.edit.id, stage: 'music-openings', taskId: 'task-9', request: { task_id: 'task-9', openings: f.openings } });
      await h.service.soundAnswer(h.edit.id, 'task-9');

      const kept = JSON.parse(JSON.stringify(row(h, 'sound_picks')!.answer));
      const picked = decisionOf(h, 'sound', 'sound_picks').payload;
      expect(fullOf(picked).picks).toEqual(kept);
      expect(fullOf(picked).effects).toBe(kept.effects.length);
      const answered = traced(h).find((t: any) => t.step === 'sound' && t.kind === 'output').payload;
      expect(fullOf(answered).picks).toEqual(kept);
      for (const p of [picked, answered]) {
        expect(metaOf(p).picks).toMatchObject({ seed: kept.seed, effects: { count: kept.effects.length }, dropped: { count: kept.dropped.length }, ask: { items: { count: kept.ask.items.length } } });
      }
    });

    it('does nothing a second time: the same task, the same row, no new model call', async () => {
      const h = build({ id: REPLAY_RUNS.newest, answerFor: answers('newest') });
      const f = withRows(h, 'newest');
      const first = await h.service.soundCalls(h.edit.id, '');
      const again = await h.service.soundCalls(h.edit.id, '');
      h.rows.push({ editId: h.edit.id, stage: 'music-openings', taskId: 'task-9', request: { task_id: 'task-9', openings: f.openings } });
      await h.service.soundAnswer(h.edit.id, 'task-9');
      await h.service.soundAnswer(h.edit.id, 'task-9');

      expect(again).toEqual(first);
      expect(h.model.ask).toHaveBeenCalledTimes(2);
      expect(h.rows.filter((r) => r.stage === 'sound_picks')).toHaveLength(1);
      expect(h.rows.filter((r) => r.stage === 'sound')).toHaveLength(1);
    });

    it('counts a candidate the phone did not report as undecodable: the first candidate is taken at its start point', async () => {
      const h = build({ id: REPLAY_RUNS.newest, answerFor: answers('newest') });
      withRows(h, 'newest');
      const { ask } = await h.service.soundCalls(h.edit.id, '');

      await h.service.soundAnswer(h.edit.id, undefined);

      expect(row(h, 'sound')!.answer.music).toMatchObject({ file_id: (ask!.items[0] as any).file_id, starts_in_track_s: (ask!.items[0] as any).start_s });
    });

    it('skips failed music candidates, traces an error row for super admin, and returns music=null when all are skipped', async () => {
      const h = build({ id: REPLAY_RUNS.newest, answerFor: answers('newest') });
      withRows(h, 'newest');
      const { ask } = await h.service.soundCalls(h.edit.id, '');
      const skipped = ask!.items.map((it: any) => ({ file_id: it.file_id, reason: 'http_500', status: 500 }));
      h.rows.push({ editId: h.edit.id, stage: 'music-openings', taskId: 'task-9', request: { task_id: 'task-9', openings: [], skipped } });

      await h.service.soundAnswer(h.edit.id, 'task-9');

      expect(row(h, 'sound')!.answer.music).toBeNull();
      const err = traced(h).find((t: any) => t.step === 'sound' && t.kind === 'error');
      expect(err).toMatchObject({ ok: false, payload: { code: 'sound_resources_majority_failed', failed: skipped.length, total: skipped.length } });
    });

    it('has no moments call at Basic (music only) and no Clef parts in the music prompt', async () => {
      const h = build({ level: 'basic', answerFor: answers('newest') });
      withRows(h, 'newest', { clef: false });

      const { ask } = await h.service.soundCalls(h.edit.id, '');
      await h.service.soundAnswer(h.edit.id, undefined);

      expect(calls(h)).toEqual([expect.objectContaining({ call: 'music', prompt: expect.not.stringContaining('HOW THE SPEAKER COMES ACROSS') })]);
      expect(row(h, 'sound_picks')!.answer.effects).toEqual([]);
      expect(ask?.kind).toBe('measure_openings');
      expect(row(h, 'sound')!.answer.effects).toEqual([]);
      expect(row(h, 'sound')!.answer.music).toMatchObject({ music_db: -16, duck_db: 6 });
    });

    it('leaves out the call of a part whose switch is off: no music asks nothing of the phone, no effects asks no moments', async () => {
      const noMusic = build({ answerFor: answers('newest'), request: { activity_map: [], facecam_track: [], switches: { music_bed: false } } });
      withRows(noMusic, 'newest');
      const { ask } = await noMusic.service.soundCalls(noMusic.edit.id, '');
      await noMusic.service.soundAnswer(noMusic.edit.id, undefined);

      expect(calls(noMusic).map((c: any) => c.call)).toEqual(['moments']);
      expect(ask).toBeNull();
      expect(row(noMusic, 'sound')!.answer.music).toBeNull();
      expect(row(noMusic, 'sound')!.answer.effects.length).toBeGreaterThan(0);

      for (const request of [
        { activity_map: [], facecam_track: [], switches: { sound_effects: false } },
        { activity_map: [], facecam_track: [], options: { sound_effects: false } },
      ]) {
        const noEffects = build({ answerFor: answers('newest'), request });
        withRows(noEffects, 'newest');
        await noEffects.service.soundCalls(noEffects.edit.id, '');
        expect(calls(noEffects).map((c: any) => c.call)).toEqual(['music']);
      }
    });

    it('makes no call and no sound when both parts are off, and keeps the inhales to turn down', async () => {
      const h = build({ id: REPLAY_RUNS.newest, answerFor: answers('newest'), request: { activity_map: [], facecam_track: [], switches: { music_bed: false, sound_effects: false } } });
      const f = withRows(h, 'newest');

      const { ask } = await h.service.soundCalls(h.edit.id, '');
      await h.service.soundAnswer(h.edit.id, undefined);

      expect(h.model.ask).not.toHaveBeenCalled();
      expect(ask).toBeNull();
      expect(row(h, 'sound')!.answer).toEqual({ seed: f.seed, effects: [], music: null, inhales_ducked_s: f.saved.inhales_ducked_s });
      expect(traced(h)).toContainEqual(expect.objectContaining({ step: 'sound', kind: 'decision', payload: expect.objectContaining({ decision: 'sound_off', reason_code: 'switches_off' }) }));
    });

    it('has no sound without AI_EDIT_SOUNDS_BASE_URL (no file could be served): no model call, a traced decision, an empty answer', async () => {
      delete process.env.AI_EDIT_SOUNDS_BASE_URL;
      const h = build({ answerFor: answers('newest') });
      withRows(h, 'newest');

      const { ask } = await h.service.soundCalls(h.edit.id, '');
      await h.service.soundAnswer(h.edit.id, undefined);

      expect(h.model.ask).not.toHaveBeenCalled();
      expect(ask).toBeNull();
      expect(row(h, 'sound')!.answer).toMatchObject({ effects: [], music: null });
      expect(traced(h)).toContainEqual(expect.objectContaining({ step: 'sound', kind: 'decision', payload: expect.objectContaining({ decision: 'sound_off', reason_code: 'base_url_missing' }) }));
    });

    it('asks again with the same request when an answer is no usable JSON of the shape, and keeps nothing', async () => {
      const bad = build({ answerFor: (call) => (call === 'moments' ? 'Sorry, no.' : answers('newest')(call)) });
      withRows(bad, 'newest');

      await expect(bad.service.soundCalls(bad.edit.id, '')).rejects.toBeInstanceOf(Error);

      expect(row(bad, 'sound_picks')).toBeUndefined();
      expect(traced(bad)).toContainEqual(expect.objectContaining({ step: 'sound', kind: 'error', ok: false }));

      const boom = new Error('x');
      boom.name = 'APIConnectionError';
      const down = build({ answerFor: () => boom });
      withRows(down, 'newest');
      await expect(down.service.soundCalls(down.edit.id, '')).rejects.toBe(boom);
      expect(row(down, 'sound_picks')).toBeUndefined();
    });

    it('fails without a retry when the request, the plan or the picks are missing', async () => {
      const none = build();
      await expect(none.service.soundCalls(none.edit.id, '')).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_sound_request_missing' });

      const noPlan = build();
      noPlan.rows.push({ editId: noPlan.edit.id, stage: 'sound-request', taskId: '', request: { duration_s: 50, voice_lufs: -18 } });
      await expect(noPlan.service.soundCalls(noPlan.edit.id, '')).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_plan_inputs_missing' });

      await expect(build().service.soundAnswer(EDIT, undefined)).rejects.toMatchObject({ nonRetryable: true, type: 'ai_edit_sound_picks_missing' });
    });
  });
});
