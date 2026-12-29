// Content plan generator: every AI call of the content plan (setup rounds, plan structure, week ideas, outlines, a
// week of videos, one video) through Claude (Anthropic), and nothing else: no database, no credits. Planning calls
// send the shared rules, frame, and brand context with Anthropic prompt caching; script calls use the single user-role
// standalone prompt. Answers are validated, tidied and clamped to the limits here. All prompt text lives in `prompts/`;
// this file only imports it. The angle of a video comes from its slot, never from the model.
import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod/v4';
import {
  AnthropicService,
  PlanScriptDraft,
  PlanScriptTurn,
} from '@gitroom/nestjs-libraries/anthropic/anthropic.service';
import {
  ChatTurn,
  PlanUsage,
} from '@gitroom/nestjs-libraries/muse/muse.chat.service';
import {
  buildScriptPrompt,
  formatVideoSetUserInput,
  PLANNER_MODEL,
  PLANNER_PROMPTS,
  PLANNER_RULES,
  PROPOSAL_FIELD_HINTS,
  PlannerPromptKey,
  SCRIPT_EFFORT,
  SCRIPT_MODEL,
  SCRIPT_USER_PROMPT_PREFIX,
  SETUP_FIELD_HINTS,
  WEEKLY_FIELD_HINTS,
} from '@gitroom/nestjs-libraries/database/prisma/content-plan/prompts';
import {
  brandContextMessage,
  cleanSlideText,
  stableJson,
} from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.rules';
import { cutAtWord } from '@gitroom/nestjs-libraries/database/prisma/ai-captions/ai.captions.generator';
import { AiCostService } from '@gitroom/nestjs-libraries/database/prisma/ai-costs/ai.cost.service';
import { jsonChars, llmUsage } from '@gitroom/nestjs-libraries/ai-video-edit/llm.usage';
import {
  Angle,
  DEFAULT_VIDEO_SECONDS,
  LIMITS,
  MAX_ANSWER_OPTIONS,
  MAX_INSTANT_BEATS,
  PlanBeat,
  PlanFailureReason,
  PlanFacts,
  PlanQuestion,
  VIDEO_SECONDS,
} from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

// The planner is not usable on this deployment: no Meta key, or Meta refused the key or the billing. The service turns
// it into 503 PLAN_NOT_AVAILABLE.
export class PlanNotConfigured extends Error {
  constructor() {
    super('The content planner is not available');
    this.name = 'PlanNotConfigured';
  }
}

// One AI call failed or answered something unusable. The job that made the call decides whether to try again.
export class PlanAiFailed extends Error {
  constructor(
    message = 'The content planner could not write this',
    public readonly reason: PlanFailureReason = 'failed'
  ) {
    super(message);
    this.name = 'PlanAiFailed';
  }
}

// Safe, non-PII API error subtype (never user text) for diagnostics on HTTP 4xx/5xx failures.
const apiErrorTypeOf = (error: unknown): string => {
  if (!(typeof Anthropic.APIError === 'function' && error instanceof Anthropic.APIError)) {
    return 'none';
  }
  const body = (error as { error?: { type?: unknown; error?: { type?: unknown } } }).error;
  const nested = body?.error?.type;
  if (typeof nested === 'string' && nested.trim()) {
    return nested.trim();
  }
  if (typeof body?.type === 'string' && body.type.trim() && body.type !== 'error') {
    return body.type.trim();
  }
  return 'none';
};

// Classifies an Anthropic SDK / abort error into a normalized user-facing failure reason.
// Checks timeout before generic APIConnectionError because APIConnectionTimeoutError extends APIConnectionError.
const classifyScriptError = (error: unknown): PlanFailureReason => {
  const errName = (error as { name?: string } | null)?.name;
  if (
    (typeof Anthropic.APIConnectionTimeoutError === 'function' &&
      error instanceof Anthropic.APIConnectionTimeoutError) ||
    errName === 'APIConnectionTimeoutError' ||
    errName === 'AbortError'
  ) {
    return 'timeout';
  }
  if (
    typeof Anthropic.APIError === 'function' &&
    error instanceof Anthropic.APIError
  ) {
    if (error.status === 429) {
      return 'rate_limited';
    }
    if (error.status === 400) {
      const body = (error as { error?: { error?: { message?: unknown } } }).error;
      const msg = `${error.message ?? ''} ${typeof body?.error?.message === 'string' ? body.error.message : ''}`;
      if (/prompt is too long|context length|max_tokens|too many tokens/i.test(msg)) {
        return 'cut_off';
      }
      return 'failed';
    }
    if (
      error.status === 500 ||
      error.status === 502 ||
      error.status === 503 ||
      error.status === 504 ||
      error.status === 529
    ) {
      return 'overloaded';
    }
    return 'failed';
  }
  if (
    (typeof Anthropic.APIConnectionError === 'function' &&
      error instanceof Anthropic.APIConnectionError) ||
    errName === 'APIConnectionError'
  ) {
    return 'network';
  }
  return 'failed';
};

// Maps a non-usable Anthropic `stop_reason` / parse error into a normalized failure reason.
const classifyStopReason = (
  stopReason: string | null | undefined,
  parseReason?: string
): PlanFailureReason => {
  if (stopReason === 'refusal') {
    return 'refused';
  }
  if (
    stopReason === 'max_tokens' ||
    stopReason === 'model_context_window_exceeded'
  ) {
    return 'cut_off';
  }
  if (
    !stopReason ||
    parseReason === 'invalid json' ||
    parseReason === 'schema mismatch' ||
    parseReason === 'no stop reason'
  ) {
    return 'invalid_output';
  }
  return 'failed';
};

// The most questions of a setup round, options of a question and beats of a video.
const MAX_QUESTIONS = 4;
const MIN_OPTIONS = 2;
const MIN_BEATS = 3;
const MAX_BEATS = 6;
const MAX_THEMES = 6;
const MIN_THEMES = 3;

// The field hints of a question round's answer schema: the setup's, or another kind's with the same keys.
export type RoundFieldHints = typeof SETUP_FIELD_HINTS;

// The answer schemas of the model: Meta's strict subset (objects, arrays, strings, booleans, numbers; every field
// required). The `.describe()` texts are the field hints of the prompt files; lengths are clamped after parsing.
const roundSchema = (hints: RoundFieldHints) =>
  z.object({
    direction: z.string().describe(hints.direction),
    questions: z
      .array(
        z.object({
          text: z.string().describe(hints.text),
          options: z.array(z.string()).describe(hints.options),
          multiple: z.boolean().describe(hints.multiple),
          recommendedIndexes: z
            .array(z.number())
            .describe(hints.recommendedIndexes),
        })
      )
      .describe(hints.questions),
    readyForPlan: z.boolean().describe(hints.readyForPlan),
  });

const setupSchema = roundSchema(SETUP_FIELD_HINTS);

const proposalSchema = z.object({
  facts: z
    .object({
      whatWeDo: z.string().describe(PROPOSAL_FIELD_HINTS.whatWeDo),
      usp: z.string().describe(PROPOSAL_FIELD_HINTS.usp),
      audience: z.string().describe(PROPOSAL_FIELD_HINTS.audience),
      idealCustomer: z.string().describe(PROPOSAL_FIELD_HINTS.idealCustomer),
      problems: z.array(z.string()).describe(PROPOSAL_FIELD_HINTS.problems),
      solution: z.string().describe(PROPOSAL_FIELD_HINTS.solution),
      objections: z
        .array(z.string())
        .describe(PROPOSAL_FIELD_HINTS.objections),
      tone: z.string().describe(PROPOSAL_FIELD_HINTS.tone),
      videoSeconds: z.number().describe(PROPOSAL_FIELD_HINTS.videoSeconds),
    })
    .describe(PROPOSAL_FIELD_HINTS.facts),
  themes: z
    .array(
      z.object({
        ref: z.string().describe(PROPOSAL_FIELD_HINTS.ref),
        name: z.string().describe(PROPOSAL_FIELD_HINTS.name),
        description: z.string().describe(PROPOSAL_FIELD_HINTS.description),
      })
    )
    .describe(PROPOSAL_FIELD_HINTS.themes),
  clusters: z
    .array(
      z.object({
        ref: z.string().describe(PROPOSAL_FIELD_HINTS.ref),
        themeRef: z.string().describe(PROPOSAL_FIELD_HINTS.themeRef),
        title: z.string().describe(PROPOSAL_FIELD_HINTS.title),
        problem: z.string().describe(PROPOSAL_FIELD_HINTS.problem),
      })
    )
    .describe(PROPOSAL_FIELD_HINTS.clusters),
});

const ideasSchema = z.object({
  ideas: z.array(z.string()).describe(WEEKLY_FIELD_HINTS.ideas),
});

const outlineSchema = z.object({
  titles: z.array(z.string()).describe(WEEKLY_FIELD_HINTS.titles),
});

type RawVideo = Pick<PlanScriptDraft, 'title' | 'why' | 'beats' | 'closingLine'>;

// A text trimmed and cut at a word to at most `max` characters.
const cut = (text: string, max: number) =>
  cutAtWord(text.trim(), (value) => value.length <= max);

// What the weekly calls know about the brand. `facts` and `direction` are the confirmed ones.
export interface PlanWriteContext {
  orgId: string;
  name: string;
  locale: string;
  direction: string;
  facts: PlanFacts;
}

// What a video set is written from: the brand's confirmed `facts` and `direction`, or null for both when the brand has no
// weekly plan (a video of its own: then only the name and the language are known). A `PlanWriteContext` fits it.
export interface VideoSetWriteContext {
  orgId: string;
  name: string;
  locale: string;
  direction: string | null;
  facts: PlanFacts | null;
}

// What a week or a day is written from.
export interface PlanVideoContext extends PlanWriteContext {
  idea: string;
  clusterTitle: string;
  problem: string;
  brief: string | null;
  briefEdited: boolean;
  urgentNote: string | null;
  // The titles of the other days of the week, which this one must differ from.
  otherTitles: string[];
}

// One video day to write: the day of the week, its date, the angle code picked, and what it starts from.
export interface PlanSlot {
  dayIndex: number;
  date: string;
  angle: Angle;
  carried?: { title: string };
  outlineTitle?: string;
}

// One written video day.
export interface PlanDayDraft {
  dayIndex: number;
  title: string;
  why: string;
  beats: PlanBeat[];
  closingLine: string;
}

// One refined instant idea: the script of the owner's own video (no day, no angle).
export interface PlanInstantDraft {
  title: string;
  why: string;
  beats: PlanBeat[];
  closingLine: string;
}

// One video of a video set, written without a date: the session sets the dates.
export interface PlanVideoSetDraft extends PlanInstantDraft {
  ref: string;
}

// One Q&A entry from an interview round, sent to the video-set writer in chronological order.
export interface VideoSetClarification {
  round: number;
  question: string;
  answer: string;
  fromUserText?: boolean;
}

// What a chat call (a setup round, the proposal or a revise) is made from.
export interface PlanChatInput {
  orgId: string;
  brandContext: string;
  // The stored earlier turns, re-sent exactly as they were stored.
  turns: ChatTurn[];
  newUserTurn: string;
}

// One written round of an interview chat.
export interface PlanChatRound {
  direction: string;
  questions: PlanQuestion[];
  readyForPlan: boolean;
  assistantTurn: string;
  usage: PlanUsage;
}

@Injectable()
export class ContentPlanGenerator {
  private readonly _logger = new Logger(ContentPlanGenerator.name);

  // Receives the AI cost ledger (TCL-03: one row per call, also a failed one) and Anthropic's client for all
  // content-plan calls (setup, Q&A rounds, roadmap, outlines, and standalone single-prompt script writing).
  constructor(
    private _aiCost: AiCostService | undefined,
    private _anthropic: AnthropicService
  ) {}

  // One planning call through Claude with ephemeral prompt caching on the shared rules, frame, and brand context.
  // Anthropic refusing the key or billing is `PlanNotConfigured`; any other failure or unusable answer is
  // `PlanAiFailed` with a normalized reason. Logs ids and numbers only, never user text.
  private async ask<T>(
    orgId: string,
    key: PlannerPromptKey,
    brandContext: string,
    task: ChatTurn[],
    schema: z.ZodType<T>,
    _name: string
  ): Promise<{ data: T; text: string; usage: PlanUsage }> {
    if (!this._anthropic.configured()) {
      throw new PlanNotConfigured();
    }
    const frame = PLANNER_PROMPTS[key];
    const turns: PlanScriptTurn[] = task.filter(
      (turn): turn is PlanScriptTurn =>
        turn.role === 'user' || turn.role === 'assistant'
    );
    let answer;
    const startedAt = Date.now();
    const inputChars = jsonChars([
      PLANNER_RULES,
      brandContext,
      frame.body,
      ...turns,
    ]);
    try {
      answer = await this._anthropic.writePlanPart(
        PLANNER_MODEL,
        frame.effort,
        {
          systemRules: PLANNER_RULES,
          systemFrame: frame.body,
          brandContext,
          turns,
        },
        schema
      );
    } catch (error) {
      await this._aiCost?.record(
        'content_plan',
        key,
        [llmUsage({ model: PLANNER_MODEL, inputChars, startedAt, ok: false })],
        { organizationId: orgId }
      );
      const status =
        error instanceof Anthropic.APIError ? error.status : undefined;
      if (status === 401 || status === 402 || status === 403) {
        this._logger.error(
          `content plan: Anthropic key or billing refused status=${status}`
        );
        throw new PlanNotConfigured();
      }
      const reason = classifyScriptError(error);
      this._logger.warn(
        `content plan: call failed key=${key} org=${orgId} reason=${reason} status=${
          status ?? 'none'
        } apiErrorType=${apiErrorTypeOf(error)} error=${(error as Error)?.name ?? 'unknown'}`
      );
      throw new PlanAiFailed(undefined, reason);
    }
    const { usage } = answer;
    await this._aiCost?.record(
      'content_plan',
      key,
      [
        llmUsage({
          model: PLANNER_MODEL,
          reported: {
            ...(usage.prompt ? { prompt_tokens: usage.prompt } : {}),
            ...(usage.completion ? { completion_tokens: usage.completion } : {}),
            cached_tokens: usage.cached,
          },
          inputChars,
          outputChars: answer.text.length,
          startedAt,
          ok: !!answer.data,
        }),
      ],
      { organizationId: orgId }
    );
    this._logger.log(
      `content plan tokens key=${key} org=${orgId} model=${PLANNER_MODEL} prompt=${usage.prompt} cached=${usage.cached} completion=${usage.completion}`
    );
    if (!answer.data) {
      const reason = classifyStopReason(answer.stopReason, answer.parseReason);
      this._logger.warn(
        `content plan: unusable answer key=${key} org=${orgId} model=${PLANNER_MODEL} reason=${reason} stopReason=${answer.stopReason ?? 'none'}`
      );
      throw new PlanAiFailed(undefined, reason);
    }
    return { data: answer.data, text: answer.text, usage };
  }

  // One round of the setup interview: `chatRound` on the setup frame.
  setupRound(input: PlanChatInput): Promise<PlanChatRound> {
    return this.chatRound('planner.frame.setup', input);
  }

  // One round of an interview chat on the frame `frameKey` (the setup's, or the frame of a session kind). The owner's
  // first text, the answers and edits are in `newUserTurn`; the earlier rounds are in `turns`. Questions and options get
  // ids made here (q1.., o1..); `assistantTurn` is the raw answer text, stored as it was said. The answer is read as
  // `direction`, which a session stores as its summary. `hints` are the field hints of the answer schema: the setup's
  // unless a kind brings its own wording.
  async chatRound(
    frameKey: PlannerPromptKey,
    input: PlanChatInput,
    hints: RoundFieldHints = SETUP_FIELD_HINTS
  ): Promise<PlanChatRound> {
    const { data, text, usage } = await this.ask(
      input.orgId,
      frameKey,
      input.brandContext,
      [...input.turns, { role: 'user', content: input.newUserTurn }],
      hints === SETUP_FIELD_HINTS ? setupSchema : roundSchema(hints),
      'plan_setup'
    );
    const direction = cut(data.direction, LIMITS.direction);
    if (!direction) {
      throw new PlanAiFailed(undefined, 'invalid_output');
    }
    const questions: PlanQuestion[] = [];
    for (const question of data.questions) {
      const label = cut(question.text, LIMITS.other);
      // the options keep their place in the answer, so `recommendedIndexes` still point at the right ones
      const options = question.options
        .map((option, index) => ({ label: cut(option, LIMITS.other), index }))
        .filter((option) => option.label)
        .slice(0, MAX_ANSWER_OPTIONS);
      if (!label || options.length < MIN_OPTIONS) {
        continue;
      }
      if (questions.length === MAX_QUESTIONS) {
        break;
      }
      const number = questions.length + 1;
      // the positions of the recommended options that survived; a question takes one, so only its first counts
      const recommended = [
        ...new Set(
          question.recommendedIndexes.flatMap((recommendedIndex) => {
            const position = options.findIndex(
              (option) => option.index === recommendedIndex
            );
            return position < 0 ? [] : [position];
          })
        ),
      ].slice(0, question.multiple ? MAX_ANSWER_OPTIONS : 1);
      const recommendedOptionIds = (recommended.length ? recommended : [0]).map(
        (position) => `o${position + 1}`
      );
      questions.push({
        id: `q${number}`,
        text: label,
        options: options.map((option, index) => ({
          id: `o${index + 1}`,
          label: option.label,
        })),
        recommendedOptionId: recommendedOptionIds[0],
        multiple: !!question.multiple,
        recommendedOptionIds,
      });
    }
    return {
      direction,
      questions,
      readyForPlan: data.readyForPlan,
      assistantTurn: text,
      usage,
    };
  }

  // The structure of the plan (facts, themes, clusters) from the proposal chat (`newUserTurn` holds the direction, or
  // the owner's feedback on a revise). Themes and clusters get refs t1.. and c1.. made here; a cluster of an unknown
  // theme is dropped; the call fails when fewer than 3 themes remain or a theme has no cluster.
  async proposeStructure(input: PlanChatInput): Promise<{
    facts: PlanFacts;
    themes: { ref: string; name: string; description: string }[];
    clusters: { ref: string; themeRef: string; title: string; problem: string }[];
    assistantTurn: string;
    usage: PlanUsage;
  }> {
    const { data, text, usage } = await this.ask(
      input.orgId,
      'planner.frame.proposal',
      input.brandContext,
      [...input.turns, { role: 'user', content: input.newUserTurn }],
      proposalSchema,
      'plan_proposal'
    );
    const themeRefs = new Map<string, string>();
    const themes: { ref: string; name: string; description: string }[] = [];
    for (const theme of data.themes) {
      const name = cut(theme.name, LIMITS.title);
      if (!name || themeRefs.has(theme.ref) || themes.length === MAX_THEMES) {
        continue;
      }
      const ref = `t${themes.length + 1}`;
      themeRefs.set(theme.ref, ref);
      themes.push({ ref, name, description: cut(theme.description, LIMITS.why) });
    }
    const clusters: {
      ref: string;
      themeRef: string;
      title: string;
      problem: string;
    }[] = [];
    for (const cluster of data.clusters) {
      const themeRef = themeRefs.get(cluster.themeRef);
      const title = cut(cluster.title, LIMITS.title);
      const problem = cut(cluster.problem, LIMITS.other);
      if (!themeRef || !title || !problem) {
        continue;
      }
      clusters.push({ ref: `c${clusters.length + 1}`, themeRef, title, problem });
    }
    if (
      themes.length < MIN_THEMES ||
      themes.some((theme) => !clusters.some((c) => c.themeRef === theme.ref))
    ) {
      throw new PlanAiFailed(undefined, 'invalid_output');
    }
    return {
      facts: this.cleanFacts(data.facts),
      themes,
      clusters,
      assistantTurn: text,
      usage,
    };
  }

  // The facts as the owner may edit them later: trimmed, within the limits of the facts form, and a video length that
  // is one of the allowed ones (else the default).
  private cleanFacts(facts: z.infer<typeof proposalSchema>['facts']): PlanFacts {
    const list = (items: string[]) =>
      items
        .map((item) => cut(item, 500))
        .filter(Boolean)
        .slice(0, 20);
    const videoSeconds = (VIDEO_SECONDS as readonly number[]).includes(
      facts.videoSeconds
    )
      ? facts.videoSeconds
      : DEFAULT_VIDEO_SECONDS;
    return {
      whatWeDo: cut(facts.whatWeDo, 2000),
      usp: cut(facts.usp ?? '', 2000),
      audience: cut(facts.audience, 2000),
      idealCustomer: cut(facts.idealCustomer ?? '', 2000),
      problems: list(facts.problems),
      solution: cut(facts.solution, 2000),
      objections: list(facts.objections),
      tone: cut(facts.tone, 500),
      videoSeconds: videoSeconds as PlanFacts['videoSeconds'],
    };
  }

  // The brand context message of a confirmed plan.
  private contextOf(context: VideoSetWriteContext) {
    return brandContextMessage({
      name: context.name,
      locale: context.locale,
      facts: context.facts,
      direction: context.direction,
    });
  }

  // One idea per given week, in the same order.
  async writeIdeas(
    input: PlanWriteContext & {
      weeks: {
        weekStart: string;
        weekEnd: string;
        clusterTitle: string;
        problem: string;
        previousIdeas: string[];
      }[];
    }
  ): Promise<{ ideas: string[]; usage: PlanUsage }> {
    const { data, usage } = await this.ask(
      input.orgId,
      'planner.frame.roadmap',
      this.contextOf(input),
      [
        {
          role: 'user',
          content: stableJson({
            weeks: input.weeks.map((week) => ({
              weekStart: week.weekStart,
              weekEnd: week.weekEnd,
              clusterTitle: week.clusterTitle,
              problem: week.problem,
              previousIdeas: week.previousIdeas,
            })),
          }),
        },
      ],
      ideasSchema,
      'plan_ideas'
    );
    if (data.ideas.length !== input.weeks.length) {
      throw new PlanAiFailed(undefined, 'invalid_output');
    }
    const ideas = data.ideas.map((idea) => cut(idea, LIMITS.idea));
    if (ideas.some((idea) => !idea)) {
      throw new PlanAiFailed(undefined, 'invalid_output');
    }
    return { ideas, usage };
  }

  // One title per angle (one per video of the week), in the same order.
  async writeOutline(
    input: PlanWriteContext & {
      idea: string;
      clusterTitle: string;
      problem: string;
      angles: Angle[];
      videosPerWeek: number;
      excludeTitles?: string[];
    }
  ): Promise<{ titles: string[]; usage: PlanUsage }> {
    const excludeTitles = (input.excludeTitles ?? []).map((title) => title.trim()).filter(Boolean);
    const { data, usage } = await this.ask(
      input.orgId,
      'planner.frame.outline',
      this.contextOf(input),
      [
        {
          role: 'user',
          content: stableJson({
            idea: input.idea,
            clusterTitle: input.clusterTitle,
            problem: input.problem,
            videosPerWeek: input.videosPerWeek,
            titleMaxChars: LIMITS.title,
            ...(excludeTitles.length ? { excludeTitles } : {}),
            slots: input.angles.map((angle) => ({ angle })),
          }),
        },
      ],
      outlineSchema,
      'plan_outline'
    );
    if (data.titles.length !== input.angles.length) {
      throw new PlanAiFailed(undefined, 'invalid_output');
    }
    const titles = data.titles.map((title) => cut(title, LIMITS.title));
    if (titles.some((title) => !title)) {
      throw new PlanAiFailed(undefined, 'invalid_output');
    }
    return { titles, usage };
  }

  // A week of videos written one standalone concept at a time (bounded concurrency), so the script writer never sees
  // the rest of the week, angles, or brand direction. Validates `brief` before making any paid calls and cancels sibling
  // calls in a batch on fatal auth/config failure.
  async writeWeek(
    input: PlanVideoContext & { slots: PlanSlot[]; videosPerWeek?: number }
  ): Promise<{ brief: string; days: PlanDayDraft[]; usage: PlanUsage }> {
    const baseBrief =
      !input.briefEdited && input.urgentNote?.trim()
        ? `${input.idea.trim()}\n\nFocus: ${input.urgentNote.trim()}`
        : input.brief?.trim() || input.idea;
    const brief = cut(baseBrief, LIMITS.brief);
    if (!brief) {
      throw new PlanAiFailed(undefined, 'invalid_output');
    }
    const days: PlanDayDraft[] = new Array(input.slots.length);
    const totalUsage: PlanUsage = { prompt: 0, cached: 0, completion: 0 };
    const concurrency = 3;
    for (let start = 0; start < input.slots.length; start += concurrency) {
      const batch = input.slots.slice(start, start + concurrency);
      const controller = new AbortController();
      const results = await Promise.all(
        batch.map(async (slot) => {
          const topic = this.topicOfSlot(slot, input.idea);
          try {
            const { data, usage } = await this.writeStandaloneScript(
              input.orgId,
              'planner.frame.week',
              buildScriptPrompt(topic),
              [],
              controller.signal
            );
            return {
              day: this.cleanVideo(slot.dayIndex, data),
              usage,
            };
          } catch (error) {
            if (error instanceof PlanNotConfigured) {
              controller.abort();
            }
            throw error;
          }
        })
      );
      results.forEach((result, offset) => {
        days[start + offset] = result.day;
        totalUsage.prompt += result.usage.prompt;
        totalUsage.cached += result.usage.cached;
        totalUsage.completion += result.usage.completion;
      });
    }
    return { brief, days, usage: totalUsage };
  }

  // One video of a week written from its single standalone concept: the writer never sees the rest of the week or any
  // series framing.
  async writeDay(
    input: PlanVideoContext & { slot: PlanSlot; videosPerWeek: number }
  ): Promise<{ day: PlanDayDraft; usage: PlanUsage }> {
    const topic = this.topicOfSlot(input.slot, input.idea);
    const { data, usage } = await this.writeStandaloneScript(
      input.orgId,
      'planner.frame.day',
      buildScriptPrompt(topic)
    );
    return { day: this.cleanVideo(input.slot.dayIndex, data), usage };
  }

  // The owner's own idea written with the same standalone single-prompt script call.
  async writeInstantIdea(
    input: PlanWriteContext & { idea: string }
  ): Promise<{ day: PlanInstantDraft; usage: PlanUsage }> {
    const { data, usage } = await this.writeStandaloneScript(
      input.orgId,
      'planner.frame.instant',
      buildScriptPrompt(input.idea)
    );
    return { day: this.tidyVideo(data, this.slideLimitsOf(data.slideCount, false)), usage };
  }

  // One video of an Instant Video Plan written through the standalone single user-role prompt on Claude Haiku 5.5 (high
  // effort). First call sends the constant instruction + plain `userInput` (raw idea, plus any Q&A lines and user-edited
  // notes underneath when present). Revisions replay the prior turns and append plain `feedback`. Always returns 1 video
  // (`ref: 'v1'`). `slideCount` (1..30) is honored when requested; otherwise default 3..6 beats (1..30 on revise).
  async writeVideoSet(
    input: VideoSetWriteContext & {
      originalIdea: string;
      clarifications: VideoSetClarification[];
      userEditedBrief?: string | null;
      count: number;
      countFixed: boolean;
      turns: ChatTurn[];
      feedback: string | null;
    }
  ): Promise<{
    videos: PlanVideoSetDraft[];
    userTurn: string;
    assistantTurn: string;
    usage: PlanUsage;
  }> {
    const userTurn = input.feedback
      ? input.feedback.trim()
      : buildScriptPrompt(
          formatVideoSetUserInput({
            originalIdea: input.originalIdea,
            clarifications: input.clarifications,
            userEditedBrief: input.userEditedBrief,
          })
        );
    const priorTurns: PlanScriptTurn[] = input.feedback
      ? input.turns
          .filter(
            (turn): turn is PlanScriptTurn =>
              turn.role === 'user' || turn.role === 'assistant'
          )
      : [];
    const { data, text, usage } = await this.writeStandaloneScript(
      input.orgId,
      'planner.frame.video_set',
      userTurn,
      priorTurns
    );
    return {
      videos: [
        {
          ref: 'v1',
          ...this.tidyVideo(data, this.slideLimitsOf(data.slideCount, !!input.feedback)),
        },
      ],
      userTurn,
      assistantTurn: text,
      usage,
    };
  }

  // Beat count bounds derived from the model's reported `slideCount` (0 = default bounds).
  private slideLimitsOf(slideCount: number, isRevise: boolean) {
    const asked = Math.max(
      0,
      Math.min(MAX_INSTANT_BEATS, Math.round(Number(slideCount)) || 0)
    );
    if (asked > 0) {
      return { min: asked, max: asked };
    }
    return isRevise
      ? { min: 1, max: MAX_INSTANT_BEATS }
      : { min: MIN_BEATS, max: MAX_BEATS };
  }

  // The single standalone topic sent to the script writer for one slot (never mentions the week, series or other days).
  private topicOfSlot(slot: PlanSlot, fallbackIdea: string) {
    return slot.outlineTitle?.trim() || slot.carried?.title?.trim() || fallbackIdea;
  }

  // One standalone script call through Claude Haiku 5.5 at high effort, with zero system prompt wrapper and ephemeral
  // prompt caching on the constant prefix. Records AI cost (including failures) and maps auth/billing refusals to
  // `PlanNotConfigured`.
  private async writeStandaloneScript(
    orgId: string,
    key: PlannerPromptKey,
    userTurn: string,
    priorTurns: PlanScriptTurn[] = [],
    signal?: AbortSignal
  ): Promise<{ data: PlanScriptDraft; text: string; usage: PlanUsage }> {
    if (!this._anthropic.configured()) {
      throw new PlanNotConfigured();
    }
    const messages: PlanScriptTurn[] = [
      ...priorTurns,
      { role: 'user', content: userTurn },
    ];
    let answer;
    const startedAt = Date.now();
    const inputChars = jsonChars(messages);
    try {
      answer = await this._anthropic.writePlanScript(
        SCRIPT_MODEL,
        SCRIPT_EFFORT,
        messages,
        { cachePrefix: SCRIPT_USER_PROMPT_PREFIX, signal }
      );
    } catch (error) {
      // Sibling call aborted after another slot in the same batch hit PlanNotConfigured: don't log a fake timeout or cost row.
      if (signal?.aborted) {
        throw new PlanNotConfigured();
      }
      await this._aiCost?.record(
        'content_plan',
        key,
        [llmUsage({ model: SCRIPT_MODEL, inputChars, startedAt, ok: false })],
        { organizationId: orgId }
      );
      const status =
        error instanceof Anthropic.APIError ? error.status : undefined;
      if (status === 401 || status === 402 || status === 403) {
        this._logger.error(
          `content plan: Anthropic key or billing refused status=${status}`
        );
        throw new PlanNotConfigured();
      }
      const reason = classifyScriptError(error);
      this._logger.warn(
        `content plan: script call failed key=${key} org=${orgId} reason=${reason} status=${
          status ?? 'none'
        } apiErrorType=${apiErrorTypeOf(error)} error=${(error as Error)?.name ?? 'unknown'}`
      );
      throw new PlanAiFailed(undefined, reason);
    }
    const { usage } = answer;
    await this._aiCost?.record(
      'content_plan',
      key,
      [
        llmUsage({
          model: SCRIPT_MODEL,
          reported: {
            ...(usage.prompt ? { prompt_tokens: usage.prompt } : {}),
            ...(usage.completion ? { completion_tokens: usage.completion } : {}),
            cached_tokens: usage.cached,
          },
          inputChars,
          outputChars: answer.text.length,
          startedAt,
          ok: !!answer.data,
        }),
      ],
      { organizationId: orgId }
    );
    this._logger.log(
      `content plan tokens key=${key} org=${orgId} model=${SCRIPT_MODEL} prompt=${usage.prompt} cached=${usage.cached} completion=${usage.completion}`
    );
    if (!answer.data) {
      const reason = classifyStopReason(answer.stopReason, answer.parseReason);
      this._logger.warn(
        `content plan: unusable script answer key=${key} org=${orgId} model=${SCRIPT_MODEL} reason=${reason} stopReason=${answer.stopReason ?? 'none'}`
      );
      throw new PlanAiFailed(undefined, reason);
    }
    return { data: answer.data, text: answer.text, usage };
  }

  // One written video of a day: tidied, with the day it is for.
  private cleanVideo(dayIndex: number, video: RawVideo): PlanDayDraft {
    return { dayIndex, ...this.tidyVideo(video) };
  }

  // Removes em dashes and emojis that slip past the prompt instruction, without altering letters in any script.
  private cleanScriptPunctuation(text: string) {
    return text
      .replace(/\s*—\s*/g, ', ')
      .replace(/\p{Extended_Pictographic}/gu, '')
      .replace(/ {2,}/g, ' ')
      .trim();
  }

  // One written video, tidied and clamped: visible texts cut at a word, hooks cleaned for a slide, beats with an empty
  // hook or say dropped. Fails when the video has no title or fewer usable beats than `limits.min` (3 unless the owner
  // named a number of slides); keeps at most `limits.max` beats (6 unless the owner named a number of slides).
  private tidyVideo(
    video: RawVideo,
    limits: { min: number; max: number } = { min: MIN_BEATS, max: MAX_BEATS }
  ): PlanInstantDraft {
    const title = cut(this.cleanScriptPunctuation(video.title), LIMITS.title);
    const beats = video.beats
      .map((beat) => ({
        hook: cut(cleanSlideText(this.cleanScriptPunctuation(beat.hook)), LIMITS.hook),
        say: cut(this.cleanScriptPunctuation(beat.say), LIMITS.say),
      }))
      .filter((beat) => beat.hook && beat.say)
      .slice(0, limits.max);
    if (!title || beats.length < limits.min) {
      this._logger.warn(
        `content plan: tidied script rejected titleEmpty=${!title} usableBeats=${beats.length} minBeats=${limits.min}`
      );
      throw new PlanAiFailed(undefined, 'invalid_output');
    }
    return {
      title,
      why: cut(this.cleanScriptPunctuation(video.why), LIMITS.why),
      beats,
      closingLine: cut(this.cleanScriptPunctuation(video.closingLine), LIMITS.closingLine),
    };
  }
}
