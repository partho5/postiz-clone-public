// AI cost ledger (TCL-01): what each AI model the server calls costs, in dollars. The one place a model price is edited.
// A row of the ledger is priced when the call is made, so changing a price here changes only the calls made after it.
// A model that is not listed (or a price that could not be confirmed on the provider's own page) is left out: its rows
// say `priced: false` and cost 0, never a guessed number.

// Dollars per million tokens; `cachedInputPerM` is the price of an input token read from the provider's cache (when it is
// unset, cached tokens are priced as plain input tokens, which can only overstate the cost). `audioPerMinute` is the price of
// a speech-to-text call by the length of the audio.
export interface AiModelPrice {
  provider: string;
  inputPerM?: number;
  outputPerM?: number;
  cachedInputPerM?: number;
  audioPerMinute?: number;
}

// The day the prices below were checked on the providers' own pages.
export const AI_MODEL_PRICES_CHECKED = '2026-12-22';

// Checked: Anthropic (the claude-api price table), OpenAI (developers.openai.com model pages), and Meta (dev.meta.ai,
// muse-ember-1.1 checked 2026-12-22). Cloudflare Workers AI (Clef) and ElevenLabs (Scribe v2): the prices the owner
// gave on 2026-12-13. Clef is billed on input tokens only.
// Not listed (no confirmed price): muse-voice-transcribe-1.0 (Meta), clef-windows
// (Cloudflare), chatgpt-image-latest, gpt-5.2 and gpt-4o-2024-08-06 (OpenAI tools).
export const AI_MODEL_PRICES: Record<string, AiModelPrice> = {
  'muse-ember-1.1': { provider: 'meta', inputPerM: 0.07, outputPerM: 0.35, cachedInputPerM: 0.002 },
  // Claude Haiku 5.5: prompts up to 100K tokens (the edit's prompts are far below it). No cache-read price was listed.
  'claude-haiku-5-5': { provider: 'anthropic', inputPerM: 0.1, outputPerM: 0.5 },
  'claude-sonnet-5-5': { provider: 'anthropic', inputPerM: 2, outputPerM: 10, cachedInputPerM: 0.1 },
  'gpt-4.1': { provider: 'openai', inputPerM: 2, outputPerM: 8, cachedInputPerM: 0.5 },
  'gpt-5-nano': { provider: 'openai', inputPerM: 0.05, outputPerM: 0.4, cachedInputPerM: 0.005 },
  // Cloudflare Workers AI: input tokens only, no charge for output tokens. The ledger writes `clef-omni` (CLEF_MODEL).
  'clef-omni': { provider: 'cloudflare', inputPerM: 0.15, outputPerM: 0 },
  '@cf/cloudflare/clef-omni': { provider: 'cloudflare', inputPerM: 0.15, outputPerM: 0 },
  'clef': { provider: 'cloudflare', inputPerM: 0.24, outputPerM: 0 },
  '@cf/cloudflare/clef': { provider: 'cloudflare', inputPerM: 0.24, outputPerM: 0 },
  'clef-2': { provider: 'cloudflare', inputPerM: 0.24, outputPerM: 0 },
  '@cf/cloudflare/clef-2': { provider: 'cloudflare', inputPerM: 0.24, outputPerM: 0 },
  'clef-flash': { provider: 'cloudflare', inputPerM: 0.038, outputPerM: 0 },
  '@cf/cloudflare/clef-flash': { provider: 'cloudflare', inputPerM: 0.038, outputPerM: 0 },
  // ElevenLabs Scribe v2: $0.20 per hour of audio (ELEVENLABS_MODEL).
  scribe_v2: { provider: 'elevenlabs', audioPerMinute: 0.2 / 60 },
};

// The price of a model id; OpenAI answers with a dated snapshot id (gpt-4.1-2025-04-14), which takes its base model's price.
export const priceOfModel = (model: string): AiModelPrice | undefined =>
  AI_MODEL_PRICES[model] ?? AI_MODEL_PRICES[model.replace(/-\d{4}-\d{2}-\d{2}$/, '')];

// The provider of a model id the price list does not name, from the id alone (only to fill the ledger's provider column).
export const providerOfModel = (model: string) => {
  const listed = priceOfModel(model)?.provider;
  if (listed) {
    return listed;
  }
  if (model.startsWith('claude-')) {
    return 'anthropic';
  }
  if (model.startsWith('gpt-') || model.startsWith('chatgpt-')) {
    return 'openai';
  }
  if (model.startsWith('muse-')) {
    return 'meta';
  }
  if (model.startsWith('clef-') || model.startsWith('@cf/')) {
    return 'cloudflare';
  }
  return 'unknown';
};
