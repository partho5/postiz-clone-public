// TS2-06: the pause labels and the warm-up against the sim. Vectors from `to-build/golden/print_pause_labels.py` (cuts.py: word_ends,
// context, labels_prompt, warmup_prompt, parse_labels and the warm-up rule); the two proof runs' own prompts and saved answers through the
// replay harness (TS2-03). No network: the model is the `ask` the spec passes.
import { readFileSync } from 'fs';
import { join } from 'path';
import { loadReplayRun, promptHash } from '../replay/ai.edit.replay';
import { labelsPrompt, pauseContext, warmupPrompt } from './ai.edit.cuts.prompts';
import {
  DEFAULT_LABEL,
  LABELS,
  PauseAsk,
  PauseLabelsInputError,
  WARMUP_MAX_WORDS,
  WARMUP_PAUSE_S,
  makePauseLabels,
  parseLabels,
  slideTimes,
  warmupCount,
  wordEnds,
} from './ai.edit.pause.labels';
import { reprStr } from '../py/format';

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, '__fixtures__', name), 'utf8'));
const vectors = fixture('pause-labels-vectors.json');

// An `ask` that records each prompt and answers with `answers[step]`.
const asker = (answers: { 'pause-labels'?: string | null; 'warm-up'?: string | null }) => {
  const prompts: { step: string; prompt: string }[] = [];
  const ask: PauseAsk = async (step, prompt) => {
    prompts.push({ step, prompt });
    const answer = answers[step] ?? null;
    return answer === null ? { answer: null, why: 'no model answer (Test)' } : { answer, why: null };
  };
  return { ask, prompts };
};

describe('pause labels: the proof runs (replay)', () => {
  it.each(['reference', 'newest'] as const)('the %s run: same prompt, same labels, no warm-up call', async (name) => {
    const f = fixture(`pause-labels-${name}.json`);
    const run = loadReplayRun(name);
    expect(slideTimes(f.request.activity_map, f.request.chapters)).toEqual(f.slides);
    const prompts: string[] = [];
    const ask: PauseAsk = async (step, prompt) => {
      prompts.push(prompt);
      expect(step).toBe('pause-labels');
      // throws when the prompt hash is not the sim's saved one
      return { answer: run.replayAnswer('pause-labels', promptHash(prompt)), why: null };
    };
    const made = await makePauseLabels(
      { words: f.words, phantomIdx: f.phantom_word_idx, pauses: f.pauses, slides: slideTimes(f.request.activity_map, f.request.chapters) },
      ask
    );
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toBe(run.savedPrompt('pause-labels'));
    expect(prompts[0]).toBe(f.prompt);
    expect(promptHash(prompts[0])).toBe(f.prompt_sha);
    expect(made).toEqual({ labels: f.labels, label_notes: f.label_notes, warmup_words: 0, warmup_note: f.warmup_note });
  });
});

describe('pause labels: the synthetic talk (phantom word, punctuation, a warm-up, a slide change)', () => {
  const c = vectors.cases.synthetic;
  const request = { words: c.words, phantomIdx: c.phantom_word_idx, pauses: c.pauses, slides: c.slides };

  it('builds the sim prompts byte for byte', async () => {
    const { ask, prompts } = asker({ 'pause-labels': '{"pauses": []}', 'warm-up': '{"warmup": "no"}' });
    await makePauseLabels(request, ask);
    expect(prompts.map((p) => p.step).sort()).toEqual(['pause-labels', 'warm-up']);
    expect(prompts.find((p) => p.step === 'pause-labels')!.prompt).toBe(c.prompt);
    expect(prompts.find((p) => p.step === 'warm-up')!.prompt).toBe(c.warmup_prompt);
  });

  it('a yes answer gives the warm-up words, the labels come as the model said, a bad label is the default', async () => {
    const { ask } = asker({
      'pause-labels': '{"pauses": [{"n": 2, "label": "emphasis"}, {"n": 3, "label": "drama"}, {"n": 4, "label": "question"}]}',
      'warm-up': '{"warmup": "yes"}',
    });
    const made = await makePauseLabels(request, ask);
    expect(made.labels).toEqual({ '2': 'emphasis', '3': DEFAULT_LABEL, '4': 'question', '5': DEFAULT_LABEL, '6': DEFAULT_LABEL });
    expect(made.label_notes).toEqual([
      "pause 3: label 'drama' is not in the list, sentence_end used",
      'pause 5: label None is not in the list, sentence_end used',
      'pause 6: label None is not in the list, sentence_end used',
    ]);
    expect(made.warmup_words).toBe(c.warmup_k);
    expect(made.warmup_note).toBe(`opening "${c.warmup_first}": a warm-up, cut with its pause`);
  });

  it('no answer from the model: no labels (the phone uses punctuation), no warm-up, words kept', async () => {
    const { ask } = asker({});
    const made = await makePauseLabels(request, ask);
    expect(made.labels).toBeNull();
    expect(made.label_notes).toEqual(['pause labels: no model answer (Test); the punctuation rules are used']);
    expect(made.warmup_words).toBe(0);
    expect(made.warmup_note).toBe(`opening "${c.warmup_first}": no valid answer (no model answer (Test)), kept`);
  });

  it('an answer that is no JSON: the punctuation rules, and a warm-up answer in the wrong format keeps the words', async () => {
    const { ask } = asker({ 'pause-labels': 'I think they are all emphasis', 'warm-up': 'maybe' });
    const made = await makePauseLabels(request, ask);
    expect(made.labels).toBeNull();
    expect(made.label_notes).toEqual(['pause labels: invalid answer (AttributeError); the punctuation rules are used']);
    expect(made.warmup_words).toBe(0);
    expect(made.warmup_note).toBe(`opening "${c.warmup_first}": no valid answer (format), kept`);
  });

  it('a "no" warm-up answer is not a warm-up', async () => {
    const { ask } = asker({ 'pause-labels': '{"pauses": []}', 'warm-up': 'He said {"warmup":  "no"}' });
    const made = await makePauseLabels(request, ask);
    expect(made.warmup_words).toBe(0);
    expect(made.warmup_note).toBe(`opening "${c.warmup_first}": not a warm-up`);
  });

  it('asks no label call without an inner pause, and no warm-up call without a pause after the first words', async () => {
    const { ask, prompts } = asker({});
    const made = await makePauseLabels(
      { words: [{ text: 'hello', startMs: 0, endMs: 300 }], phantomIdx: [], pauses: [c.pauses[0]], slides: [] },
      ask
    );
    expect(prompts).toEqual([]);
    expect(made).toEqual({
      labels: null,
      label_notes: [],
      warmup_words: 0,
      warmup_note: 'opening: no pause of 0.4 s after the first 3 words, no warm-up check',
    });
  });

  it('refuses a phantom index or a pause that is outside the words', async () => {
    const { ask } = asker({});
    await expect(makePauseLabels({ ...request, phantomIdx: [99] }, ask)).rejects.toBeInstanceOf(PauseLabelsInputError);
    await expect(makePauseLabels({ ...request, pauses: [{ ...c.pauses[1], before: 99 }] }, ask)).rejects.toBeInstanceOf(PauseLabelsInputError);
    await expect(makePauseLabels({ ...request, pauses: [{ ...c.pauses[1], before: null }] }, ask)).rejects.toBeInstanceOf(PauseLabelsInputError);
  });
});

describe('pause labels: the pure rules equal the sim (golden vectors)', () => {
  it.each(Object.keys(vectors.ends))('word_ends: %s', (name) => {
    const v = vectors.ends[name];
    expect(wordEnds(v.words ?? [], v.segments)).toEqual({ ends: v.ends, note: v.note });
  });

  it.each(vectors.contexts.map((v: any, k: number) => [k, v]))('context: case %i', (_k, v: any) => {
    expect(pauseContext(v.words, v.e0, v.e1)).toEqual(v.out);
  });

  it.each(vectors.parse.map((v: any, k: number) => [k, v]))('parse_labels: case %i', (_k, v: any) => {
    const parsed = parseLabels(v.answer, v.ns);
    expect({ labels: parsed.labels && Object.fromEntries([...parsed.labels].map(([n, l]) => [String(n), l])), notes: parsed.notes }).toEqual({
      labels: v.labels,
      notes: v.notes,
    });
  });

  it.each(vectors.warmup.map((v: any, k: number) => [k, v]))('warm-up rule: case %i', (_k, v: any) => {
    expect(warmupCount(v.words)).toBe(v.k);
  });

  it('the warm-up prompt equals the sim, with and without non-ASCII text', () => {
    expect(warmupPrompt('okay so')).toBe(vectors.prompts.warmup_okay_so);
    expect(warmupPrompt('আচ্ছা তো')).toBe(vectors.prompts.warmup_unicode);
  });

  it.each(vectors.reprs.map((v: any) => [v.text, v]))('repr(str) of %j', (_text, v: any) => {
    expect(reprStr(v.text)).toBe(v.repr);
  });

  it('the constants are the sim\'s', () => {
    expect(LABELS).toEqual(vectors.constants.labels);
    expect(DEFAULT_LABEL).toBe(vectors.constants.default);
    expect(WARMUP_MAX_WORDS).toBe(vectors.constants.warmup_max_words);
    expect(WARMUP_PAUSE_S).toBe(vectors.constants.warmup_pause_s);
  });

  it('slide times: slide changes and chapters after 0, sorted, each once', () => {
    expect(
      slideTimes(
        [
          { type: 'brush', start_ms: 100 },
          { type: 'slide_change', start_ms: 5000 },
          { type: 'slide_change', start_ms: 1000 },
        ],
        [{ start_ms: 0 }, { start_ms: 5000 }, { start_ms: 3000 }]
      )
    ).toEqual([1000, 3000, 5000]);
    expect(slideTimes(undefined, undefined)).toEqual([]);
  });

  it('a length that sits on a rounding edge prints as Python does (0.05 s -> 0.1, 0.25 s -> 0.2)', () => {
    const prompt = labelsPrompt(
      [
        { n: 1, before: 0, edge0: 100, edge1: 200, lengthMs: 50 },
        { n: 2, before: 0, edge0: 100, edge1: 200, lengthMs: 250 },
      ],
      [{ text: 'a', startMs: 0, endMs: 100 }],
      [''],
      []
    );
    expect(prompt).toContain('1 (0.1 s)');
    expect(prompt).toContain('2 (0.2 s)');
  });
});
