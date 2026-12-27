// AI cost ledger (TCL-01): the dollar cost of a call per model (tokens, cached tokens, audio), an unknown model, and a
// write that fails. Runs on a hand-made repository; needs no database.
jest.mock('@gitroom/nestjs-libraries/upload/r2.uploader', () => ({
  R2: { send: jest.fn() },
  R2_BUCKET: 'test-bucket',
}));

import { AiCostService, costOfCall } from '@gitroom/nestjs-libraries/database/prisma/ai-costs/ai.cost.service';
import { priceOfModel } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/ai.model.prices';
import { PLANNER_MODEL } from '@gitroom/nestjs-libraries/database/prisma/content-plan/prompts';
import { PROMPT_BOOK_MODEL } from '@gitroom/nestjs-libraries/database/prisma/prompt-book/prompt.book.defaults';
import { EDIT_DECISION_MODEL, EDIT_FALLBACK_MODEL, EDIT_LLM_OPTIONS } from '@gitroom/nestjs-libraries/ai-video-edit/edit.llm';
import { AI_EDIT_V2_LLM } from '@gitroom/nestjs-libraries/ai-video-edit/v2/stages/ai.edit.stages';
import { CLEF_MODEL, CLEF_MODEL_ID } from '@gitroom/nestjs-libraries/ai-video-edit/clef.omni.client';
import { ELEVENLABS_MODEL } from '@gitroom/nestjs-libraries/muse/elevenlabs.transcription.service';
import type { LlmUsage } from '@gitroom/nestjs-libraries/ai-video-edit/llm.usage';

const call = (over: Partial<LlmUsage> = {}): LlmUsage => ({
  model: 'claude-sonnet-5-5',
  input_tokens: 1000,
  output_tokens: 200,
  estimated: false,
  latency_ms: 800,
  ok: true,
  ...over,
});

describe('ai cost ledger: costOfCall', () => {
  it('prices input and output tokens by the model', () => {
    // 1000 x $2/M + 200 x $10/M = $0.002 + $0.002 = 4000 micro dollars
    expect(costOfCall(call())).toEqual({ costMicroUsd: 4000, priced: true });
  });

  it('prices cached input tokens at the cache price, inside the input tokens', () => {
    // 400 plain x $2/M + 600 cached x $0.10/M + 200 x $10/M = 800 + 60 + 2000
    expect(costOfCall(call({ cached_tokens: 600 }))).toEqual({ costMicroUsd: 2860, priced: true });
  });

  it('prices cached tokens as input when the model has no cache price', () => {
    expect(costOfCall(call({ model: 'claude-haiku-5-5', cached_tokens: 500 }))).toEqual({ costMicroUsd: 200, priced: true });
  });

  it('prices an OpenAI model', () => {
    // 10000 x $0.05/M + 1000 x $0.40/M = 500 + 400
    expect(costOfCall(call({ model: 'gpt-5-nano', input_tokens: 10000, output_tokens: 1000 }))).toEqual({ costMicroUsd: 900, priced: true });
  });

  it('prices a Meta Muse Ember model including cached input', () => {
    // 6000 plain x $0.07/M + 4000 cached x $0.002/M + 1000 x $0.35/M = 420 + 8 + 350
    expect(
      costOfCall(
        call({
          model: 'muse-ember-1.1',
          input_tokens: 10000,
          cached_tokens: 4000,
          output_tokens: 1000,
        })
      )
    ).toEqual({ costMicroUsd: 778, priced: true });
  });

  it('prices a Meta Muse Spark 1.3 model including cached input', () => {
    // 6000 plain x $1.25/M + 4000 cached x $0.15/M + 1000 x $4.25/M = 7500 + 600 + 4250
    expect(
      costOfCall(
        call({
          model: 'muse-spark-1.3',
          input_tokens: 10000,
          cached_tokens: 4000,
          output_tokens: 1000,
        })
      )
    ).toEqual({ costMicroUsd: 12350, priced: true });
  });

  it('prices Meta Muse Voice Transcribe 1.0 by audio duration', () => {
    // 120 s (2 min) x $0.003/min = $0.006 = 6000 micro dollars
    expect(
      costOfCall(call({ model: 'muse-voice-transcribe-1.0', input_tokens: 0, output_tokens: 0, audio_seconds: 120 }))
    ).toEqual({ costMicroUsd: 6000, priced: true });
  });

  it('prices gpt-5.2 and gpt-4o-2024-08-06 including cached input', () => {
    // 6000 plain x $1.75/M + 4000 cached x $0.175/M + 1000 x $14/M = 10500 + 700 + 14000
    expect(
      costOfCall(call({ model: 'gpt-5.2', input_tokens: 10000, cached_tokens: 4000, output_tokens: 1000 }))
    ).toEqual({ costMicroUsd: 25200, priced: true });
    // 6000 plain x $2.50/M + 4000 cached x $1.25/M + 1000 x $10/M = 15000 + 5000 + 10000
    expect(
      costOfCall(call({ model: 'gpt-4o-2024-08-06', input_tokens: 10000, cached_tokens: 4000, output_tokens: 1000 }))
    ).toEqual({ costMicroUsd: 30000, priced: true });
  });

  it('says not priced for a model that is not in the price list', () => {
    expect(costOfCall(call({ model: 'unlisted-model' }))).toEqual({ costMicroUsd: 0, priced: false });
  });

  it('has a price entry for every active default model constant', () => {
    const activeModels = [
      PLANNER_MODEL,
      PROMPT_BOOK_MODEL,
      EDIT_DECISION_MODEL,
      EDIT_FALLBACK_MODEL,
      ...EDIT_LLM_OPTIONS.map((o) => o.model),
      AI_EDIT_V2_LLM.model,
      CLEF_MODEL,
      CLEF_MODEL_ID,
      ELEVENLABS_MODEL,
    ];
    for (const model of new Set(activeModels)) {
      expect(priceOfModel(model)).toBeDefined();
    }
  });

  it('says not priced for an audio call of a model with no audio price', () => {
    expect(costOfCall(call({ model: 'claude-haiku-5-5', input_tokens: 0, output_tokens: 0, audio_seconds: 90 }))).toEqual({
      costMicroUsd: 0,
      priced: false,
    });
  });
});

describe('ai cost ledger: AiCostService.record', () => {
  it('writes one row per call with its ids and cost', async () => {
    const createMany = jest.fn().mockResolvedValue({ count: 2 });
    const service = new AiCostService({ createMany } as any);
    await service.record('video_edit', 'broll', [call(), call({ model: 'unknown-model', ok: false, estimated: true })], {
      editId: 'e1',
      captionId: 'c1',
      organizationId: 'o1',
      userId: 'u1',
      call: 'broll',
    });
    const rows = createMany.mock.calls[0][0];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      area: 'video_edit',
      step: 'broll',
      call: 'broll',
      model: 'claude-sonnet-5-5',
      provider: 'anthropic',
      editId: 'e1',
      captionId: 'c1',
      organizationId: 'o1',
      userId: 'u1',
      costMicroUsd: 4000,
      priced: true,
      ok: true,
    });
    expect(rows[1]).toMatchObject({ model: 'unknown-model', provider: 'unknown', costMicroUsd: 0, priced: false, ok: false, estimated: true });
  });

  it('writes nothing when there was no call', async () => {
    const createMany = jest.fn();
    await new AiCostService({ createMany } as any).record('captions', 'post_text', []);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('does not throw when the insert fails', async () => {
    const createMany = jest.fn().mockRejectedValue(new Error('db down'));
    await expect(new AiCostService({ createMany } as any).record('other', 'chat', [call()])).resolves.toBeUndefined();
  });

  it('does not throw when the insert throws at once', async () => {
    const createMany = jest.fn(() => {
      throw new TypeError('bad');
    });
    await expect(new AiCostService({ createMany } as any).record('other', 'chat', [call()])).resolves.toBeUndefined();
  });
});
