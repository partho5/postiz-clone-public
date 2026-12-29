// Content plan generator: the AI calls of the content plan. Runs on a stubbed AnthropicService, so it needs no network,
// key or database. Covers prompt caching structure, normalized failure reasons, clamping of answers and the shapes each
// public method returns.
import Anthropic from '@anthropic-ai/sdk';
import {
  ContentPlanGenerator,
  PlanAiFailed,
  PlanNotConfigured,
  PlanSlot,
} from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.generator';
import {
  ANGLE_HINTS,
  buildScriptPrompt,
  formatVideoSetUserInput,
  PLANNER_MODEL,
  PLANNER_PROMPTS,
  PLANNER_RULES,
  SCRIPT_EFFORT,
  SCRIPT_MODEL,
  SCRIPT_USER_PROMPT_PREFIX,
} from '@gitroom/nestjs-libraries/database/prisma/content-plan/prompts';
import { AnthropicService } from '@gitroom/nestjs-libraries/anthropic/anthropic.service';
import { brandContextMessage } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.rules';
import { ChatTurn } from '@gitroom/nestjs-libraries/muse/muse.chat.service';
import {
  LIMITS,
  PlanFacts,
} from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

const USAGE = { prompt: 100, cached: 60, completion: 20 };

const facts = (videoSeconds: PlanFacts['videoSeconds'] = 60): PlanFacts => ({
  whatWeDo: 'Bakes bread',
  audience: 'Neighbours',
  problems: ['p1'],
  solution: 'Fresh daily',
  objections: ['o1'],
  tone: 'Warm',
  videoSeconds,
});

const beat = (n: number) => ({ hook: `Hook ${n}`, say: `Say ${n}` });
const video = (title = 'A title', beats = [1, 2, 3, 4].map(beat)) => ({
  title,
  why: 'Because',
  beats,
  closingLine: 'Call us',
});

// A generator over a stub Anthropic client; `answer` is what writePlanPart / writePlanScript gives (or a function).
const build = (answer: unknown, configured = true, aiCost?: any) => {
  const writePlanPart = jest.fn();
  const writePlanScript = jest.fn();
  if (typeof answer === 'function') {
    writePlanPart.mockImplementation(answer as () => unknown);
    writePlanScript.mockImplementation(answer as () => unknown);
  } else {
    const resolved = {
      data: answer,
      text: JSON.stringify(answer),
      usage: USAGE,
      stopReason: 'end_turn',
      refusalCategory: null,
    };
    writePlanPart.mockResolvedValue(resolved);
    writePlanScript.mockResolvedValue(resolved);
  }
  const anthropic = {
    configured: () => configured,
    writePlanPart,
    writePlanScript,
  } as unknown as AnthropicService;
  return {
    generator: new ContentPlanGenerator(aiCost, anthropic),
    writePlanPart,
    writePlanScript,
  };
};

const context = (videoSeconds: PlanFacts['videoSeconds'] = 60) => ({
  orgId: 'org-1',
  name: 'Bakery',
  locale: 'en',
  direction: 'Teach, do not sell.',
  facts: facts(videoSeconds),
});

const videoContext = (videoSeconds: PlanFacts['videoSeconds'] = 60) => ({
  ...context(videoSeconds),
  idea: 'Idea',
  clusterTitle: 'Cluster',
  problem: 'Problem',
  brief: null,
  briefEdited: false,
  urgentNote: null,
  otherTitles: ['Other'],
});

const slot = (dayIndex: number, angle: PlanSlot['angle'] = 'problem'): PlanSlot => ({
  dayIndex,
  date: `2026-11-${20 + dayIndex}`,
  angle,
});

const setupAnswer = (questions: unknown[] = [], direction = 'Direction') => ({
  direction,
  questions,
  readyForPlan: false,
});

const messagesOf = (writePlanPart: jest.Mock) =>
  writePlanPart.mock.calls[0][2].turns as ChatTurn[];

describe('ContentPlanGenerator', () => {
  describe('ask', () => {
    it('sends rules, frame, brand context and task to Claude with the planner model and effort', async () => {
      const { generator, writePlanPart } = build({ ideas: ['One idea'] });
      await generator.writeIdeas({
        ...context(),
        weeks: [
          {
            weekStart: '2026-11-22',
            weekEnd: '2026-11-28',
            clusterTitle: 'C',
            problem: 'P',
            previousIdeas: [],
          },
        ],
      });
      const [model, effort, input] = writePlanPart.mock.calls[0];
      expect(model).toBe(PLANNER_MODEL);
      expect(effort).toBe(PLANNER_PROMPTS['planner.frame.roadmap'].effort);
      expect(input).toEqual({
        systemRules: PLANNER_RULES,
        systemFrame: PLANNER_PROMPTS['planner.frame.roadmap'].body,
        brandContext: brandContextMessage({
          name: 'Bakery',
          locale: 'en',
          facts: facts(),
          direction: 'Teach, do not sell.',
        }),
        turns: [
          {
            role: 'user',
            content: JSON.stringify({
              weeks: [
                {
                  weekStart: '2026-11-22',
                  weekEnd: '2026-11-28',
                  clusterTitle: 'C',
                  problem: 'P',
                  previousIdeas: [],
                },
              ],
            }),
          },
        ],
      });
    });

    it('sends byte-identical rules, frame and brand context for two calls of one brand', async () => {
      const { generator, writePlanPart } = build({ titles: ['A', 'B'] });
      const input = {
        ...context(),
        idea: 'Idea',
        clusterTitle: 'C',
        problem: 'P',
        angles: ['problem', 'story'] as PlanSlot['angle'][],
        videosPerWeek: 2,
      };
      await generator.writeOutline(input);
      await generator.writeOutline({ ...input, idea: 'Another idea' });
      const [first, second] = writePlanPart.mock.calls.map((c) => c[2]);
      expect(second.systemRules).toEqual(first.systemRules);
      expect(second.systemFrame).toEqual(first.systemFrame);
      expect(second.brandContext).toEqual(first.brandContext);
      expect(second.turns).not.toEqual(first.turns);
    });

    it('appends the angle hints to the bodies of the outline, week and day frames', () => {
      for (const key of [
        'planner.frame.outline',
        'planner.frame.week',
        'planner.frame.day',
      ] as const) {
        expect(PLANNER_PROMPTS[key].body.endsWith(ANGLE_HINTS)).toBe(true);
      }
    });

    it('throws PlanNotConfigured without a key and makes no call', async () => {
      const { generator, writePlanPart } = build({}, false);
      await expect(
        generator.setupRound({
          orgId: 'org-1',
          brandContext: 'ctx',
          turns: [],
          newUserTurn: '{}',
        })
      ).rejects.toBeInstanceOf(PlanNotConfigured);
      expect(writePlanPart).not.toHaveBeenCalled();
    });

    it('maps a 401, 402 or 403 to PlanNotConfigured', async () => {
      for (const status of [401, 402, 403]) {
        const { generator } = build(() => {
          throw new Anthropic.APIError(status, undefined, 'refused', new Headers());
        });
        await expect(
          generator.setupRound({
            orgId: 'org-1',
            brandContext: 'ctx',
            turns: [],
            newUserTurn: '{}',
          })
        ).rejects.toBeInstanceOf(PlanNotConfigured);
      }
    });

    it('maps 500, timeout, refusal and null answer to PlanAiFailed with normalized reasons', async () => {
      const cases: [() => unknown, string][] = [
        [() => { throw new Anthropic.APIError(500, undefined, 'boom', new Headers()); }, 'overloaded'],
        [() => { throw Object.assign(new Error('timeout'), { name: 'APIConnectionTimeoutError' }); }, 'timeout'],
        [() => ({ data: null, text: '', usage: USAGE, stopReason: 'refusal', refusalCategory: 'cyber', parseReason: 'refusal' }), 'refused'],
        [() => ({ data: null, text: '', usage: USAGE, stopReason: null, refusalCategory: null, parseReason: 'no stop reason' }), 'invalid_output'],
      ];
      for (const [failure, reason] of cases) {
        const { generator } = build(failure);
        await expect(
          generator.setupRound({
            orgId: 'org-1',
            brandContext: 'ctx',
            turns: [],
            newUserTurn: '{}',
          })
        ).rejects.toMatchObject({ name: 'PlanAiFailed', reason });
      }
    });
  });

  describe('setupRound', () => {
    const run = (answer: unknown, turns: ChatTurn[] = []) => {
      const built = build(answer);
      return {
        ...built,
        result: built.generator.setupRound({
          orgId: 'org-1',
          brandContext: 'ctx',
          turns,
          newUserTurn: '{"sourceText":"s"}',
        }),
      };
    };

    it('re-sends the stored turns unchanged before the new turn', async () => {
      const turns: ChatTurn[] = [
        { role: 'user', content: '{"sourceText":"s"}' },
        { role: 'assistant', content: '{"direction":"d"}' },
      ];
      const { writePlanPart, result } = run(setupAnswer(), turns);
      await result;
      const messages = messagesOf(writePlanPart);
      expect(messages.slice(0, 2)).toEqual(turns);
      expect(messages[2]).toEqual({ role: 'user', content: '{"sourceText":"s"}' });
      expect(messages).toHaveLength(3);
    });

    it('rewrites question and option ids and keeps the raw assistant text', async () => {
      const answer = setupAnswer([
        { text: 'First?', options: ['a', 'b', 'c'], multiple: false, recommendedIndexes: [2] },
        { text: 'Second?', options: ['x', 'y'], multiple: false, recommendedIndexes: [0] },
      ]);
      const { result } = run(answer);
      const round = await result;
      expect(round.questions).toEqual([
        {
          id: 'q1',
          text: 'First?',
          options: [
            { id: 'o1', label: 'a' },
            { id: 'o2', label: 'b' },
            { id: 'o3', label: 'c' },
          ],
          recommendedOptionId: 'o3',
          multiple: false,
          recommendedOptionIds: ['o3'],
        },
        {
          id: 'q2',
          text: 'Second?',
          options: [
            { id: 'o1', label: 'x' },
            { id: 'o2', label: 'y' },
          ],
          recommendedOptionId: 'o1',
          multiple: false,
          recommendedOptionIds: ['o1'],
        },
      ]);
      expect(round.assistantTurn).toBe(JSON.stringify(answer));
      expect(round.usage).toEqual(USAGE);
    });

    it('keeps every recommended option of a multiple question, and only the first of a single one', async () => {
      const { result } = run(
        setupAnswer([
          { text: 'Who?', options: ['a', 'b', 'c'], multiple: true, recommendedIndexes: [0, 2, 2, 9] },
          { text: 'How long?', options: ['a', 'b', 'c'], multiple: false, recommendedIndexes: [1, 2] },
        ])
      );
      const [many, one] = (await result).questions;
      expect(many).toMatchObject({ multiple: true, recommendedOptionId: 'o1', recommendedOptionIds: ['o1', 'o3'] });
      expect(one).toMatchObject({ multiple: false, recommendedOptionId: 'o2', recommendedOptionIds: ['o2'] });
    });

    it('falls back to the first option for a bad recommendedIndex', async () => {
      for (const recommendedIndex of [-1, 7, 1.5]) {
        const { result } = run(
          setupAnswer([
            { text: 'Q?', options: ['a', 'b'], multiple: false, recommendedIndexes: [recommendedIndex] },
          ])
        );
        expect((await result).questions[0].recommendedOptionId).toBe('o1');
      }
    });

    it('keeps at most 4 questions and 4 options, and drops unusable ones', async () => {
      const good = (n: number) => ({
        text: `Q${n}?`,
        options: ['a', 'b', 'c', 'd', 'e'],
        multiple: false, recommendedIndexes: [0],
      });
      const { result } = run(
        setupAnswer([
          { text: 'One option', options: ['a'], multiple: false, recommendedIndexes: [0] },
          { text: '  ', options: ['a', 'b'], multiple: false, recommendedIndexes: [0] },
          good(1),
          good(2),
          good(3),
          good(4),
          good(5),
        ])
      );
      const round = await result;
      expect(round.questions).toHaveLength(4);
      expect(round.questions[0].options).toHaveLength(4);
      expect(round.questions.map((q) => q.id)).toEqual(['q1', 'q2', 'q3', 'q4']);
    });

    it('clamps an over-long direction and fails on an empty one', async () => {
      const long = `${'word '.repeat(2000)}end`;
      const { result } = run(setupAnswer([], long));
      expect((await result).direction.length).toBeLessThanOrEqual(LIMITS.direction);
      const empty = run(setupAnswer([], '   '));
      await expect(empty.result).rejects.toBeInstanceOf(PlanAiFailed);
    });
  });

  describe('proposeStructure', () => {
    const answer = (overrides: Record<string, unknown> = {}) => ({
      facts: {
        whatWeDo: ' Bakes ',
        audience: 'Neighbours',
        problems: ['p1', ' '],
        solution: 'Fresh',
        objections: [],
        tone: 'Warm',
        videoSeconds: 45,
      },
      themes: [
        { ref: 'a', name: 'T1', description: 'd' },
        { ref: 'b', name: 'T2', description: 'd' },
        { ref: 'c', name: 'T3', description: 'd' },
      ],
      clusters: [
        { ref: 'x', themeRef: 'a', title: 'C1', problem: 'p' },
        { ref: 'y', themeRef: 'b', title: 'C2', problem: 'p' },
        { ref: 'z', themeRef: 'c', title: 'C3', problem: 'p' },
        { ref: 'w', themeRef: 'nope', title: 'C4', problem: 'p' },
      ],
      ...overrides,
    });
    const run = (data: unknown) =>
      build(data).generator.proposeStructure({
        orgId: 'org-1',
        brandContext: 'ctx',
        turns: [],
        newUserTurn: '{"direction":"d"}',
      });

    it('renumbers refs, drops a cluster of an unknown theme and cleans the facts', async () => {
      const result = await run(answer());
      expect(result.themes.map((t) => t.ref)).toEqual(['t1', 't2', 't3']);
      expect(result.clusters).toEqual([
        { ref: 'c1', themeRef: 't1', title: 'C1', problem: 'p' },
        { ref: 'c2', themeRef: 't2', title: 'C2', problem: 'p' },
        { ref: 'c3', themeRef: 't3', title: 'C3', problem: 'p' },
      ]);
      expect(result.facts.whatWeDo).toBe('Bakes');
      expect(result.facts.problems).toEqual(['p1']);
      // 45 is not one of 30/60/90/120
      expect(result.facts.videoSeconds).toBe(60);
    });

    it('fails when a theme ends up with no cluster or fewer than 3 themes remain', async () => {
      const base = answer();
      await expect(
        run(answer({ clusters: base.clusters.slice(0, 2) }))
      ).rejects.toBeInstanceOf(PlanAiFailed);
      await expect(
        run(answer({ themes: base.themes.slice(0, 2) }))
      ).rejects.toBeInstanceOf(PlanAiFailed);
    });
  });

  describe('writeIdeas and writeOutline', () => {
    it('fail on a length mismatch and clamp long strings', async () => {
      const weeks = [1, 2].map((n) => ({
        weekStart: `2026-11-${20 + n}`,
        weekEnd: `2026-11-${26 + n}`,
        clusterTitle: 'C',
        problem: 'P',
        previousIdeas: [],
      }));
      await expect(
        build({ ideas: ['only one'] }).generator.writeIdeas({ ...context(), weeks })
      ).rejects.toBeInstanceOf(PlanAiFailed);
      const { ideas } = await build({
        ideas: [`${'word '.repeat(200)}`, 'short'],
      }).generator.writeIdeas({ ...context(), weeks });
      expect(ideas[0].length).toBeLessThanOrEqual(LIMITS.idea);
      expect(ideas[1]).toBe('short');

      const outline = {
        ...context(),
        idea: 'I',
        clusterTitle: 'C',
        problem: 'P',
        angles: ['problem', 'story'] as PlanSlot['angle'][],
        videosPerWeek: 2,
      };
      await expect(
        build({ titles: ['one'] }).generator.writeOutline(outline)
      ).rejects.toBeInstanceOf(PlanAiFailed);
      const { titles } = await build({
        titles: [`${'word '.repeat(40)}`, 'Second'],
      }).generator.writeOutline(outline);
      expect(titles[0].length).toBeLessThanOrEqual(LIMITS.title);
      expect(titles[1]).toBe('Second');
    });

    it('sends titleMaxChars and one slot per angle in the outline task', async () => {
      const { generator, writePlanPart } = build({ titles: ['A', 'B'] });
      await generator.writeOutline({
        ...context(),
        idea: 'I',
        clusterTitle: 'C',
        problem: 'P',
        angles: ['problem', 'story'],
        videosPerWeek: 2,
      });
      expect(JSON.parse(messagesOf(writePlanPart)[0].content)).toEqual({
        idea: 'I',
        clusterTitle: 'C',
        problem: 'P',
        videosPerWeek: 2,
        titleMaxChars: LIMITS.title,
        slots: [{ angle: 'problem' }, { angle: 'story' }],
      });
    });
  });

  describe('writeWeek and writeDay', () => {
    it('writes one standalone user-role prompt per slot on Claude Haiku 5.5 (high) without series context', async () => {
      const writePlanScript = jest.fn(async (_model: any, _effort: any, messages: any[]) => {
        const prompt = messages[0].content as string;
        const title = prompt.includes('Second topic') ? 'Second' : 'First';
        const data = { slideCount: 0, ...video(title) };
        return { data, text: JSON.stringify(data), usage: USAGE };
      });
      const { generator } = build(writePlanScript);
      const week = await generator.writeWeek({
        ...videoContext(),
        slots: [
          { ...slot(0, 'story'), outlineTitle: 'First topic' },
          { ...slot(3, 'steps'), outlineTitle: 'Second topic' },
        ],
      });
      expect(week.brief).toBe('Idea');
      expect(week.days.map((d) => [d.dayIndex, d.title])).toEqual([
        [0, 'First'],
        [3, 'Second'],
      ]);
      expect(week.days[0]).not.toHaveProperty('angle');
      expect(writePlanScript).toHaveBeenCalledTimes(2);
      for (const [model, effort, messages] of writePlanScript.mock.calls) {
        expect(model).toBe(SCRIPT_MODEL);
        expect(effort).toBe(SCRIPT_EFFORT);
        expect(messages).toHaveLength(1);
        expect(messages[0].role).toBe('user');
        expect(messages[0].content).toContain(SCRIPT_USER_PROMPT_PREFIX);
        expect(messages[0].content).not.toContain('Cluster');
        expect(messages[0].content).not.toContain('otherTitles');
      }
      expect(writePlanScript.mock.calls[0][2][0].content).toBe(buildScriptPrompt('First topic'));
      expect(writePlanScript.mock.calls[1][2][0].content).toBe(buildScriptPrompt('Second topic'));
    });

    it('uses carried title over fallback idea when outlineTitle is missing', async () => {
      const { generator, writePlanScript } = build({ slideCount: 0, ...video('Only') });
      await generator.writeWeek({
        ...videoContext(),
        slots: [{ ...slot(0), carried: { title: 'Carried topic' } }],
      });
      expect(writePlanScript.mock.calls[0][2][0].content).toBe(buildScriptPrompt('Carried topic'));
    });

    it('preserves an existing brief and sums usage across slots', async () => {
      const { generator } = build({ slideCount: 0, ...video('First') });
      const week = await generator.writeWeek({
        ...videoContext(),
        brief: 'Edited week focus',
        briefEdited: true,
        slots: [slot(0), slot(2)],
      });
      expect(week.brief).toBe('Edited week focus');
      expect(week.usage).toEqual({
        prompt: USAGE.prompt * 2,
        cached: USAGE.cached * 2,
        completion: USAGE.completion * 2,
      });
    });

    it('clamps texts, cleans hooks, drops empty beats and keeps at most 6', async () => {
      const beats = [
        { hook: '1. **Pick one**', say: 'Say 1' },
        { hook: '', say: 'no hook' },
        { hook: 'no say', say: '  ' },
        ...[2, 3, 4, 5, 6, 7].map(beat),
        { hook: `${'word '.repeat(60)}`, say: 'Long hook' },
      ];
      const { generator } = build({
        slideCount: 0,
        title: 'word '.repeat(40),
        why: 'why '.repeat(100),
        beats,
        closingLine: 'ok',
      });
      const { days } = await generator.writeWeek({
        ...videoContext(),
        slots: [slot(0)],
      });
      const [day] = days;
      expect(day.title.length).toBeLessThanOrEqual(LIMITS.title);
      expect(day.why.length).toBeLessThanOrEqual(LIMITS.why);
      expect(day.beats).toHaveLength(6);
      expect(day.beats[0]).toEqual({ hook: 'Pick one', say: 'Say 1' });
    });

    it('cuts a hook to the hook limit', async () => {
      const beats = [1, 2, 3].map((n) => ({
        hook: `${'word '.repeat(60)}`,
        say: `Say ${n}`,
      }));
      const { generator } = build({ slideCount: 0, ...video('T', beats) });
      const { days } = await generator.writeWeek({
        ...videoContext(),
        slots: [slot(0)],
      });
      for (const day of days) {
        for (const b of day.beats) {
          expect(b.hook.length).toBeLessThanOrEqual(LIMITS.hook);
        }
      }
    });

    it('throws when a day has only 2 usable beats', async () => {
      const { generator } = build({
        slideCount: 0,
        ...video('T', [beat(1), beat(2), { hook: '', say: 'x' }]),
      });
      await expect(
        generator.writeWeek({ ...videoContext(), slots: [slot(0)] })
      ).rejects.toBeInstanceOf(PlanAiFailed);
    });

    it('writes one day blindly from its standalone topic and maps Anthropic 401 to PlanNotConfigured', async () => {
      const { generator, writePlanScript } = build({ slideCount: 0, ...video('Only') });
      const { day } = await generator.writeDay({
        ...videoContext(),
        slot: { ...slot(4, 'question'), outlineTitle: 'Why bread gets stale' },
        videosPerWeek: 3,
      });
      expect(day.dayIndex).toBe(4);
      expect(day.title).toBe('Only');
      expect(writePlanScript.mock.calls[0][0]).toBe(SCRIPT_MODEL);
      expect(writePlanScript.mock.calls[0][1]).toBe(SCRIPT_EFFORT);
      expect(writePlanScript.mock.calls[0][2]).toEqual([
        { role: 'user', content: buildScriptPrompt('Why bread gets stale') },
      ]);

      const unauthorized = build(async () => {
        throw new Anthropic.APIError(401, undefined, 'bad key', new Headers());
      });
      await expect(
        unauthorized.generator.writeDay({
          ...videoContext(),
          slot: slot(4, 'question'),
          videosPerWeek: 3,
        })
      ).rejects.toBeInstanceOf(PlanNotConfigured);
    });
  });
});

describe('ContentPlanGenerator.writeVideoSet: the slide count', () => {
  const setInput = (feedback: string | null = null) => ({
    ...context(),
    originalIdea: 'Idea',
    clarifications: [],
    userEditedBrief: null,
    count: 1,
    countFixed: false,
    turns: [] as ChatTurn[],
    feedback,
  });
  const beatsOf = (count: number) =>
    Array.from({ length: count }, (_, index) => beat(index + 1));
  const setAnswer = (slideCount: number | undefined, beatCount: number) => ({
    ...(slideCount === undefined ? {} : { slideCount }),
    ...video('T', beatsOf(beatCount)),
  });

  it('keeps exactly the named number of slides', async () => {
    const { generator } = build(setAnswer(7, 9));
    const { videos } = await generator.writeVideoSet(setInput());
    expect(videos[0].beats).toHaveLength(7);
    expect(videos[0].beats[6]).toEqual({ hook: 'Hook 7', say: 'Say 7' });
  });

  it('fails when a video has fewer usable beats than the named number', async () => {
    const { generator } = build(setAnswer(7, 5));
    await expect(generator.writeVideoSet(setInput())).rejects.toBeInstanceOf(
      PlanAiFailed
    );
  });

  it('counts only usable beats against the named number', async () => {
    const beats = [...beatsOf(4), { hook: '', say: 'x' }];
    const { generator } = build({
      slideCount: 5,
      ...video('T', beats),
    });
    await expect(generator.writeVideoSet(setInput())).rejects.toBeInstanceOf(
      PlanAiFailed
    );
  });

  it('clamps a number above 30 to 30', async () => {
    const { generator } = build(setAnswer(50, 40));
    const { videos } = await generator.writeVideoSet(setInput());
    expect(videos[0].beats).toHaveLength(30);
  });

  it('accepts a video of 1 or 2 slides when that number was named', async () => {
    for (const slides of [1, 2]) {
      const { generator } = build(setAnswer(slides, slides));
      const { videos } = await generator.writeVideoSet(setInput());
      expect(videos[0].beats).toHaveLength(slides);
    }
  });

  it('cuts a first proposal with no named number at 6 beats, as before', async () => {
    const { generator } = build(setAnswer(0, 9));
    const { videos } = await generator.writeVideoSet(setInput());
    expect(videos[0].beats).toHaveLength(6);
  });

  it('still fails a first proposal with no named number and fewer than 3 beats', async () => {
    const { generator } = build(setAnswer(0, 2));
    await expect(generator.writeVideoSet(setInput())).rejects.toBeInstanceOf(
      PlanAiFailed
    );
  });

  it('keeps up to 30 beats on a revise that names no number', async () => {
    const { generator } = build(setAnswer(0, 12));
    const { videos } = await generator.writeVideoSet(setInput('Make it shorter'));
    expect(videos[0].beats).toHaveLength(12);
  });

  it('cuts a revise with no named number at 30', async () => {
    const { generator } = build(setAnswer(0, 40));
    const { videos } = await generator.writeVideoSet(setInput('Make it longer'));
    expect(videos[0].beats).toHaveLength(30);
  });

  it('reads a missing slideCount as 0', async () => {
    const { generator } = build(setAnswer(undefined, 9));
    const { videos } = await generator.writeVideoSet(setInput());
    expect(videos[0].beats).toHaveLength(6);
  });

  it('applies a number named on a revise exactly', async () => {
    const { generator } = build(setAnswer(10, 12));
    const { videos } = await generator.writeVideoSet(setInput('Ten slides'));
    expect(videos[0].beats).toHaveLength(10);
  });

  it('sends a single user-role prompt with raw userInput on Claude Haiku 5.5 (high)', async () => {
    const { generator, writePlanScript } = build(setAnswer(0, 4));
    const { userTurn, videos } = await generator.writeVideoSet(setInput());
    expect(videos).toHaveLength(1);
    expect(videos[0].ref).toBe('v1');
    expect(userTurn).toBe(buildScriptPrompt('Idea'));
    expect(writePlanScript).toHaveBeenCalledWith(
      SCRIPT_MODEL,
      SCRIPT_EFFORT,
      [{ role: 'user', content: userTurn }],
      expect.objectContaining({ cachePrefix: SCRIPT_USER_PROMPT_PREFIX })
    );
  });

  it('appends clarifications and userEditedBrief as plain text inside userInput', async () => {
    const { generator, writePlanScript } = build(setAnswer(0, 4));
    const { userTurn } = await generator.writeVideoSet({
      ...setInput(),
      originalIdea: 'Raw bakery idea',
      clarifications: [
        { answer: 'Tourists', question: 'Who?', round: 1 },
        { fromUserText: true, answer: 'Warm and calm', round: 2, question: 'Tone?' },
      ],
      userEditedBrief: '  Edited brief  ',
    });
    expect(userTurn).toBe(
      buildScriptPrompt(
        formatVideoSetUserInput({
          originalIdea: 'Raw bakery idea',
          clarifications: [
            { round: 1, question: 'Who?', answer: 'Tourists' },
            { round: 2, question: 'Tone?', answer: 'Warm and calm', fromUserText: true },
          ],
          userEditedBrief: 'Edited brief',
        })
      )
    );
    expect(writePlanScript.mock.calls[0][2]).toEqual([
      { role: 'user', content: userTurn },
    ]);
    expect(writePlanScript.mock.calls[0][3]).toEqual(
      expect.objectContaining({ cachePrefix: SCRIPT_USER_PROMPT_PREFIX })
    );
  });

  it('strips em dashes and emojis from generated script texts', async () => {
    const { generator } = build({
      slideCount: 0,
      title: 'Stop overheating — now 🔥',
      why: 'Heat slows laptops — fast 😊',
      beats: [
        { hook: 'Hot air — blocked 🔥', say: 'Dust blocks vents — so fans struggle.' },
        beat(2),
        beat(3),
      ],
      closingLine: 'Clean it — gently ✨',
    });
    const { videos } = await generator.writeVideoSet(setInput());
    expect(videos[0].title).toBe('Stop overheating, now');
    expect(videos[0].why).toBe('Heat slows laptops, fast');
    expect(videos[0].beats[0]).toEqual({
      hook: 'Hot air, blocked',
      say: 'Dust blocks vents, so fans struggle.',
    });
    expect(videos[0].closingLine).toBe('Clean it, gently');
  });

  it('composes urgentNote into brief when unedited and fails before calling Anthropic if brief is blank', async () => {
    const { generator, writePlanScript } = build({ slideCount: 0, ...video('Day') });
    const week = await generator.writeWeek({
      ...videoContext(),
      idea: 'Weekly sourdough topic',
      brief: 'Old brief',
      briefEdited: false,
      urgentNote: 'Heat wave tips',
      slots: [slot(0)],
    });
    expect(week.brief).toBe('Weekly sourdough topic\n\nFocus: Heat wave tips');

    writePlanScript.mockClear();
    await expect(
      generator.writeWeek({
        ...videoContext(),
        idea: '   ',
        brief: '   ',
        slots: [slot(0)],
      })
    ).rejects.toBeInstanceOf(PlanAiFailed);
    expect(writePlanScript).not.toHaveBeenCalled();
  });

  it('passes excludeTitles to writeOutline only when present and honors slideCount in writeInstantIdea', async () => {
    const outline = build({ titles: ['Fresh angle'] });
    await outline.generator.writeOutline({
      ...context(),
      idea: 'Idea',
      clusterTitle: 'C',
      problem: 'P',
      angles: ['problem'],
      videosPerWeek: 1,
      excludeTitles: ['Used title'],
    });
    expect(JSON.parse(messagesOf(outline.writePlanPart)[0].content).excludeTitles).toEqual([
      'Used title',
    ]);

    const instant = build({ slideCount: 2, ...video('Two slides', [beat(1), beat(2)]) });
    const { day } = await instant.generator.writeInstantIdea({ ...context(), idea: '2 slides please' });
    expect(day.beats).toHaveLength(2);
  });

  it('sends plain feedback on a revise and leaves stored turns untouched', async () => {
    const priorTurns: ChatTurn[] = [
      { role: 'user', content: '{"idea":"legacy"}' },
      { role: 'assistant', content: '{"videos":[]}' },
    ];
    const { generator, writePlanScript } = build(setAnswer(0, 4));
    const { userTurn } = await generator.writeVideoSet({
      ...setInput('Make it shorter'),
      turns: priorTurns,
    });
    expect(userTurn).toBe('Make it shorter');
    expect(writePlanScript.mock.calls[0][2]).toEqual([
      ...priorTurns,
      { role: 'user', content: 'Make it shorter' },
    ]);
  });
});

describe('ContentPlanGenerator.writeVideoSet: a brand with no facts and no direction', () => {
  it('sends the exact same standalone single user-role prompt without brand context', async () => {
    const { generator, writePlanScript } = build({
      slideCount: 0,
      ...video('T', [beat(1), beat(2), beat(3)]),
    });
    const { userTurn } = await generator.writeVideoSet({
      orgId: 'org-1',
      name: 'Bakery',
      locale: 'en',
      direction: null,
      facts: null,
      originalIdea: 'Idea',
      clarifications: [],
      userEditedBrief: null,
      count: 1,
      countFixed: true,
      turns: [] as ChatTurn[],
      feedback: null,
    });
    expect(userTurn).toBe(buildScriptPrompt('Idea'));
    expect(writePlanScript.mock.calls[0][2]).toEqual([
      { role: 'user', content: userTurn },
    ]);
  });
});

describe('AI cost ledger (TCL-03): the content plan', () => {
  const weeks = [
    { weekStart: '2026-11-22', weekEnd: '2026-11-28', clusterTitle: 'C', problem: 'P', previousIdeas: [] },
  ];

  it('writes one row per call with the organization', async () => {
    const aiCost = { record: jest.fn().mockResolvedValue(undefined) };
    const { generator } = build({ ideas: ['One idea'] }, true, aiCost);
    await generator.writeIdeas({ ...context(), weeks });

    expect(aiCost.record).toHaveBeenCalledTimes(1);
    const [area, step, calls, ids] = aiCost.record.mock.calls[0];
    expect(area).toBe('content_plan');
    expect(step).toBe('planner.frame.roadmap');
    expect(ids).toEqual({ organizationId: 'org-1' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ model: PLANNER_MODEL, ok: true });
  });

  it('writes an estimated row for a call that failed', async () => {
    const aiCost = { record: jest.fn().mockResolvedValue(undefined) };
    const { generator } = build(
      () => Promise.reject(new Error('network')),
      true,
      aiCost
    );
    await expect(generator.writeIdeas({ ...context(), weeks })).rejects.toThrow();

    expect(aiCost.record).toHaveBeenCalledTimes(1);
    expect(aiCost.record.mock.calls[0][2][0]).toMatchObject({ ok: false, estimated: true });
  });
});

describe('ContentPlanGenerator: normalized script failure reasons', () => {
  const input = () => ({
    orgId: 'org-1',
    name: 'Bakery',
    locale: 'en',
    direction: null,
    facts: null,
    originalIdea: 'Idea',
    clarifications: [],
    userEditedBrief: null,
    count: 1,
    countFixed: true,
    turns: [] as ChatTurn[],
    feedback: null,
  });

  it.each([
    ['refusal', 'refusal', 'refused'],
    ['max_tokens', 'max_tokens', 'cut_off'],
    ['model_context_window_exceeded', 'model_context_window_exceeded', 'cut_off'],
    ['end_turn', 'invalid json', 'invalid_output'],
    ['end_turn', 'schema mismatch', 'invalid_output'],
    [null, 'no stop reason', 'invalid_output'],
  ] as const)(
    'maps stopReason=%s parseReason=%s to %s',
    async (stopReason, parseReason, expected) => {
      const { generator } = build(() =>
        Promise.resolve({
          data: null,
          text: '',
          usage: { prompt: 10, cached: 0, completion: 0 },
          stopReason,
          refusalCategory: stopReason === 'refusal' ? 'cyber' : null,
          parseReason,
        })
      );
      await expect(generator.writeVideoSet(input())).rejects.toMatchObject({
        name: 'PlanAiFailed',
        reason: expected,
      });
    }
  );

  it('maps timeout, rate limit, overloaded, and connection errors', async () => {
    const timeoutErr = Object.assign(new Error('timeout'), { name: 'APIConnectionTimeoutError' });
    const abortErr = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const networkErr = Object.assign(new Error('conn'), { name: 'APIConnectionError' });

    const rateErr = new Anthropic.APIError(429, undefined, 'rate', new Headers());
    const overloadErr = new Anthropic.APIError(529, undefined, 'overloaded', new Headers());

    for (const [err, expected] of [
      [timeoutErr, 'timeout'],
      [abortErr, 'timeout'],
      [networkErr, 'network'],
      [rateErr, 'rate_limited'],
      [overloadErr, 'overloaded'],
    ] as const) {
      const { generator } = build(() => Promise.reject(err));
      await expect(generator.writeVideoSet(input())).rejects.toMatchObject({
        name: 'PlanAiFailed',
        reason: expected,
      });
    }
  });

  it('maps tidyVideo rejection to invalid_output', async () => {
    const { generator } = build({ slideCount: 0, title: '', why: '', beats: [], closingLine: '' });
    await expect(generator.writeVideoSet(input())).rejects.toMatchObject({
      name: 'PlanAiFailed',
      reason: 'invalid_output',
    });
  });

  it('maps HTTP 400 context-length error to cut_off', async () => {
    const ctxErr = new Anthropic.APIError(
      400,
      { type: 'error', error: { type: 'invalid_request_error', message: 'prompt is too long' } },
      'prompt is too long',
      new Headers()
    );
    const { generator } = build(() => Promise.reject(ctxErr));
    await expect(generator.writeVideoSet(input())).rejects.toMatchObject({
      name: 'PlanAiFailed',
      reason: 'cut_off',
    });
  });
});
