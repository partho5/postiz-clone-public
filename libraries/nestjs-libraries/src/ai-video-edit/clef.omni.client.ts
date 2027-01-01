// AI video editing (ai.video-editing), perception: the call to Cloudflare Workers AI Clef-omni
// (@cf/cloudflare/clef-omni). One call takes one proxy piece (an MP4 of at most 60 s and 16 MiB, embedded in the
// request) and at most 64 questions of the types noul, choice and score, and answers one value per question. Nothing
// here knows the planner: it sends questions and returns answers by id. The media embedding and the answer shape are
// the model's schema-input.json / schema-output.json; they are kept in `requestBody` and `readAnswers` alone.
import { Injectable } from '@nestjs/common';
import { ClefAnswer, ClefAnswers, ClefQuestion, MAX_QUESTIONS } from './core/edit.perception';
import { LlmUsage, jsonChars, llmUsage } from './llm.usage';

// A call that failed or answered something unusable. Perception degrades on it, so it carries no customer text.
export class ClefError extends Error {
  // `retryable` is only a hint for logs: perception never retries a call itself.
  constructor(message: string, readonly retryable = false) {
    super(message);
  }
}

// The most one piece may weigh (the model's limit; the `edit_proxy` upload is capped at the same size).
export const MAX_PIECE_BYTES = 16 * 1024 * 1024;

// How long one call may take before it is given up.
const CALL_TIMEOUT_MS = 90_000;

// The model every call names (the trace records it).
export const CLEF_MODEL = 'clef-omni';

// The model's id at the provider (Cloudflare Workers AI), as the usage ledger names it.
export const CLEF_MODEL_ID = `@cf/cloudflare/${CLEF_MODEL}`;

// Single switch for live Clef-omni video emotion/tone analysis (flip to true to re-enable).
export const is_advanced_video_emotion_analysis = false;

// The call's address (the account is the workspace of the Cloudflare AI token).
const clefUrl = () =>
  `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/run/@cf/cloudflare/${CLEF_MODEL}`;

// The body of one call: the piece embedded as a data URI, and the questions.
const requestBody = (video: Buffer, questions: ClefQuestion[]) => ({
  model: CLEF_MODEL,
  state: {},
  videos: [`data:video/mp4;base64,${video.toString('base64')}`],
  questions: questions.map((q) => ({
    id: q.id,
    type: q.type,
    instruction: q.instruction,
    ...(q.criteria ? { criteria: q.criteria } : {}),
  })),
});

// The answers by question id out of the response: `result.answers` as an object by id, or a list of
// { id, answer }. Anything else is not an answer.
const readAnswers = (json: any): ClefAnswers => {
  const raw = json?.result?.answers ?? json?.answers;
  const out: ClefAnswers = {};
  const take = (id: unknown, value: unknown) => {
    if (typeof id === 'string' && (typeof value === 'number' || typeof value === 'string')) {
      out[id] = value as ClefAnswer;
    }
  };
  if (Array.isArray(raw)) {
    for (const entry of raw) take(entry?.id, entry?.answer ?? entry?.value);
  } else if (raw && typeof raw === 'object') {
    for (const [id, value] of Object.entries(raw)) take(id, value);
  } else {
    throw new ClefError('The answer has no answers');
  }
  return out;
};

// Flow v2 (guide Step 1, V4): the sim's `clef.py:ask`. The request is the model's schema: `state` (text or an object), the
// questions as an object by id with `instructions` (and `criteria`), the clip as a data URL in `videos`. The answers are one
// object per question: `{noul}`, `{choice, probabilities}` or `{score, probabilities}`.
export interface ClefClipQuestion {
  type: 'noul' | 'choice' | 'score';
  instructions: string;
  criteria?: string[] | { [option: string]: string };
}
export type ClefClipQuestions = { [id: string]: ClefClipQuestion };
export type ClefClipAnswer = { [field: string]: unknown };
export type ClefClipAnswers = { [id: string]: ClefClipAnswer };

// How long the second try waits (sim: `clef.py:_transport`).
const RETRY_WAIT_MS = 2000;

const isNumber = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

// Whether an answer has the shape its question's type promises (sim: `clef.py:_valid`).
const validAnswer = (question: ClefClipQuestion, answer: unknown): boolean => {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) {
    return false;
  }
  const a = answer as ClefClipAnswer;
  if (question.type === 'noul') {
    return isNumber(a.noul) && a.noul >= 0 && a.noul <= 1;
  }
  if (question.type === 'choice') {
    const criteria = question.criteria;
    const p = a.probabilities;
    return (
      !!criteria &&
      typeof criteria === 'object' &&
      !Array.isArray(criteria) &&
      typeof a.choice === 'string' &&
      a.choice in criteria &&
      !!p &&
      typeof p === 'object' &&
      !Array.isArray(p) &&
      Object.entries(p).every(([k, v]) => k in criteria && isNumber(v))
    );
  }
  if (question.type === 'score') {
    return isNumber(a.score) && a.probabilities !== undefined && a.probabilities !== null;
  }
  return false;
};

@Injectable()
export class ClefOmniClient {
  // The network call: the global fetch (a test sets another).
  fetchImpl: typeof fetch = (...args) => fetch(...args);

  // The wait before the second try (a test sets a shorter one).
  sleepImpl: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Defaults to the module switch; unit tests may override this instance field to test enabled calls.
  enabled = is_advanced_video_emotion_analysis;

  // Whether the feature switch, account, and token are all enabled; without them perception is skipped.
  isConfigured() {
    return this.enabled && !!(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_AI_TOKEN);
  }

  // Asks the questions about one piece, in one call; the caller batches by MAX_QUESTIONS. Throws ClefError on a
  // refusal, a timeout or an answer that is not one. `usage`, when given, gets what the call used (the tokens the response
  // reports in `usage`, else an estimate from the text of the questions and the answers, which leaves the video out), also
  // when the call fails after it was made; the answers are the same with or without it.
  async ask(video: Buffer, questions: ClefQuestion[], usage?: LlmUsage[]): Promise<ClefAnswers> {
    if (!this.isConfigured()) {
      throw new ClefError('Clef-omni is not configured');
    }
    if (questions.length > MAX_QUESTIONS) {
      throw new ClefError('Too many questions for one call');
    }
    if (video.length > MAX_PIECE_BYTES) {
      throw new ClefError('The piece is larger than a call takes');
    }
    const startedAt = Date.now();
    const inputChars = jsonChars(questions);
    const note = (reported: unknown, ok: boolean, answers?: ClefAnswers) =>
      usage?.push(
        llmUsage({ model: CLEF_MODEL_ID, reported, inputChars, outputChars: answers ? jsonChars(answers) : 0, startedAt, ok })
      );
    let response: Response;
    try {
      response = await this.fetchImpl(clefUrl(), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.CLOUDFLARE_AI_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody(video, questions)),
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
    } catch (err) {
      // the message names no body: only that the call did not complete
      note(undefined, false);
      throw new ClefError(`The call did not complete (${(err as Error).name})`, true);
    }
    if (!response.ok) {
      note(undefined, false);
      throw new ClefError(`Clef-omni answered ${response.status}`, response.status >= 500 || response.status === 429);
    }
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      note(undefined, false);
      throw new ClefError('The answer is not JSON');
    }
    const reported = (json as any)?.result?.usage ?? (json as any)?.usage;
    let answers: ClefAnswers;
    try {
      answers = readAnswers(json);
    } catch (err) {
      note(reported, false);
      throw err;
    }
    note(reported, true, answers);
    return answers;
  }

  // Asks the questions about one clip of flow v2 (sim: `clef.py:ask` without its cache and failure count, which the caller keeps):
  // the timeout is 90 s; one more try after 2 s on 429, 5xx, a network error or a timeout; an answer that is not valid for its
  // question is dropped. Answers `null` when Clef is not set up, the call failed or no answer was valid (the caller counts that
  // as one failure). Never throws and never logs the address, the token or the clip.
  // `usage`, when given, gets one entry per call made (a try again too): the input tokens the answer reports, else an
  // estimate from the state and the questions (the video is left out), as `ask` does.
  async askClip(
    video: Buffer,
    state: string | object,
    questions: ClefClipQuestions,
    usage?: LlmUsage[]
  ): Promise<{ answers: ClefClipAnswers; inputTokens: number } | null> {
    if (!this.isConfigured()) {
      return null;
    }
    const body = JSON.stringify({ model: CLEF_MODEL, state, questions, videos: [`data:video/mp4;base64,${video.toString('base64')}`] });
    const inputChars = jsonChars({ state, questions });
    for (const attempt of [0, 1]) {
      let retry = false;
      const startedAt = Date.now();
      try {
        const response = await this.fetchImpl(clefUrl(), {
          method: 'POST',
          headers: { Authorization: `Bearer ${process.env.CLOUDFLARE_AI_TOKEN}`, 'Content-Type': 'application/json' },
          body,
          signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
        });
        if (!response.ok) {
          retry = response.status === 429 || response.status >= 500;
          usage?.push(llmUsage({ model: CLEF_MODEL, inputChars, startedAt, ok: false }));
        } else {
          const result = (await response.json())?.result;
          const read = this.readClip(result, questions);
          usage?.push(
            llmUsage({
              model: CLEF_MODEL,
              reported: result?.usage,
              inputChars,
              outputChars: read ? jsonChars(read.answers) : 0,
              startedAt,
              ok: read !== null,
            })
          );
          return read;
        }
      } catch (err) {
        // a body that is not JSON is not tried again; the call that did not complete is
        retry = (err as Error).name !== 'SyntaxError';
        usage?.push(llmUsage({ model: CLEF_MODEL, inputChars, startedAt, ok: false }));
      }
      if (!retry || attempt === 1) {
        return null;
      }
      await this.sleepImpl(RETRY_WAIT_MS);
    }
    return null;
  }

  // The valid answers of one `result`, and what the call read in tokens; null when there is none.
  private readClip(result: any, questions: ClefClipQuestions) {
    if (!result || typeof result !== 'object' || !result.answers || typeof result.answers !== 'object') {
      return null;
    }
    const answers: ClefClipAnswers = {};
    for (const [id, question] of Object.entries(questions)) {
      if (id in result.answers && validAnswer(question, result.answers[id])) {
        answers[id] = result.answers[id];
      }
    }
    if (!Object.keys(answers).length) {
      return null;
    }
    const tokens = result.usage?.input_tokens;
    return { answers, inputTokens: isNumber(tokens) ? Math.trunc(tokens) : 0 };
  }
}
