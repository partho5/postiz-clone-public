// Content plan instant ideas: the owner's own video, refined by the AI and added to the plan on a date of the owner's
// choice. Needs no network, database or Temporal: the storage is an in-memory stand-in, and the generator, the credits
// and the workflow engine are stubs. Covers a date out of range (INVALID_PLAN), a second start replacing the first draft,
// DRAFT_NOT_READY before the refine, a failed refine (notice set, plan free, credits released, draft kept), one charge
// per refine, a confirmed idea in the phone week before the AI day of the same date (kind INSTANT_IDEA, dayIndex and angle
// null; instant ideas of one date keep their order, in the web week too), hidden while the week is not READY, a past
// planned one shown as MISSED, recorded idempotent and 404 for another workspace, and the AI days, videosPerWeek and
// roadmap untouched by it. The week stamp stays the same while nothing changes and moves on a confirm, a regenerate, a
// recorded mark, a deleted idea and a new day, and is still 200 for a brand with no plan.
import { ContentPlanService } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.service';
import { addDays } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.rules';
import { PlanFacts, SLOT_DAYS } from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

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
const NOW = new Date('2026-03-10T12:00:00Z');
const TODAY = '2026-03-10';
const org = { id: ORG, name: 'Bakery', locale: 'en', timezone: 'UTC', users: [{ role: 'ADMIN' }] } as any;
const otherOrg = { ...org, id: 'org-2' };

const facts: PlanFacts = {
  whatWeDo: 'Bakes bread',
  audience: 'Neighbours',
  problems: ['p1'],
  solution: 'Fresh daily',
  objections: ['o1'],
  tone: 'Warm',
  videoSeconds: 60,
};

// The script the stubbed generator writes.
const script = {
  title: 'My own idea',
  why: 'It helps',
  beats: [
    { hook: 'one', say: 'say one' },
    { hook: 'two', say: 'say two' },
    { hook: 'three', say: 'say three' },
  ],
  closingLine: 'bye',
};

// The storage of the plan, in memory, with the behaviour the instant idea routes rely on.
class FakeRepository {
  plan: any = {
    id: 'plan-1',
    organizationId: ORG,
    status: 'ACTIVE',
    direction: 'We bake for locals',
    videosPerWeek: 3,
    facts,
    busy: null,
    notice: null,
    organization: { id: ORG, name: 'Bakery', locale: 'en', timezone: 'UTC' },
  };
  weeks: any[] = [];
  days: any[] = [];
  instants: any[] = [];
  private _id = 0;
  private _clock = 0;

  // Moves a row's updatedAt forward, as the database does on every write.
  private touch = (row: any) => {
    row.updatedAt = new Date(NOW.getTime() + (this._clock += 1000));
  };

  // A week row with the defaults of the table.
  addWeek(data: any) {
    const week = {
      id: `week-${(this._id += 1)}`,
      planId: 'plan-1',
      clusterId: 'c1',
      idea: 'An idea',
      updatedAt: NOW,
      ...data,
    };
    this.weeks.push(week);
    return week;
  }

  // A day row with the defaults of the table.
  addDay(week: any, data: any) {
    const day = {
      id: `day-${(this._id += 1)}`,
      weekId: week.id,
      organizationId: ORG,
      date: addDays(week.weekStart, data.dayIndex),
      title: `Title ${data.dayIndex}`,
      angle: 'problem',
      why: 'why',
      beats: [{ hook: 'h', say: 's' }],
      closingLine: 'bye',
      status: 'PLANNED',
      busy: false,
      version: 1,
      updatedAt: NOW,
      ...data,
    };
    this.days.push(day);
    return day;
  }

  // An instant idea row with the defaults of the table.
  addInstant(data: any) {
    const row = {
      id: `instant-${(this._id += 1)}`,
      planId: 'plan-1',
      organizationId: ORG,
      idea: 'My idea',
      date: TODAY,
      ...script,
      status: 'PLANNED',
      recordedAt: null,
      createdAt: new Date(),
      updatedAt: NOW,
      ...data,
    };
    this.instants.push(row);
    return row;
  }

  private sorted = () => [...this.weeks].sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  private withDays = (week: any) =>
    week && {
      ...week,
      days: this.days.filter((day) => day.weekId === week.id).sort((a, b) => a.dayIndex - b.dayIndex),
    };

  findByOrganization = async (id: string) => (id === ORG ? this.plan : null);
  activeThemes = async () => [];
  lastWeek = async () => this.sorted().slice(-1)[0] ?? null;
  update = async (_id: string, data: any) => {
    Object.assign(this.plan, data);
  };
  claimBusy = async (_id: string, busy: string) => {
    if (this.plan.busy) {
      return false;
    }
    this.plan.busy = busy;
    return true;
  };
  release = async (_id: string, data: any = {}) => {
    Object.assign(this.plan, data, { busy: null });
  };
  currentWeekWithDays = async (_id: string, from: string, to: string) =>
    this.withDays(
      this.sorted()
        .filter((week) => week.weekStart >= from && week.weekStart <= to)
        .slice(-1)[0] ?? null
    );
  dayOfOrganization = async (orgId: string, dayId: string) =>
    this.days.find((day) => day.id === dayId && day.organizationId === orgId) ?? null;
  markRecorded = async (orgId: string, dayId: string, at: Date, recordedById?: string) => {
    const day = this.days.find((known) => known.id === dayId && known.organizationId === orgId);
    if (day && day.status !== 'RECORDED') {
      Object.assign(day, {
        status: 'RECORDED',
        busy: false,
        recordedAt: at,
        recordedById: recordedById ?? null,
        version: day.version + 1,
      });
      this.touch(day);
    }
  };
  holdDays = async (ids: string[]) => {
    this.days.forEach((day) => {
      if (ids.includes(day.id) && day.status === 'PLANNED') {
        day.busy = true;
        this.touch(day);
      }
    });
  };
  openDraft = async (orgId: string) =>
    this.instants.find((row) => row.organizationId === orgId && row.status === 'DRAFT') ?? null;
  createDraft = async (planId: string, organizationId: string, idea: string, date: string) => {
    this.instants = this.instants.filter((row) => !(row.organizationId === organizationId && row.status === 'DRAFT'));
    return this.addInstant({
      planId,
      organizationId,
      idea,
      date,
      title: '',
      why: '',
      beats: [],
      closingLine: '',
      status: 'DRAFT',
    });
  };
  instantForWrite = async (id: string) => {
    const row = this.instants.find((known) => known.id === id);
    return row ? { ...row, plan: this.plan } : null;
  };
  getInstantIdea = async (orgId: string, id: string) =>
    this.instants.find((row) => row.id === id && row.organizationId === orgId) ?? null;
  saveRefined = async (orgId: string, id: string, refined: any) => {
    const row = this.instants.find((known) => known.id === id && known.organizationId === orgId);
    if (!row || row.status !== 'DRAFT') {
      return false;
    }
    Object.assign(row, refined);
    return true;
  };
  confirm = async (orgId: string, id: string) => {
    const row = this.instants.find((known) => known.id === id && known.organizationId === orgId);
    if (!row || row.status !== 'DRAFT' || !row.title) {
      return false;
    }
    row.status = 'PLANNED';
    this.touch(row);
    return true;
  };
  markInstantRecorded = async (orgId: string, id: string, at: Date, recordedById?: string) => {
    const row = this.instants.find((known) => known.id === id && known.organizationId === orgId);
    if (row && ['PLANNED', 'MISSED'].includes(row.status)) {
      Object.assign(row, { status: 'RECORDED', recordedAt: at, recordedById: recordedById ?? null });
      this.touch(row);
    }
  };
  saveInstantBeats = jest.fn(async (orgId: string, id: string, beats: any[]) => {
    const row = this.instants.find((known) => known.id === id && known.organizationId === orgId);
    if (!row || !['PLANNED', 'MISSED'].includes(row.status)) {
      return false;
    }
    row.beats = beats;
    this.touch(row);
    return true;
  });
  instantIdeasBetween = async (orgId: string, from: string, to: string) =>
    this.instants
      .filter((row) => row.organizationId === orgId && row.status !== 'DRAFT' && row.date >= from && row.date <= to)
      .sort((a, b) => a.date.localeCompare(b.date));
  weekChange = async (_id: string, orgId: string, from: string, to: string) => {
    const week = this.sorted()
      .filter((known) => known.weekStart >= from && known.weekStart <= to)
      .slice(-1)[0] ?? null;
    const days = week ? this.days.filter((day) => day.weekId === week.id) : [];
    const instantFrom = week ? week.weekStart : to;
    const instant = this.instants.filter(
      (row) =>
        row.organizationId === orgId &&
        row.status !== 'DRAFT' &&
        row.date >= instantFrom &&
        row.date <= addDays(instantFrom, 6)
    );
    const newest = (rows: any[]) =>
      rows.length ? new Date(Math.max(...rows.map((row) => row.updatedAt.getTime()))) : null;
    return {
      week: week && { id: week.id, weekStart: week.weekStart, status: week.status, updatedAt: week.updatedAt },
      daysUpdatedAt: newest(days),
      dayCount: days.length,
      instantUpdatedAt: newest(instant),
      instantCount: instant.length,
    };
  };
  purgeStaleDrafts = jest.fn(async () => ({ count: 0 }));
  activePlans = async () => [];
}

const build = () => {
  const repository = new FakeRepository();
  const start = jest.fn(async () => undefined);
  const temporal = { client: { getRawClient: () => ({ workflow: { start } }) } };
  const generator = {
    writeInstantIdea: jest.fn(async (_input: any) => ({
      day: script,
      usage: { prompt: 1, cached: 0, completion: 1 },
    })),
    writeWeek: jest.fn(),
    writeDay: jest.fn(),
    writeIdeas: jest.fn(),
  };
  // the credit engine: one reservation per call, committed when the call ends, released when it throws
  const ledger = { reserved: 0, committed: 0, released: 0, keys: [] as string[] };
  const spend = jest.fn(async (request: any, run: () => Promise<unknown>) => {
    ledger.reserved += 1;
    ledger.keys.push(request.actionKey);
    try {
      const result = await run();
      ledger.committed += 1;
      return result;
    } catch (err) {
      ledger.released += 1;
      throw err;
    }
  });
  const service = new ContentPlanService(
    repository as any,
    generator as any,
    { spend } as any,
    temporal as any,
    { findOpen: async () => null, rounds: async () => [] } as any
  );
  return { service, repository, generator, ledger, start };
};

// The current week (it started 2 days ago), READY, with 3 planned days (today - 2, today, today + 2), and the last week of
// the roadmap 11 weeks ahead.
const readyWeek = (repository: FakeRepository, extra = {}) => {
  const week = repository.addWeek({ weekStart: addDays(TODAY, -2), status: 'READY', ...extra });
  SLOT_DAYS[3].forEach((dayIndex) => repository.addDay(week, { dayIndex }));
  repository.addWeek({ weekStart: addDays(TODAY, -2 + 77), status: 'IDEA' });
  return week;
};

describe('ContentPlanService instant ideas', () => {
  beforeAll(() => {
    // only Date is faked
    jest.useFakeTimers({
      now: NOW,
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  describe('startInstantIdea', () => {
    it('starts the job, holds the plan as instant and answers the plan view with the open draft', async () => {
      const { service, repository, start } = build();
      readyWeek(repository);
      const view = await service.startInstantIdea(org, { idea: 'Show our new loaf', date: addDays(TODAY, 3) });
      expect(view.busy).toBe('instant');
      expect(view.instantDraft).toMatchObject({
        idea: 'Show our new loaf',
        date: addDays(TODAY, 3),
        title: '',
        status: 'DRAFT',
      });
      expect(start).toHaveBeenCalledWith(
        'contentPlanJobWorkflow',
        expect.objectContaining({
          workflowId: `content_plan_instant_${view.instantDraft?.id}`,
          args: [{ kind: 'instant', id: view.instantDraft?.id }],
        })
      );
    });

    it('refuses a date before today or after the end of the last roadmap week with INVALID_PLAN', async () => {
      const { service, repository, start } = build();
      readyWeek(repository);
      const last = addDays(TODAY, -2 + 77 + 6);
      for (const date of [addDays(TODAY, -1), addDays(last, 1)]) {
        await expect(service.startInstantIdea(org, { idea: 'x', date })).rejects.toMatchObject({
          response: { code: 'INVALID_PLAN' },
          status: 400,
        });
      }
      await expect(service.startInstantIdea(org, { idea: 'x', date: last })).resolves.toBeDefined();
      expect(start).toHaveBeenCalledTimes(1);
    });

    it('answers 409 PLAN_NOT_ACTIVE for a plan that is not confirmed, and 409 PLAN_BUSY while one is being refined', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      repository.plan.status = 'SETUP';
      await expect(service.startInstantIdea(org, { idea: 'x', date: TODAY })).rejects.toMatchObject({
        response: { code: 'PLAN_NOT_ACTIVE' },
      });
      repository.plan.status = 'ACTIVE';
      await service.startInstantIdea(org, { idea: 'x', date: TODAY });
      await expect(service.startInstantIdea(org, { idea: 'y', date: TODAY })).rejects.toMatchObject({
        response: { code: 'PLAN_BUSY' },
      });
    });

    it('replaces the open draft when it is started again', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const first = await service.startInstantIdea(org, { idea: 'First', date: TODAY });
      await service.refineInstantIdea(first.instantDraft?.id as string);
      const second = await service.startInstantIdea(org, { idea: 'Second', date: addDays(TODAY, 1) });
      expect(repository.instants).toHaveLength(1);
      expect(second.instantDraft).toMatchObject({ idea: 'Second', title: '' });
      expect(second.instantDraft?.id).not.toBe(first.instantDraft?.id);
    });
  });

  describe('refineInstantIdea', () => {
    it('writes the script from the idea only, saves it, frees the plan and charges once', async () => {
      const { service, repository, generator, ledger } = build();
      readyWeek(repository);
      const started = await service.startInstantIdea(org, { idea: 'Show our new loaf', date: TODAY });
      await service.refineInstantIdea(started.instantDraft?.id as string);
      expect(generator.writeInstantIdea).toHaveBeenCalledTimes(1);
      const input = generator.writeInstantIdea.mock.calls[0][0];
      expect(input).toMatchObject({ orgId: ORG, idea: 'Show our new loaf', direction: 'We bake for locals' });
      expect(Object.keys(input)).not.toContain('angle');
      expect(repository.plan.busy).toBeNull();
      expect((await service.view(org)).instantDraft).toMatchObject({ title: 'My own idea', status: 'DRAFT' });
      expect(ledger).toMatchObject({ reserved: 1, committed: 1, released: 0, keys: ['plan.instant'] });
    });

    it('only frees the plan when it runs again after it saved its answer', async () => {
      const { service, repository, generator, ledger } = build();
      readyWeek(repository);
      const started = await service.startInstantIdea(org, { idea: 'x', date: TODAY });
      const id = started.instantDraft?.id as string;
      await service.refineInstantIdea(id);
      repository.plan.busy = 'instant';
      await service.refineInstantIdea(id);
      expect(generator.writeInstantIdea).toHaveBeenCalledTimes(1);
      expect(ledger.reserved).toBe(1);
      expect(repository.plan.busy).toBeNull();
    });

    it('releases the credits and throws when the model fails; the failure path frees the plan, sets the notice and keeps the draft', async () => {
      const { service, repository, generator, ledger } = build();
      readyWeek(repository);
      generator.writeInstantIdea.mockRejectedValueOnce(new Error('boom'));
      const started = await service.startInstantIdea(org, { idea: 'Keep me', date: addDays(TODAY, 2) });
      const id = started.instantDraft?.id as string;
      await expect(service.refineInstantIdea(id)).rejects.toThrow('boom');
      expect(ledger).toMatchObject({ reserved: 1, committed: 0, released: 1 });
      expect(repository.plan.busy).toBe('instant');
      await service.instantFailed(id);
      const view = await service.view(org);
      expect(view.busy).toBeNull();
      expect(view.notice).toBe('instant_failed');
      expect(view.instantDraft).toMatchObject({ id, idea: 'Keep me', date: addDays(TODAY, 2), title: '' });
      // Try again re-POSTs the same idea and clears the notice
      const again = await service.startInstantIdea(org, { idea: 'Keep me', date: addDays(TODAY, 2) });
      expect(again.notice).toBeNull();
    });
  });

  describe('confirmInstantIdea', () => {
    it('answers 409 DRAFT_NOT_READY before the refine and while the plan is still refining', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const started = await service.startInstantIdea(org, { idea: 'x', date: TODAY });
      await expect(service.confirmInstantIdea(org, started.instantDraft?.id as string)).rejects.toMatchObject({
        response: { code: 'DRAFT_NOT_READY' },
        status: 409,
      });
    });

    it('adds the refined draft to the plan and answers the same view when it is confirmed again', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const started = await service.startInstantIdea(org, { idea: 'x', date: addDays(TODAY, 1) });
      const id = started.instantDraft?.id as string;
      await service.refineInstantIdea(id);
      const first = await service.confirmInstantIdea(org, id);
      expect(first).toMatchObject({ id, status: 'PLANNED', title: 'My own idea', date: addDays(TODAY, 1) });
      expect(await service.confirmInstantIdea(org, id)).toEqual(first);
      expect((await service.view(org)).instantDraft).toBeNull();
    });

    it("answers 404 DAY_NOT_FOUND for another workspace's draft", async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const row = repository.addInstant({ status: 'DRAFT' });
      repository.findByOrganization = async () => repository.plan;
      await expect(service.confirmInstantIdea(otherOrg, row.id)).rejects.toMatchObject({
        response: { code: 'DAY_NOT_FOUND' },
        status: 404,
      });
    });
  });

  describe('the week', () => {
    it('shows a confirmed idea in the phone week before the AI day of the same date, as an instant idea', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const started = await service.startInstantIdea(org, { idea: 'x', date: TODAY });
      const id = started.instantDraft?.id as string;
      await service.refineInstantIdea(id);
      await service.confirmInstantIdea(org, id);
      const { week } = await service.phoneWeek(org);
      expect(week?.days.map((day) => day.kind)).toEqual(['PLANNED', 'INSTANT_IDEA', 'PLANNED', 'PLANNED']);
      expect(week?.days[1]).toEqual({
        id,
        kind: 'INSTANT_IDEA',
        date: TODAY,
        dayIndex: null,
        title: 'My own idea',
        angle: null,
        why: 'It helps',
        beats: script.beats,
        closingLine: 'bye',
        status: 'PLANNED',
        version: 0,
      });
      expect(week?.days[2].date).toBe(TODAY);
    });

    it('puts instant ideas of one date before the AI day of that date and in their own order, in the phone week and the web week', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const first = repository.addInstant({ date: TODAY, title: 'First' });
      const second = repository.addInstant({ date: TODAY, title: 'Second' });
      const earlier = repository.addInstant({ date: addDays(TODAY, -2), title: 'Earlier' });
      const later = repository.addInstant({ date: addDays(TODAY, 3), title: 'Later' });
      const aiToday = repository.days[1].id;
      const phone = await service.phoneWeek(org);
      const web = await service.currentWeek(org);
      for (const days of [phone.week?.days, web?.days]) {
        expect(days?.map((day) => day.id)).toEqual([
          earlier.id,
          repository.days[0].id,
          first.id,
          second.id,
          aiToday,
          repository.days[2].id,
          later.id,
        ]);
        expect(days?.map((day) => day.date)).toEqual([...(days?.map((day) => day.date) ?? [])].sort());
      }
    });

    it('puts an instant idea of an earlier date before the later AI day, and shows it in the web week too', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      repository.addInstant({ date: addDays(TODAY, 1) });
      const phone = await service.phoneWeek(org);
      expect(phone.week?.days.map((day) => day.date)).toEqual([
        addDays(TODAY, -2),
        TODAY,
        addDays(TODAY, 1),
        addDays(TODAY, 2),
      ]);
      const web = await service.currentWeek(org);
      expect(web?.days.map((day) => day.kind)).toEqual(['PLANNED', 'PLANNED', 'INSTANT_IDEA', 'PLANNED']);
      expect(web?.days[2]).toMatchObject({ dayIndex: null, angle: null, busy: false, version: 0 });
    });

    it('does not show a draft or an idea of another week, and still shows instant ideas when the week is not READY', async () => {
      const { service, repository } = build();
      const week = readyWeek(repository);
      repository.addInstant({ status: 'DRAFT', date: TODAY });
      repository.addInstant({ date: addDays(TODAY, 20) });
      expect((await service.phoneWeek(org)).week?.days.every((day) => day.kind === 'PLANNED')).toBe(true);
      const added = repository.addInstant({ date: TODAY });
      for (const status of ['IDEA', 'GENERATING', 'FAILED']) {
        week.status = status;
        const days = (await service.phoneWeek(org)).week?.days;
        expect(days?.map((day) => [day.id, day.kind])).toEqual([[added.id, 'INSTANT_IDEA']]);
      }
    });

    it('returns instant ideas in a fallback week when no PlanWeek covers today, and null when there are none', async () => {
      const { service, repository } = build();
      expect((await service.phoneWeek(org)).week).toBeNull();
      const row = repository.addInstant({ date: TODAY });
      const phone = await service.phoneWeek(org);
      expect(phone.week).toMatchObject({
        id: `instant:${TODAY}`,
        weekStart: TODAY,
        weekEnd: addDays(TODAY, 6),
        idea: '',
        status: 'READY',
      });
      expect(phone.week?.days.map((day) => [day.id, day.kind])).toEqual([[row.id, 'INSTANT_IDEA']]);
    });

    it('shows a planned idea whose date has passed as MISSED without writing it', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const row = repository.addInstant({ date: addDays(TODAY, -1) });
      const instant = (await service.phoneWeek(org)).week?.days.find((day) => day.kind === 'INSTANT_IDEA');
      expect(instant?.status).toBe('MISSED');
      expect(row.status).toBe('PLANNED');
    });
  });

  describe('recorded', () => {
    it('marks an instant idea recorded, answers the same 200 twice, and leaves the AI days alone', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const row = repository.addInstant({ date: TODAY });
      const first = await service.recorded(org, row.id);
      const second = await service.recorded(org, row.id);
      expect(first).toMatchObject({ id: row.id, kind: 'INSTANT_IDEA', status: 'RECORDED' });
      expect(second).toEqual(first);
      expect(row.recordedAt).toBeInstanceOf(Date);
      expect(repository.days.every((day) => day.status === 'PLANNED' && day.version === 1)).toBe(true);
    });

    it("answers 404 DAY_NOT_FOUND for another workspace's idea and for a draft", async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const row = repository.addInstant({});
      const draft = repository.addInstant({ status: 'DRAFT' });
      await expect(service.recorded(otherOrg, row.id)).rejects.toMatchObject({
        response: { code: 'DAY_NOT_FOUND' },
        status: 404,
      });
      await expect(service.recorded(org, draft.id)).rejects.toMatchObject({ response: { code: 'DAY_NOT_FOUND' } });
    });

    it('still marks an AI day', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const day = repository.days[0];
      expect((await service.recorded(org, day.id)).status).toBe('RECORDED');
    });

    it('keeps the user who reported the recording, of a day and of an instant idea, and none without a user', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const row = repository.addInstant({ date: TODAY });
      const day = repository.days[0];
      const other = repository.days[1];
      await service.recorded(org, row.id, 'user-1');
      await service.recorded(org, day.id, 'user-2');
      await service.recorded(org, other.id);
      expect(row).toMatchObject({ recordedById: 'user-1' });
      expect(day).toMatchObject({ recordedById: 'user-2' });
      expect(other).toMatchObject({ recordedById: null });
    });
  });

  describe('saveInstantBeats (TSI-03)', () => {
    const edited = [
      { hook: 'new first', say: 'say it slowly' },
      { hook: 'new second', say: '' },
    ];

    it('replaces the beats, keeps the title and the closing line, answers { id, beats }, and moves the week stamp', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const row = repository.addInstant({ date: TODAY });
      const before = (await service.weekStamp(org)).stamp;
      const answer = await service.saveInstantBeats(org, row.id, { beats: edited });
      expect(answer).toEqual({ id: row.id, beats: edited });
      expect(row.beats).toEqual(edited);
      expect(row).toMatchObject({ title: script.title, closingLine: script.closingLine, status: 'PLANNED' });
      expect((await service.weekStamp(org)).stamp).not.toBe(before);
      // the website's week now shows the edited topics
      const { week } = await service.phoneWeek(org);
      expect(week?.days.find((day) => day.id === row.id)?.beats).toEqual(edited);
    });

    it('trims the texts, and a say may be empty', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const row = repository.addInstant({ date: TODAY });
      const answer = await service.saveInstantBeats(org, row.id, { beats: [{ hook: '  hello  ', say: '  ' }] });
      expect(answer.beats).toEqual([{ hook: 'hello', say: '' }]);
    });

    it('latest edit wins and the same beats again write nothing, so the stamp stays', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const row = repository.addInstant({ date: TODAY });
      await service.saveInstantBeats(org, row.id, { beats: edited });
      const stamp = (await service.weekStamp(org)).stamp;
      repository.saveInstantBeats.mockClear();
      await service.saveInstantBeats(org, row.id, { beats: edited });
      expect(repository.saveInstantBeats).not.toHaveBeenCalled();
      expect((await service.weekStamp(org)).stamp).toBe(stamp);
      await service.saveInstantBeats(org, row.id, { beats: [edited[1]] });
      expect(row.beats).toEqual([edited[1]]);
      expect((await service.weekStamp(org)).stamp).not.toBe(stamp);
    });

    it("answers 404 DAY_NOT_FOUND for another workspace's idea, an unknown id and a draft, and writes nothing", async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const row = repository.addInstant({});
      const draft = repository.addInstant({ status: 'DRAFT' });
      for (const [who, id] of [[otherOrg, row.id], [org, 'nope'], [org, draft.id]] as const) {
        await expect(service.saveInstantBeats(who, id, { beats: edited })).rejects.toMatchObject({
          status: 404,
          response: { statusCode: 404, code: 'DAY_NOT_FOUND' },
        });
      }
      expect(row.beats).toEqual(script.beats);
      expect(repository.saveInstantBeats).not.toHaveBeenCalled();
    });

    it('answers 409 PLAN_IDEA_CLOSED for a recorded idea and leaves its beats', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const row = repository.addInstant({ status: 'RECORDED' });
      await expect(service.saveInstantBeats(org, row.id, { beats: edited })).rejects.toMatchObject({
        status: 409,
        response: { statusCode: 409, code: 'PLAN_IDEA_CLOSED' },
      });
      expect(row.beats).toEqual(script.beats);
    });

    it('answers 409 PLAN_IDEA_CLOSED when the idea was recorded between the read and the write', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const row = repository.addInstant({});
      repository.saveInstantBeats.mockResolvedValueOnce(false);
      await expect(service.saveInstantBeats(org, row.id, { beats: edited })).rejects.toMatchObject({
        status: 409,
        response: { code: 'PLAN_IDEA_CLOSED' },
      });
    });

    it('answers 400 INVALID_PLAN with the failing fields for a bad body, and writes nothing', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const row = repository.addInstant({});
      const bad: unknown[] = [
        { beats: [] },
        {},
        'text',
        { beats: [{ hook: '', say: 'x' }] },
        { beats: [{ hook: 'h' }] },
        { beats: [{ hook: 'x'.repeat(201), say: '' }] },
        { beats: [{ hook: 'h', say: 'x'.repeat(2001) }] },
        { beats: [{ hook: 'h', say: '', extra: 1 }] },
        { beats: Array.from({ length: 31 }, () => ({ hook: 'h', say: '' })) },
        { beats: edited, other: true },
      ];
      for (const body of bad) {
        await expect(service.saveInstantBeats(org, row.id, body)).rejects.toMatchObject({
          status: 400,
          response: { statusCode: 400, code: 'INVALID_PLAN', fields: expect.any(Array) },
        });
      }
      await expect(service.saveInstantBeats(org, row.id, { beats: [] })).rejects.toMatchObject({
        response: { fields: [expect.objectContaining({ path: 'beats' })] },
      });
      expect(repository.saveInstantBeats).not.toHaveBeenCalled();
      expect(row.beats).toEqual(script.beats);
    });

    it('accepts the limits: 30 beats, a hook of 200 characters, a say of 2000', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const row = repository.addInstant({});
      const beats = Array.from({ length: 30 }, () => ({ hook: 'x'.repeat(200), say: 'y'.repeat(2000) }));
      await expect(service.saveInstantBeats(org, row.id, { beats })).resolves.toEqual({ id: row.id, beats });
    });

    it('makes no AI call and no charge', async () => {
      const { service, repository, generator, ledger } = build();
      readyWeek(repository);
      const row = repository.addInstant({});
      await service.saveInstantBeats(org, row.id, { beats: edited });
      expect(generator.writeInstantIdea).not.toHaveBeenCalled();
      expect(ledger.reserved).toBe(0);
    });
  });

  describe('weekStamp', () => {
    // The stamp of the week as the phone asks for it.
    const stampOf = async (service: ContentPlanService) => (await service.weekStamp(org)).stamp;

    it('is an opaque string that stays the same while nothing changes', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      repository.addInstant({ date: TODAY });
      const first = await stampOf(service);
      expect(typeof first).toBe('string');
      expect(first.length).toBeGreaterThan(0);
      expect(await stampOf(service)).toBe(first);
    });

    it('moves when an instant idea is confirmed', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const started = await service.startInstantIdea(org, { idea: 'x', date: TODAY });
      const id = started.instantDraft?.id as string;
      await service.refineInstantIdea(id);
      const before = await stampOf(service);
      await service.confirmInstantIdea(org, id);
      const after = await stampOf(service);
      expect(after).not.toBe(before);
      await service.confirmInstantIdea(org, id);
      expect(await stampOf(service)).toBe(after);
    });

    it('moves when a day is regenerated', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const before = await stampOf(service);
      await service.regenerate(org, repository.days[1].id);
      expect(await stampOf(service)).not.toBe(before);
    });

    it('moves when an AI day or an instant idea is recorded', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const row = repository.addInstant({ date: TODAY });
      const start = await stampOf(service);
      await service.recorded(org, repository.days[0].id);
      const afterDay = await stampOf(service);
      expect(afterDay).not.toBe(start);
      await service.recorded(org, row.id);
      expect(await stampOf(service)).not.toBe(afterDay);
    });

    it('moves when an instant idea is added or deleted, even one that is not the newest', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const old = repository.addInstant({ date: TODAY });
      repository.addInstant({ date: addDays(TODAY, 1), updatedAt: new Date(NOW.getTime() + 5000) });
      const withTwo = await stampOf(service);
      repository.instants = repository.instants.filter((row) => row.id !== old.id);
      const withOne = await stampOf(service);
      expect(withOne).not.toBe(withTwo);
      repository.addInstant({ date: addDays(TODAY, 2) });
      expect(await stampOf(service)).not.toBe(withOne);
    });

    it('does not move for a draft, or for an idea of another week', async () => {
      const { service, repository } = build();
      readyWeek(repository);
      const before = await stampOf(service);
      repository.addInstant({ status: 'DRAFT', date: TODAY });
      repository.addInstant({ date: addDays(TODAY, 20) });
      expect(await stampOf(service)).toBe(before);
    });

    it('moves when the week changes status or the brand date rolls over', async () => {
      const { service, repository } = build();
      const week = readyWeek(repository);
      const before = await stampOf(service);
      week.status = 'GENERATING';
      week.updatedAt = new Date(NOW.getTime() + 1000);
      const afterStatus = await stampOf(service);
      expect(afterStatus).not.toBe(before);
      week.status = 'READY';
      week.updatedAt = NOW;
      expect(await stampOf(service)).toBe(before);
      jest.setSystemTime(new Date('2026-03-11T12:00:00Z'));
      try {
        expect(await stampOf(service)).not.toBe(before);
      } finally {
        jest.setSystemTime(NOW);
      }
    });

    it('answers a stable stamp for a brand with no plan and for a plan with no week, and moves for instant ideas without a week', async () => {
      const { service, repository } = build();
      const none = (await service.weekStamp(otherOrg)).stamp;
      expect(none.length).toBeGreaterThan(0);
      expect((await service.weekStamp(otherOrg)).stamp).toBe(none);
      const idle = await stampOf(service);
      expect(await stampOf(service)).toBe(idle);
      expect(idle).not.toBe(none);
      repository.addInstant({ date: TODAY });
      const withInstant = await stampOf(service);
      expect(withInstant).not.toBe(idle);
      readyWeek(repository);
      expect(await stampOf(service)).not.toBe(withInstant);
    });
  });

  describe('what it never touches', () => {
    it('leaves the AI days, videosPerWeek and the roadmap as they were, and calls no week or day writer', async () => {
      const { service, repository, generator } = build();
      readyWeek(repository);
      const before = JSON.stringify({ days: repository.days, weeks: repository.weeks, videos: repository.plan.videosPerWeek });
      const started = await service.startInstantIdea(org, { idea: 'x', date: TODAY });
      const id = started.instantDraft?.id as string;
      await service.refineInstantIdea(id);
      await service.confirmInstantIdea(org, id);
      await service.recorded(org, id);
      expect(JSON.stringify({ days: repository.days, weeks: repository.weeks, videos: repository.plan.videosPerWeek })).toBe(
        before
      );
      expect(generator.writeWeek).not.toHaveBeenCalled();
      expect(generator.writeDay).not.toHaveBeenCalled();
      expect(generator.writeIdeas).not.toHaveBeenCalled();
    });
  });

  describe('tick', () => {
    it('removes the drafts older than 24 hours and carries on when that fails', async () => {
      const { service, repository } = build();
      await service.tick(NOW);
      expect(repository.purgeStaleDrafts).toHaveBeenCalledWith(new Date(NOW.getTime() - 24 * 60 * 60 * 1000));
      repository.purgeStaleDrafts.mockRejectedValueOnce(new Error('db down'));
      await expect(service.tick(NOW)).resolves.toBeUndefined();
    });
  });
});
