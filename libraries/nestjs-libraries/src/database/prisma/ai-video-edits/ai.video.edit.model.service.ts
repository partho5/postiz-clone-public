// AI video editing (ai.video-editing), flow v2: the one model call of the server's steps (guide V4, sim: common.py:ask / cuts.py:ask), shared
// by the pause-label route and the workflow's steps. The answer of the same prompt is kept with the job, so a repeat of the request (the
// phone sends it again, or Temporal tries the step again after it failed later) does not pay for a call that worked and was accepted.
// The prompt and the answer go to the trace (Q30), never to the log.
import { createHash } from 'crypto';
import { Injectable, Optional } from '@nestjs/common';
import { AI_EDIT_V2_LLM } from '@gitroom/nestjs-libraries/ai-video-edit/v2/stages/ai.edit.stages';
import { AnthropicService } from '@gitroom/nestjs-libraries/anthropic/anthropic.service';
import {
  MUSE_CHAT_DEFAULT_MODEL,
  MuseChatService,
} from '@gitroom/nestjs-libraries/muse/muse.chat.service';
import { LlmUsage } from '@gitroom/nestjs-libraries/ai-video-edit/llm.usage';
import { EditLlmEffort } from '@gitroom/nestjs-libraries/ai-video-edit/edit.llm';
import { TraceService, TraceStep } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.service';
import { activityTrace, correlation } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.helpers';
import { AiVideoEditStageRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.stage.repository';
import { AiCostService } from '@gitroom/nestjs-libraries/database/prisma/ai-costs/ai.cost.service';

// One call: the trace step it belongs to, its short name, the prompt, the time one try may take (the SDK tries twice), and `accept`, which
// throws for an answer the step cannot use (a bad JSON): such an answer is not kept, so the next try asks again with the same request (Q14).
// `images` (the picture pick): pictures shown before the prompt, each after its label (V2); the kept answer is of the prompt and these urls.
export interface AiEditModelCall {
  step: TraceStep;
  call: string;
  provider?: 'anthropic' | 'meta';
  model?: string;
  system?: string;
  prompt: string;
  images?: Array<{ label: string; url: string }>;
  timeoutMs: number;
  // the call's reasoning effort when it is not AI_EDIT_V2_LLM's (owner 2026-12-15: the two effects calls run at low)
  effort?: EditLlmEffort;
  cachePrefix?: string;
  disableThinking?: boolean;
  accept?: (text: string) => void;
}

// Simple enum/index calls eligible for AI_EDIT_EXP_NO_THINK_SIMPLE=1.
const SIMPLE_CALLS = new Set(['pick', 'music', 'pause-labels']);

// The edit a call is made for: its ids, and the ids its cost row carries (the stored edit has them all).
export interface AiEditModelEdit {
  id: string;
  sessionId: string;
  organizationId?: string | null;
  userId?: string | null;
  aiCaptionId?: string | null;
}

@Injectable()
export class AiVideoEditModelService {
  constructor(
    private _stages: AiVideoEditStageRepository,
    private _anthropic: AnthropicService,
    private _trace: TraceService,
    // the AI cost ledger (TCL-02): every call made here writes its cost row
    private _aiCost?: AiCostService,
    @Optional() private _muse?: MuseChatService
  ) {}

  // The model's text for the call: the kept answer of the same prompt (`model_answer`, task id = sha256 [:16] of the prompt and any
  // non-default provider/model/effort/system/images/thinking options), else one call with `AI_EDIT_V2_LLM` (or `MuseChatService` for
  // provider `'meta'`). A failed call (or an answer `accept` refuses) is traced with its error class only and thrown as it came: the
  // caller decides what a missing answer means (the sim's pause labels fall back, every flow step fails and is tried again by its
  // activity's retry policy, then the edit is refunded). Every call made (not a kept answer) writes its row in the AI cost ledger,
  // a failed one too, with the edit's account, user and caption job when the edit carries them.
  async ask(edit: AiEditModelEdit, call: AiEditModelCall): Promise<string> {
    const provider = call.provider ?? 'anthropic';
    const isMeta = provider === 'meta';
    const defaultModel = isMeta ? MUSE_CHAT_DEFAULT_MODEL : AI_EDIT_V2_LLM.model;
    const model = call.model?.trim() || defaultModel;
    const system = call.system?.trim() ? call.system : undefined;
    const defaultEffort = isMeta ? undefined : AI_EDIT_V2_LLM.effort;
    const effectiveEffort = isMeta ? call.effort : (call.effort ?? AI_EDIT_V2_LLM.effort);
    const disableThinking =
      !isMeta &&
      (call.disableThinking ?? (process.env.AI_EDIT_EXP_NO_THINK_SIMPLE === '1' && SIMPLE_CALLS.has(call.call)));

    const keyMeta: Record<string, string> = {};
    if (provider !== 'anthropic') keyMeta.provider = provider;
    if (model !== defaultModel) keyMeta.model = model;
    if (effectiveEffort !== defaultEffort && effectiveEffort !== undefined) keyMeta.effort = effectiveEffort;
    if (system !== undefined) keyMeta.system = system;

    const baseKey: unknown[] = [
      call.prompt,
      ...(call.images?.length ? [call.images] : []),
      ...(disableThinking ? ['no_think'] : []),
    ];
    const keyPayload = Object.keys(keyMeta).length > 0
      ? [...baseKey, keyMeta]
      : baseKey.length === 1
        ? call.prompt
        : baseKey;
    const sha = createHash('sha256')
      .update(typeof keyPayload === 'string' ? keyPayload : JSON.stringify(keyPayload), 'utf8')
      .digest('hex')
      .slice(0, 16);
    const record = (kind: 'input' | 'output' | 'error', payload: object, extra: { durationMs?: number; ok?: boolean } = {}) =>
      this._trace.record(edit.id, {
        step: call.step,
        kind,
        attempt: activityTrace().attempt,
        ...extra,
        payload: { ...correlation(edit), call: call.call, prompt_sha: sha, ...payload },
      });
    const kept = (await this._stages.find(edit.id, 'model_answer', sha))?.answer as { text?: unknown } | null | undefined;
    if (typeof kept?.text === 'string') {
      await record(
        'output',
        isMeta ? { provider, model, answer_chars: kept.text.length, cached: true } : { answer: kept.text, cached: true },
        { ok: true }
      );
      return kept.text;
    }
    if (isMeta && !this._muse) {
      throw new Error('MuseChatService is not configured for provider "meta"');
    }
    const llm = { model, effort: effectiveEffort ?? AI_EDIT_V2_LLM.effort };
    await record(
      'input',
      isMeta
        ? {
            provider,
            model,
            ...(call.effort ? { effort: call.effort } : {}),
            prompt_chars: call.prompt.length,
            ...(system !== undefined ? { system_chars: system.length } : {}),
          }
        : {
            prompt: call.prompt,
            effort: llm.effort,
            ...(disableThinking ? { disable_thinking: true } : {}),
            ...(call.images?.length ? { images: call.images } : {}),
          }
    );
    const usage: LlmUsage[] = [];
    const started = Date.now();
    let text: string;
    try {
      text = isMeta
        ? await this._muse!.askText(
            {
              model: call.model,
              system: call.system,
              prompt: call.prompt,
              effort: call.effort,
            },
            usage
          )
        : await this._anthropic.askText(
            {
              ...llm,
              prompt: call.prompt,
              timeoutMs: call.timeoutMs,
              ...(call.cachePrefix ? { cachePrefix: call.cachePrefix } : {}),
              ...(disableThinking ? { disableThinking: true } : {}),
              ...(call.images?.length ? { images: call.images } : {}),
            },
            usage
          );
      call.accept?.(text);
    } catch (err) {
      await this.cost(edit, call, usage);
      await record(
        'error',
        {
          ...(isMeta ? { provider, model } : {}),
          error_class: (err as Error)?.name ?? 'Error',
          usage,
        },
        { durationMs: Date.now() - started, ok: false }
      );
      throw err;
    }
    await this.cost(edit, call, usage);
    await this._stages.put({ editId: edit.id, stage: 'model_answer', taskId: sha, request: { call: call.call }, answer: { text } });
    await record(
      'output',
      isMeta ? { provider, model, answer_chars: text.length, usage } : { answer: text, usage },
      { durationMs: Date.now() - started, ok: true }
    );
    return text;
  }

  // The cost rows of the calls `ask` made (the step and the call's short name, the edit's ids). Never throws.
  private async cost(edit: AiEditModelEdit, call: AiEditModelCall, usage: LlmUsage[]) {
    await this._aiCost?.record('video_edit', call.step, usage, {
      editId: edit.id,
      captionId: edit.aiCaptionId,
      organizationId: edit.organizationId,
      userId: edit.userId,
      call: call.call,
    });
  }
}
