// Content plan video set without a weekly plan: the session kind of a video the owner makes when the brand has no active
// plan. Needs no network, database or Temporal: the storage is an in-memory stand-in, and the generator, the credits and
// the workflow engine are stubs. Covers the start with no plan row at all (planId null, the options, a date ignored, a bad
// count refused), the one round on its own frame (saved ready, a round with no question failing the start and discarding
// the session, `answer` refused), the proposal and the revise (no date, no facts, no direction, the default length, the
// charges on the session id), and the confirmation (nothing created, also beside an ACTIVE plan; an edit refused).
import { ContentPlanService } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.service';
import { ContentPlanSessionService } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.session.service';
import { PlanSessionKinds } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.session.kind';
import { VideoSetFreeSessionKind } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.video.set.free.kind';
import { stableJson } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.rules';
import { VIDEO_SET_FREE_ROUND_FIELD_HINTS } from '@gitroom/nestjs-libraries/database/prisma/content-plan/prompts';

jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.repository',
  () => ({ ContentPlanRepository: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.session.repository',
  () => ({ ContentPlanSessionRepository: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/credits/credits.service',
  () => ({ CreditsService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.service',
  () => ({ AccountsService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/brands/brands.repository',
  () => ({ BrandsRepository: class {} })
);
jest.mock('nestjs-temporal-core', () => ({ TemporalService: class {} }));

const ORG = 'org-1';
const org = { id: ORG, name: 'Bakery', locale: 'en', timezone: 'UTC', users: [{ role: 'ADMIN' }] } as any;

// One video as the stubbed generator writes it (no date).
const written = (index: number) => ({
  ref: `v${index + 1}`,
  title: `Video ${index + 1}`,
  why: 'It helps',
  beats: [
    { hook: 'one', say: 'say one' },
    { hook: 'two', say: 'say two' },
  ],
  closingLine: 'bye',
});

// The storage of the plan: by default the workspace has no plan row at all. Every call is counted, so a test can prove
// that this kind never reads or makes a plan.
class FakeRepository {
  plan: any = null;
  ensure = jest.fn(async () => this.plan);
  findByOrganization = jest.fn(async (id: string) => (id === ORG ? this.plan : null));
  findWithOrganization = jest.fn(async () => this.plan);
  createSessionVideos = jest.fn(async () => ({ count: 0 }));
}

// The storage of the sessions, in memory.
class FakeSessionRepository {
  sessions: any[] = [];
  roundRows: any[] = [];

  private find = (id: string) => this.sessions.find((row) => row.id === id);

  findByOrganization = async (organizationId: string, id: string) =>
    this.sessions.find((row) => row.id === id && row.organizationId === organizationId) ?? null;
  findWithOrganization = async (id: string) => {
    const row = this.find(id);
    return (
      row && {
        ...row,
        organization: { id: row.organizationId, name: 'Bakery', locale: 'en', timezone: 'UTC' },
      }
    );
  };
  create = async (session: any) => {
    const row = {
      ...session,
      id: `session-${this.sessions.length + 1}`,
      status: 'ASKING',
      summary: null,
      proposal: null,
      proposalVersion: 0,
      proposalTurns: null,
      busy: 'round',
      notice: null,
      confirmedAt: null,
    };
    this.sessions.push(row);
    return row;
  };
  update = async (id: string, data: any) => Object.assign(this.find(id), data);
  claimBusy = async (id: string, busy: string) => {
    if (this.find(id).busy) {
      return false;
    }
    this.find(id).busy = busy;
    return true;
  };
  release = async (id: string, data: any = {}) => Object.assign(this.find(id), data, { busy: null });
  rounds = async (sessionId: string) =>
    this.roundRows.filter((row) => row.sessionId === sessionId).sort((a, b) => a.index - b.index);
  latestRound = async (sessionId: string) => (await this.rounds(sessionId)).slice(-1)[0] ?? null;
  saveRound = async (round: any) => {
    this.roundRows.push({ ...round, id: `round-${round.index}`, answers: null });
    this.find(round.sessionId).summary = round.summary;
  };
  saveAnswers = async (sessionId: string, roundId: string, answers: any) => {
    this.roundRows.find((row) => row.id === roundId && row.sessionId === sessionId).answers = answers;
  };
  saveProposal = async (id: string, saved: any) => {
    const row = this.find(id);
    if (row.busy !== 'proposal' || row.status !== 'PROPOSING') {
      return false;
    }
    Object.assign(row, {
      status: 'PROPOSED',
      proposal: saved.proposal,
      proposalVersion: saved.proposalVersion,
      proposalTurns: saved.proposalTurns,
      busy: null,
      notice: null,
    });
    return true;
  };
}

// The one round of this kind: what was understood and the detail questions, as the stubbed generator answers it (the
// model says "not ready", the kind saves it ready anyway).
const questionRound = (overrides: Record<string, unknown> = {}) => ({
  direction: 'A video of three slides about our new loaf',
  questions: [
    {
      id: 'q1',
      text: 'Who is it for?',
      options: [
        { id: 'o1', label: 'Neighbours' },
        { id: 'o2', label: 'Tourists' },
      ],
      recommendedOptionId: 'o1',
      multiple: false,
      recommendedOptionIds: ['o1'],
    },
  ],
  readyForPlan: false,
  assistantTurn: '{"raw":"round"}',
  usage: { prompt: 1, cached: 0, completion: 1 },
  ...overrides,
});

const build = (round: Record<string, unknown> = questionRound()) => {
  const repository = new FakeRepository();
  const sessions = new FakeSessionRepository();
  const generator = {
    chatRound: jest.fn().mockResolvedValue(round),
    writeVideoSet: jest.fn(async (input: any) => ({
      videos: Array.from({ length: input.count }, (_, index) => written(index)),
      userTurn: stableJson(input.feedback ? { feedback: input.feedback } : { originalIdea: input.originalIdea }),
      assistantTurn: '{"raw":"videos"}',
      usage: { prompt: 1, cached: 0, completion: 1 },
    })),
  };
  const spend = jest.fn(async (_request: any, run: () => Promise<unknown>) => run());
  const workflowStart = jest.fn(async () => undefined);
  const temporal = { client: { getRawClient: () => ({ workflow: { start: workflowStart } }) } };
  const plans = new ContentPlanService(repository as any, generator as any, { spend } as any, temporal as any, sessions as any);
  const activePlan = jest.spyOn(plans, 'activePlan');
  const kinds = new PlanSessionKinds();
  new VideoSetFreeSessionKind(kinds, plans, sessions as any, generator as any);
  const service = new ContentPlanSessionService(sessions as any, generator as any, plans, kinds);
  return { service, plans, repository, sessions, generator, spend, workflowStart, activePlan };
};

// A session started on `options`.
const started = async (options: Record<string, unknown> = {}, round?: Record<string, unknown>) => {
  const ctx = build(round);
  const view = await ctx.service.start(org, {
    kind: 'video_set_free',
    sourceText: ' Three slides about our new loaf ',
    options,
  });
  return { ...ctx, view };
};

// A session whose proposal the job has written (version 1).
const proposed = async (options: Record<string, unknown> = {}) => {
  const ctx = await started(options);
  await ctx.service.propose(org, 'session-1', { summary: 'A video of three slides about our new loaf' });
  await ctx.service.buildProposal('session-1', null);
  return ctx;
};

const codeOf = async (call: Promise<unknown>) => {
  try {
    await call;
  } catch (err) {
    return (err as any).getResponse?.().code ?? (err as Error).name;
  }
  return undefined;
};

describe('video set without a weekly plan session kind', () => {
  describe('start', () => {
    it('makes a session with planId null and no plan row, asks the one round on its own frame, and stores the options', async () => {
      const { view, generator, sessions, repository, activePlan } = await started();
      expect(view).toMatchObject({
        kind: 'video_set_free',
        status: 'ASKING',
        options: { count: 1, countSet: false },
        busy: null,
      });
      expect(view.round?.questions).toHaveLength(1);
      expect(sessions.sessions[0]).toMatchObject({ planId: null, organizationId: ORG });
      expect(repository.ensure).not.toHaveBeenCalled();
      expect(activePlan).not.toHaveBeenCalled();
      const [frame, input, hints] = generator.chatRound.mock.calls[0];
      expect(frame).toBe('planner.frame.video_set_free_round');
      expect(hints).toBe(VIDEO_SET_FREE_ROUND_FIELD_HINTS);
      // a count the owner did not choose is not told to the AI, so it may ask about it
      expect(input.newUserTurn).toBe(stableJson({ sourceText: 'Three slides about our new loaf' }));
    });

    it('saves the round ready for the proposal even when the model said it is not', async () => {
      const { view, sessions } = await started();
      expect(view.round?.readyForPlan).toBe(true);
      expect(sessions.roundRows[0].readyForPlan).toBe(true);
    });

    it('ignores a date in the options, and keeps the count the owner chose and tells it to the round', async () => {
      const { view, generator } = await started({ date: '2026-03-12', count: 3 });
      expect(view.options).toEqual({ count: 3, countSet: true });
      expect(generator.chatRound.mock.calls[0][1].newUserTurn).toBe(
        stableJson({ sourceText: 'Three slides about our new loaf', videoCount: 3 })
      );
    });

    it('refuses a count of 0 or 8 with 400 INVALID_PLAN and makes no session', async () => {
      for (const count of [0, 8]) {
        const ctx = build();
        expect(
          await codeOf(ctx.service.start(org, { kind: 'video_set_free', sourceText: 'x', options: { count } }))
        ).toBe('INVALID_PLAN');
        expect(ctx.sessions.sessions).toHaveLength(0);
      }
    });

    it('fails the start with 502 PLAN_AI_FAILED and discards the session when the round holds no question', async () => {
      const ctx = build(questionRound({ questions: [], readyForPlan: true }));
      expect(
        await codeOf(ctx.service.start(org, { kind: 'video_set_free', sourceText: 'x' }))
      ).toBe('PLAN_AI_FAILED');
      expect(ctx.sessions.sessions[0]).toMatchObject({ status: 'DISCARDED', busy: null });
      expect(ctx.sessions.roundRows).toHaveLength(0);
    });

    it('books the round on plan.setup_round with the session id as scope', async () => {
      const { spend } = await started();
      expect(spend.mock.calls[0][0]).toMatchObject({
        actionKey: 'plan.setup_round',
        metadata: { planId: 'session-1' },
      });
    });
  });

  describe('answer', () => {
    it('is refused with 409 ROUND_STALE and asks the model nothing', async () => {
      const { service, generator, sessions } = await started();
      expect(
        await codeOf(service.answer(org, 'session-1', { roundId: 'round-0', summary: 's', answers: [] }))
      ).toBe('ROUND_STALE');
      expect(generator.chatRound).toHaveBeenCalledTimes(1);
      expect(sessions.sessions[0].busy).toBeNull();
    });
  });

  describe('propose and revise', () => {
    it('writes the videos with no date, no facts, no direction and the answers of the round, charged on plan.instant with the session id', async () => {
      const { service, generator, spend, workflowStart, sessions } = await started({ count: 2 });
      const view = await service.propose(org, 'session-1', {
        summary: 'A video of three slides about our new loaf',
        answers: [{ questionId: 'q1', optionId: 'o2' }],
      });
      expect(view.status).toBe('PROPOSING');
      expect(workflowStart).toHaveBeenCalledWith(
        'contentPlanJobWorkflow',
        expect.objectContaining({ args: [{ kind: 'session_proposal', id: 'session-1' }] })
      );
      await service.buildProposal('session-1', null);
      expect(generator.writeVideoSet).toHaveBeenCalledTimes(1);
      const input = generator.writeVideoSet.mock.calls[0][0];
      expect(input).toMatchObject({
        orgId: ORG,
        name: 'Bakery',
        locale: 'en',
        direction: null,
        facts: null,
        originalIdea: 'Three slides about our new loaf',
        clarifications: [{ round: 1, question: 'Who is it for?', answer: 'Tourists' }],
        userEditedBrief: null,
        count: 2,
        countFixed: true,
        turns: [],
        feedback: null,
      });
      expect(spend).toHaveBeenLastCalledWith(
        expect.objectContaining({ actionKey: 'plan.instant', metadata: expect.objectContaining({ planId: 'session-1' }) }),
        expect.any(Function)
      );
      expect(sessions.sessions[0].planId).toBeNull();
      const done = await service.view(org, 'session-1');
      expect(done.status).toBe('PROPOSED');
      expect(done.proposal).toEqual({ videos: [written(0), written(1)] });
      expect((done.proposal as any).videos[0]).not.toHaveProperty('date');
    });

    it('writes one video by default and tells the writer the owner did not fix the count', async () => {
      const { generator } = await proposed();
      expect(generator.writeVideoSet.mock.calls[0][0]).toMatchObject({ count: 1, countFixed: false });
    });

    it('fails the proposal job without a summary', async () => {
      const { service, sessions } = await started();
      sessions.sessions[0].summary = null;
      sessions.sessions[0].status = 'PROPOSING';
      sessions.sessions[0].busy = 'proposal';
      await expect(service.buildProposal('session-1', null)).rejects.toThrow('The session has no summary');
    });

    it('frees the session and sets the notice when the writer fails', async () => {
      const { service, generator } = await started();
      generator.writeVideoSet.mockRejectedValueOnce(new Error('boom'));
      await service.propose(org, 'session-1', { summary: 'A video' });
      await expect(service.buildProposal('session-1', null)).rejects.toThrow('boom');
      await service.sessionFailed('session-1');
      expect(await service.view(org, 'session-1')).toMatchObject({ status: 'ASKING', busy: null, notice: 'proposal_failed' });
    });

    it("sends the owner's feedback as the next turn, with no answers, and writes the set again", async () => {
      const { service, generator, workflowStart, spend } = await proposed({ count: 2 });
      const view = await service.revise(org, 'session-1', { proposalVersion: 1, feedback: 'Make it shorter' });
      expect(view.status).toBe('PROPOSING');
      expect(workflowStart).toHaveBeenLastCalledWith(
        'contentPlanJobWorkflow',
        expect.objectContaining({ args: [{ kind: 'session_revise', id: 'session-1', feedback: 'Make it shorter' }] })
      );
      await service.buildProposal('session-1', 'Make it shorter');
      const input = generator.writeVideoSet.mock.calls[1][0];
      expect(input).toMatchObject({ feedback: 'Make it shorter', clarifications: [], userEditedBrief: null, direction: null, facts: null });
      expect(input.turns).toHaveLength(2);
      expect(spend).toHaveBeenLastCalledWith(
        expect.objectContaining({ actionKey: 'plan.instant' }),
        expect.any(Function)
      );
      const done = await service.view(org, 'session-1');
      expect(done).toMatchObject({ status: 'PROPOSED', proposalVersion: 2 });
    });
  });

  describe('confirm', () => {
    it('ends the session DONE and creates nothing on the server', async () => {
      const { service, repository } = await proposed();
      const view = await service.confirm(org, 'session-1', { proposalVersion: 1 });
      expect(view.status).toBe('DONE');
      expect(repository.createSessionVideos).not.toHaveBeenCalled();
      expect(repository.ensure).not.toHaveBeenCalled();
    });

    it('creates nothing also when the workspace has an ACTIVE plan', async () => {
      const ctx = await proposed();
      ctx.repository.plan = { id: 'plan-1', organizationId: ORG, status: 'ACTIVE' };
      const view = await ctx.service.confirm(org, 'session-1', { proposalVersion: 1 });
      expect(view.status).toBe('DONE');
      expect(ctx.repository.createSessionVideos).not.toHaveBeenCalled();
    });

    it('refuses an edit with 400 INVALID_PLAN and leaves the session proposed', async () => {
      const { service, sessions } = await proposed();
      expect(
        await codeOf(
          service.confirm(org, 'session-1', { proposalVersion: 1, edits: { dates: [{ ref: 'v1', date: '2026-03-12' }] } })
        )
      ).toBe('INVALID_PLAN');
      expect(sessions.sessions[0]).toMatchObject({ status: 'PROPOSED', busy: null });
    });
  });
});
