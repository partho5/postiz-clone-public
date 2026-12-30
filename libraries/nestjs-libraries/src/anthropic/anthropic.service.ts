import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod/v4';
import {
  CaptionDraft,
  CaptionEffort,
  CaptionMessage,
  CaptionSchema,
  EditDirection,
  EditDirectionSchema,
  EditIconPicks,
  EditLlmClient,
  EditLlmEffort,
  EditLlmMessage,
  EditTextsDraft,
  EditTextsSchema,
  IconPicksSchema,
  splitSystem,
} from '@gitroom/nestjs-libraries/ai-video-edit/edit.llm';
import {
  LlmUsage,
  jsonChars,
  llmUsage,
} from '@gitroom/nestjs-libraries/ai-video-edit/llm.usage';

// The most a decision call may write, thinking included: Claude Haiku 5.5 thinks by default and the thinking counts here,
// so a short answer still needs room.
const MAX_TOKENS = 16000;

// Each call is two tries (maxRetries 1), so the per-try timeout times two must fit the activity that makes the call:
// the writer runs in writeEdit (10 minutes): 240 s per try, 8 minutes at most. The icon picker runs in planEdit
// (2 minutes): 60 s per try, as the OpenAI picker.
const WRITER_TIMEOUT_MS = 240 * 1000;
const PICKER_TIMEOUT_MS = 60 * 1000;
// The director runs in directEdit, in an activity with the writer's 10 minutes: the writer's timeout.
const DIRECTOR_TIMEOUT_MS = WRITER_TIMEOUT_MS;
// A caption call is two tries as well; the caption activity has 10 minutes for a few platforms, a draft and a shorter retry each.
const CAPTION_TIMEOUT_MS = 120 * 1000;

// AI edit flow v2 (guide V4, sim: common.py:ask_claude): a free-text call writes at most 64000 tokens, thinking included, and names the
// API version the sim used.
const TEXT_MAX_TOKENS = 64000;
const TEXT_API_VERSION = '2026-10-21';

// One free-text call of flow v2: the prompt, and pictures (each after its text label, as URL blocks) shown before it.
export interface EditTextRequest {
  model: string;
  effort: EditLlmEffort;
  prompt: string;
  images?: { label: string; url: string }[];
  timeoutMs: number;
  // Optional static prefix of `prompt` to mark with Anthropic ephemeral prompt caching.
  cachePrefix?: string;
  // Optional flag to disable adaptive thinking (for simple enum/index calls).
  disableThinking?: boolean;
}

// The answer of a call as the schema's shape: only a finished answer that is valid JSON of that shape is an answer. A
// refusal, a cut-off answer, an empty one or text that is not the shape is null (the text is never logged).
const readAnswer = <T>(
  stopReason: string | null,
  text: string,
  schema: z.ZodType<T>
): { data: T | null; reason?: string } => {
  if (stopReason !== 'end_turn') {
    return { data: null, reason: stopReason ?? 'no stop reason' };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { data: null, reason: 'invalid json' };
  }
  const checked = schema.safeParse(json);
  return checked.success ? { data: checked.data } : { data: null, reason: 'schema mismatch' };
};

// Structured output schema for one standalone short video script written by Claude Haiku 5.5 for the content plan.
export const PlanScriptSchema = z.object({
  slideCount: z
    .number()
    .describe(
      'The exact number of slides requested in the latest user request (1 to 30), or 0 when no slide count is specified (or unchanged on a revision).'
    ),
  title: z
    .string()
    .describe('Short, specific, complete title within 60 characters.'),
  why: z
    .string()
    .describe('One short line on the problem this video helps the viewer understand.'),
  beats: z
    .array(
      z.object({
        hook: z
          .string()
          .describe('Minimal on-screen cue of 1 to 4 words, plain text, no emoji, no em dash.'),
        say: z
          .string()
          .describe('Spoken voiceover narration for this slide, no emoji, no em dash.'),
      })
    )
    .describe('4 slides by default, or the requested slide count in speaking order.'),
  closingLine: z
    .string()
    .describe('One short closing spoken line, no emoji, no em dash.'),
});

export type PlanScriptDraft = z.infer<typeof PlanScriptSchema>;

// One conversation turn sent to `writePlanScript` (user-only on first write; alternating user/assistant on revise).
export type PlanScriptTurn = { role: 'user' | 'assistant'; content: string };

// Token usage returned by `writePlanScript` (`prompt` includes cache read/write tokens so the ledger counts consistently).
export type PlanScriptUsage = { prompt: number; cached: number; completion: number };

// Keep per-call duration bounded so a 7-day week (batches of 3) stays under Temporal's 10-minute activity timeout.
const SCRIPT_TIMEOUT_MS = 90_000;
// High-effort adaptive thinking tokens share max_tokens with the JSON answer, so give scripts extra headroom over 16K.
const SCRIPT_MAX_TOKENS = 32_000;

// The Anthropic side of the AI video editing decision calls (the writer and the icon picker), in structured outputs:
// the API constrains the answer to the schema, and the answer is checked again before it is returned.
@Injectable()
export class AnthropicService implements EditLlmClient {
  private _logger = new Logger(AnthropicService.name);
  private _client: Anthropic | undefined;
  private _clientKey: string | undefined;

  // Reuses one SDK client per API key value (rebuilds automatically if the env key changes).
  private client(): Anthropic {
    const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
    if (!this._client || this._clientKey !== apiKey) {
      this._client = new Anthropic({ apiKey });
      this._clientKey = apiKey;
    }
    return this._client;
  }

  // Whether ANTHROPIC_API_KEY is set (an app-level key, not a workspace credential).
  configured() {
    return !!process.env.ANTHROPIC_API_KEY?.trim();
  }

  // Writes one structured content-plan decision part (Q&A round, proposal structure, roadmap ideas, or weekly outline)
  // through Claude with `system` prompt caching (`cache_control: ephemeral`) and strictly one attempt (`maxRetries: 0`).
  // Maps `minimal` effort to `low` (Claude has no `minimal`). Returns normalized metadata so the caller can classify
  // refusals, cut-offs, and parse failures without logging user text.
  async writePlanPart<T>(
    model: string,
    effort: 'minimal' | 'low' | 'medium' | 'high',
    input: {
      systemRules: string;
      systemFrame: string;
      brandContext: string;
      turns: PlanScriptTurn[];
    },
    schema: z.ZodType<T>
  ): Promise<{
    data: T | null;
    text: string;
    usage: PlanScriptUsage;
    stopReason: string | null;
    refusalCategory: string | null;
    parseReason?: string;
  }> {
    const mappedEffort: EditLlmEffort = effort === 'minimal' ? 'low' : effort;
    const system: Anthropic.TextBlockParam[] = [input.systemRules, input.systemFrame]
      .filter((text) => text.trim().length > 0)
      .map((text) => ({
        type: 'text' as const,
        text,
        cache_control: { type: 'ephemeral' as const },
      }));
    const hasBrandContext = input.brandContext.trim().length > 0;
    // Combine brand context with the first user turn and merge any adjacent same-role turns (skipping empty blocks)
    // so Anthropic never receives an empty `cache_control` block or consecutive same-role messages.
    const apiMessages: Anthropic.MessageParam[] = [];
    const pushText = (role: 'user' | 'assistant', blocks: Anthropic.TextBlockParam[]) => {
      if (!blocks.length) {
        return;
      }
      const prev = apiMessages[apiMessages.length - 1];
      if (prev && prev.role === role) {
        const prevBlocks: Anthropic.TextBlockParam[] =
          typeof prev.content === 'string'
            ? [{ type: 'text', text: prev.content }]
            : (prev.content as Anthropic.TextBlockParam[]);
        prev.content = [...prevBlocks, ...blocks];
        return;
      }
      apiMessages.push({
        role,
        content:
          blocks.length === 1 && !blocks[0].cache_control
            ? blocks[0].text
            : blocks,
      });
    };
    let contextInserted = !hasBrandContext;
    for (const turn of input.turns) {
      if (!turn.content.trim().length) {
        continue;
      }
      if (!contextInserted && turn.role === 'user') {
        contextInserted = true;
        pushText('user', [
          {
            type: 'text',
            text: input.brandContext,
            cache_control: { type: 'ephemeral' },
          },
          { type: 'text', text: turn.content },
        ]);
      } else {
        pushText(turn.role, [{ type: 'text', text: turn.content }]);
      }
    }
    if (!contextInserted) {
      apiMessages.unshift({
        role: 'user',
        content: [
          {
            type: 'text',
            text: input.brandContext,
            cache_control: { type: 'ephemeral' },
          },
        ],
      });
    }
    const response = await this.client().messages.create(
      {
        model,
        // Adaptive thinking shares max_tokens with the JSON answer; give medium and high effort full headroom.
        max_tokens: mappedEffort === 'low' ? MAX_TOKENS : SCRIPT_MAX_TOKENS,
        thinking: { type: 'adaptive' },
        output_config: { effort: mappedEffort, format: zodOutputFormat(schema) },
        ...(system.length ? { system } : {}),
        messages: apiMessages,
      },
      {
        timeout: SCRIPT_TIMEOUT_MS,
        // Single attempt only: surface a clear message on failure so the user decides whether to retry.
        maxRetries: 0,
        headers: { 'anthropic-version': TEXT_API_VERSION },
      }
    );
    const text = response.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('');
    const cached = response.usage.cache_read_input_tokens ?? 0;
    const written = response.usage.cache_creation_input_tokens ?? 0;
    const stopReason = response.stop_reason ?? null;
    const refusalCategory = response.stop_details?.category ?? null;
    const parsed = readAnswer(stopReason, text, schema);
    if (!parsed.data) {
      const categoryTag = refusalCategory ? ` category=${refusalCategory}` : '';
      this._logger.warn(
        `A plan part answered without a usable result (${parsed.reason ?? 'unknown'}${categoryTag})`
      );
    }
    return {
      data: parsed.data,
      text,
      usage: {
        prompt: response.usage.input_tokens + cached + written,
        cached,
        completion: response.usage.output_tokens,
      },
      stopReason,
      refusalCategory,
      ...(parsed.reason ? { parseReason: parsed.reason } : {}),
    };
  }

  // Writes one standalone content-plan video script as structured JSON with no system prompt wrapper: the first call
  // sends one `user` message, and revisions replay prior turns plus the owner's plain feedback. When `cachePrefix` is
  // provided and matches the start of turn 0, that prefix is marked with `cache_control: ephemeral` so Anthropic caches
  // it across calls and revisions. Throws API errors for the generator to map (401/402/403 -> not configured); returns
  // `data: null` (with a diagnostic warning log) when stopped abnormally or unparseable.
  async writePlanScript(
    model: string,
    effort: EditLlmEffort,
    messages: PlanScriptTurn[],
    options?: { cachePrefix?: string; signal?: AbortSignal }
  ): Promise<{
    data: PlanScriptDraft | null;
    text: string;
    usage: PlanScriptUsage;
    stopReason: string | null;
    refusalCategory: string | null;
    parseReason?: string;
  }> {
    const cachePrefix = options?.cachePrefix;
    const apiMessages = messages.map((message, index) => {
      if (
        index === 0 &&
        message.role === 'user' &&
        cachePrefix &&
        message.content.startsWith(cachePrefix)
      ) {
        const rest = message.content.slice(cachePrefix.length);
        return {
          role: 'user' as const,
          content: [
            {
              type: 'text' as const,
              text: cachePrefix,
              cache_control: { type: 'ephemeral' as const },
            },
            ...(rest ? [{ type: 'text' as const, text: rest }] : []),
          ],
        };
      }
      return message;
    });
    const response = await this.client().messages.create(
      {
        model,
        max_tokens: SCRIPT_MAX_TOKENS,
        thinking: { type: 'adaptive' },
        output_config: { effort, format: zodOutputFormat(PlanScriptSchema) },
        messages: apiMessages,
      },
      {
        timeout: SCRIPT_TIMEOUT_MS,
        // Single attempt only: if a script call fails, surface a clear message so the user decides whether to retry.
        maxRetries: 0,
        signal: options?.signal,
        headers: { 'anthropic-version': TEXT_API_VERSION },
      }
    );
    const text = response.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('');
    const cached = response.usage.cache_read_input_tokens ?? 0;
    const written = response.usage.cache_creation_input_tokens ?? 0;
    const stopReason = response.stop_reason ?? null;
    const refusalCategory = response.stop_details?.category ?? null;
    const parsed = readAnswer(stopReason, text, PlanScriptSchema);
    if (!parsed.data) {
      const categoryTag = refusalCategory ? ` category=${refusalCategory}` : '';
      this._logger.warn(
        `A plan script answered without a usable result (${parsed.reason ?? 'unknown'}${categoryTag})`
      );
    }
    return {
      data: parsed.data,
      text,
      usage: {
        prompt: response.usage.input_tokens + cached + written,
        cached,
        completion: response.usage.output_tokens,
      },
      stopReason,
      refusalCategory,
      ...(parsed.reason ? { parseReason: parsed.reason } : {}),
    };
  }

  writeEditTexts(
    model: string,
    effort: EditLlmEffort,
    messages: EditLlmMessage[],
    usage?: LlmUsage[]
  ): Promise<EditTextsDraft | null> {
    return this.complete(
      model,
      effort,
      messages,
      EditTextsSchema,
      WRITER_TIMEOUT_MS,
      usage
    );
  }

  pickEditIcons(
    model: string,
    effort: EditLlmEffort,
    messages: EditLlmMessage[],
    usage?: LlmUsage[]
  ): Promise<EditIconPicks | null> {
    return this.complete(
      model,
      effort,
      messages,
      IconPicksSchema,
      PICKER_TIMEOUT_MS,
      usage
    );
  }

  directEdit(
    model: string,
    effort: EditLlmEffort,
    messages: EditLlmMessage[],
    usage?: LlmUsage[]
  ): Promise<EditDirection | null> {
    return this.complete(
      model,
      effort,
      messages,
      EditDirectionSchema,
      DIRECTOR_TIMEOUT_MS,
      usage
    );
  }

  // The caption of a post (ai.video-captions). Claude has no `minimal` effort: it is `low`.
  writeCaption(
    model: string,
    effort: CaptionEffort,
    messages: CaptionMessage[],
    usage?: LlmUsage[]
  ): Promise<CaptionDraft | null> {
    return this.complete(
      model,
      effort === 'minimal' ? 'low' : effort,
      messages,
      CaptionSchema,
      CAPTION_TIMEOUT_MS,
      usage
    );
  }

  // AI edit flow v2 (guide V4, sim: common.py:ask_claude): one call that answers free text, not a schema. Throws on a refusal or a call
  // that failed (the caller decides what a missing answer means); a cut-off answer (max_tokens) is returned as it is, as the sim does.
  async askText(request: EditTextRequest, usage?: LlmUsage[]): Promise<string> {
    const startedAt = Date.now();
    const inputChars = request.prompt.length + (request.images ?? []).reduce((sum, image) => sum + image.label.length, 0);
    const cachePrefix = request.cachePrefix && request.prompt.startsWith(request.cachePrefix) ? request.cachePrefix : undefined;
    const promptBlocks = cachePrefix
      ? [
          { type: 'text' as const, text: cachePrefix, cache_control: { type: 'ephemeral' as const } },
          ...(request.prompt.length > cachePrefix.length
            ? [{ type: 'text' as const, text: request.prompt.slice(cachePrefix.length) }]
            : []),
        ]
      : [{ type: 'text' as const, text: request.prompt }];
    const content = request.images?.length
      ? [
          ...request.images.flatMap((image) => [
            { type: 'text' as const, text: image.label },
            { type: 'image' as const, source: { type: 'url' as const, url: image.url } },
          ]),
          ...promptBlocks,
        ]
      : cachePrefix
        ? promptBlocks
        : request.prompt;
    let recorded = false;
    try {
      const response = await this.client().messages.create(
        {
          model: request.model,
          max_tokens: TEXT_MAX_TOKENS,
          thinking: request.disableThinking ? { type: 'disabled' as const } : { type: 'adaptive' as const },
          ...(request.disableThinking ? {} : { output_config: { effort: request.effort } }),
          messages: [{ role: 'user', content }],
        },
        { timeout: request.timeoutMs, maxRetries: 1, headers: { 'anthropic-version': TEXT_API_VERSION } }
      );
      const text = response.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
      const cached = response.usage.cache_read_input_tokens ?? 0;
      const written = response.usage.cache_creation_input_tokens ?? 0;
      usage?.push(
        llmUsage({
          model: response.model || request.model,
          reported: {
            input_tokens: response.usage.input_tokens + cached + written,
            output_tokens: response.usage.output_tokens,
            cached_tokens: cached,
          },
          inputChars,
          outputChars: text.length,
          startedAt,
          ok: response.stop_reason !== 'refusal',
          images: request.images?.length,
        })
      );
      recorded = true;
      if (response.stop_reason === 'refusal') {
        throw new Error('The model refused');
      }
      return text;
    } catch (err) {
      if (!recorded) {
        usage?.push(llmUsage({ model: request.model, inputChars, startedAt, ok: false }));
      }
      throw err;
    }
  }

  private async complete<T>(
    model: string,
    effort: EditLlmEffort,
    messages: EditLlmMessage[],
    schema: z.ZodType<T>,
    timeout: number,
    usage?: LlmUsage[]
  ): Promise<T | null> {
    const startedAt = Date.now();
    const inputChars = jsonChars(messages);
    const { system, rest } = splitSystem(messages);
    try {
      const response = await this.client().messages.create(
        {
          model,
          max_tokens: MAX_TOKENS,
          thinking: { type: 'adaptive' },
          output_config: { effort, format: zodOutputFormat(schema) },
          ...(system ? { system } : {}),
          messages: rest,
        },
        { timeout, maxRetries: 1 }
      );
      const text = response.content
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('');
      const cached = response.usage.cache_read_input_tokens ?? 0;
      const written = response.usage.cache_creation_input_tokens ?? 0;
      // The provider's input count leaves the cached tokens out: they are added back, so the ledger counts the input the
      // same way for every provider.
      usage?.push(
        llmUsage({
          model: response.model || model,
          reported: {
            input_tokens: response.usage.input_tokens + cached + written,
            output_tokens: response.usage.output_tokens,
            cached_tokens: cached,
          },
          inputChars,
          outputChars: text.length,
          startedAt,
          ok: true,
        })
      );
      const parsed = readAnswer(response.stop_reason, text, schema);
      if (!parsed.data)
        this._logger.warn(
          `A decision answered without a usable result (${parsed.reason ?? 'unknown'})`
        );
      return parsed.data;
    } catch (err) {
      usage?.push(llmUsage({ model, inputChars, startedAt, ok: false }));
      throw err;
    }
  }
}
