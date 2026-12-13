import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { LlmUsage } from '@gitroom/nestjs-libraries/ai-video-edit/llm.usage';
import { AiCostRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-costs/ai.cost.repository';
import { AI_MODEL_PRICES, providerOfModel } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/ai.model.prices';

// What a row is part of: the AI edit, the caption job (transcription and the post text of each channel), the content plan,
// or any other AI call that serves a user.
export type AiCostArea = 'video_edit' | 'captions' | 'content_plan' | 'other';

// The ids a row carries: the edit, the caption job (`AiCaption`), the account and the user, and the call's short name.
export interface AiCostIds {
  editId?: string | null;
  captionId?: string | null;
  organizationId?: string | null;
  userId?: string | null;
  call?: string | null;
}

// The longest a ledger write may hold up the call that made it (the same as a trace row of an edit).
const AI_COST_TIMEOUT_MS = 2000;

// The dollar cost of one call in millionths of a dollar, from its model's price; `priced` is false when the model (or
// the kind of price the call needs) is not in the price list, and then the cost is 0. Input tokens include the cached
// ones (Anthropic's and OpenAI's usage both count them in), so only the rest is priced as plain input.
export const costOfCall = (call: LlmUsage): { costMicroUsd: number; priced: boolean } => {
  const price = AI_MODEL_PRICES[call.model];
  if (!price) {
    return { costMicroUsd: 0, priced: false };
  }
  if (call.audio_seconds !== undefined && call.audio_seconds > 0 && !(call.input_tokens || call.output_tokens)) {
    if (price.audioPerMinute === undefined) {
      return { costMicroUsd: 0, priced: false };
    }
    return { costMicroUsd: Math.round((call.audio_seconds / 60) * price.audioPerMinute * 1e6), priced: true };
  }
  if (price.inputPerM === undefined || price.outputPerM === undefined) {
    return { costMicroUsd: 0, priced: false };
  }
  const cached = Math.min(Math.max(call.cached_tokens ?? 0, 0), call.input_tokens);
  const plain = call.input_tokens - cached;
  // dollars per million tokens = micro dollars per token
  const micro = plain * price.inputPerM + cached * (price.cachedInputPerM ?? price.inputPerM) + call.output_tokens * price.outputPerM;
  return { costMicroUsd: Math.round(micro), priced: true };
};

@Injectable()
export class AiCostService {
  private readonly _logger = new Logger(AiCostService.name);

  constructor(private _aiCostRepository: AiCostRepository) {}

  // Writes one ledger row per call, priced by its model. Never throws and never waits longer than AI_COST_TIMEOUT_MS: a
  // ledger row is never worth a failed or a delayed call (a write that is still running then ends on its own).
  async record(area: AiCostArea, step: string, calls: LlmUsage[], ids: AiCostIds = {}) {
    if (!calls.length) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const rows: Prisma.AiCostCreateManyInput[] = calls.map((call) => {
        const cost = costOfCall(call);
        return {
          area,
          step,
          call: ids.call ?? null,
          model: call.model,
          provider: providerOfModel(call.model),
          editId: ids.editId ?? null,
          captionId: ids.captionId ?? null,
          organizationId: ids.organizationId ?? null,
          userId: ids.userId ?? null,
          inputTokens: call.input_tokens,
          outputTokens: call.output_tokens,
          cachedTokens: call.cached_tokens ?? null,
          images: call.images ?? null,
          audioSeconds: call.audio_seconds ?? null,
          estimated: call.estimated,
          ok: call.ok,
          latencyMs: call.latency_ms,
          costMicroUsd: cost.costMicroUsd,
          priced: cost.priced,
        };
      });
      const write = Promise.resolve(this._aiCostRepository.createMany(rows));
      // a write that loses the race must not become an unhandled rejection later
      write.catch(() => undefined);
      await Promise.race([
        write,
        new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            this._logger.warn('An AI cost row took too long and was left running');
            resolve();
          }, AI_COST_TIMEOUT_MS);
        }),
      ]);
    } catch (err) {
      this._logger.warn(`An AI cost row could not be recorded: ${(err as Error)?.name}`);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }
}
