// TS2-08: the text call against the sim. Golden: the two proof runs' trimmed inputs and Clef profile give the prompt the sim's
// `run-textovertlay-suggets.py` sends (byte for byte), and the run's saved answer gives the overlays the sim reads from it
// (`scripts/golden/print_text_prompt.py run <name>`). No network: the model is never called here.
import { readFileSync } from 'fs';
import { join } from 'path';
import { AnswerError } from '../py/answer';
import { mapToOutput } from '../clef/ai.edit.clef.profile';
import { activityRows } from '../plan/ai.edit.abridge';
import { parseCuts, trimmedInputs } from '../plan/ai.edit.plan.inputs';
import { loadReplayRun } from '../replay/ai.edit.replay';
import { TEXT_EFFECT_ID, TextInput, buildTextPrompt, busyText, parseOverlays, textSeconds } from './ai.edit.text';

const read = (path: string) => JSON.parse(readFileSync(join(__dirname, path), 'utf8'));

describe.each(['reference', 'newest'] as const)('text call: the %s proof run equals the sim (golden)', (run) => {
  const f = read(`__fixtures__/text-${run}.json`);
  const trimmed = read(`../plan/__fixtures__/trimmed-${run}.json`);
  const cuts = parseCuts(trimmed.cuts);
  const made = trimmedInputs(cuts, trimmed.source);
  const clef = mapToOutput(read(`../clef/__fixtures__/profile-${run}.json`).source_profile, made.tm);
  const input = { words: made.sub.words, activity: activityRows(made.eventlog), clef, moodToText: true };

  it('builds the prompt the sim sends, byte for byte', () => {
    expect(buildTextPrompt(input)).toBe(f.prompt);
  });

  it('writes the same text length and BUSY part', () => {
    expect(textSeconds()).toBe(f.text_seconds);
    expect(busyText(input.activity)).toBe(f.busy);
  });

  it('has the KNOWN MOOD section exactly when the sim had one', () => {
    expect(buildTextPrompt(input).includes('KNOWN MOOD')).toBe(f.mood_block !== '');
  });

  it('reads the overlays of the run\'s saved answer as the sim does', () => {
    expect(parseOverlays(loadReplayRun(run).replayAnswer('text'))).toEqual(f.overlays);
  });

  it('leaves the mood section out without Clef or with the switch off, and changes nothing else', () => {
    const plain = f.prompt.replace(f.mood_block, '');
    expect(buildTextPrompt({ ...input, clef: null })).toBe(plain);
    expect(buildTextPrompt({ ...input, moodToText: false })).toBe(plain);
  });
});

describe('text call: the cases of the input and the answer', () => {
  it('uses the text effect of the registry for its length', () => {
    expect(TEXT_EFFECT_ID).toBe('x_pop');
    expect(textSeconds()).toBe('1.5 to 2.5');
  });

  it('prints BUSY as the sim does: ranges where start differs from end, moments where they are equal, `:g` numbers', () => {
    expect(busyText([[1, 1, 'slide change'], [2.5, 9.25, 'drawing'], [100000, 100000, 'x'], [0.05, 123.456, 'board shown']])).toBe(
      'ranges: 2.5-9.25, 0.05-123.456\nmoments: 1, 100000'
    );
    expect(busyText([])).toBe('ranges: \nmoments: ');
  });

  it('merges htmlAnimationWindows into BUSY ranges sorted by start time and ignores invalid windows', () => {
    const base: TextInput = {
      words: [{ text: 'Hello', startMs: 500, endMs: 900, type: 'word' }],
      activity: [
        [1, 1, 'slide change'],
        [8, 10, 'drawing'],
      ],
      clef: null,
      moodToText: false,
    };
    const basePrompt = buildTextPrompt(base);
    expect(buildTextPrompt({ ...base, htmlAnimationWindows: [] })).toBe(basePrompt);
    expect(buildTextPrompt({ ...base, htmlAnimationWindows: [[5, 5], [7, 6]] })).toBe(basePrompt);

    const withWindows = buildTextPrompt({
      ...base,
      htmlAnimationWindows: [
        [12, 15.5],
        [3.5, 6],
        [4, 4],
      ],
    });
    expect(withWindows).toContain('ranges: 3.5-6, 8-10, 12-15.5\nmoments: 1');
  });

  const one = (extra: object = {}) => JSON.stringify({ overlays: [{ start: 1, end: 2.5, overlay_text: 'Wait', ...extra }] });

  it('gives the optional fields the sim\'s defaults (anchor None, why and script_reference "")', () => {
    expect(parseOverlays(one())).toEqual([{ start: 1, end: 2.5, overlay_text: 'Wait', anchor: null, why: '', script_reference: '' }]);
    expect(parseOverlays(one({ anchor: 'so', why: 'hook', script_reference: 's1 [0-2]: a' }))[0]).toMatchObject({ anchor: 'so', why: 'hook' });
  });

  it('reads an answer inside a fence and an empty list', () => {
    expect(parseOverlays('```json\n' + one() + '\n```')).toHaveLength(1);
    expect(parseOverlays('{"overlays": []}')).toEqual([]);
  });

  it.each([
    ['no JSON', 'Sorry, I cannot.'],
    ['no overlays key', '{"effects": []}'],
    ['overlays is not a list', '{"overlays": {"a": 1}}'],
    ['an overlay without start', '{"overlays": [{"end": 2, "overlay_text": "x"}]}'],
    ['an overlay without overlay_text', '{"overlays": [{"start": 1, "end": 2}]}'],
    ['a start that is no number', '{"overlays": [{"start": "1", "end": 2, "overlay_text": "x"}]}'],
    ['an overlay that is no object', '{"overlays": ["x"]}'],
  ])('refuses %s (the call is made again)', (_name, answer) => {
    expect(() => parseOverlays(answer)).toThrow(AnswerError);
  });
});
