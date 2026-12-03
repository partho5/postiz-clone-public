// TS2-08: the JSON of a model answer against the sim (common.py:answer_json). Vectors from `to-build/golden/print_text_prompt.py parse`.
import { readFileSync } from 'fs';
import { join } from 'path';
import { AnswerError, answerJson } from './answer';

const vectors: { name: string; answer: string; ok: boolean; overlays?: unknown; error?: string }[] = JSON.parse(
  readFileSync(join(__dirname, '__fixtures__', 'answer-vectors.json'), 'utf8')
);

describe('answerJson: the sim\'s answer_json (golden)', () => {
  it.each(vectors)('$name', (v) => {
    if (v.ok) {
      expect(answerJson(v.answer, 'overlays')).toEqual(v.overlays);
    } else {
      expect(() => answerJson(v.answer, 'overlays')).toThrow(AnswerError);
      try {
        answerJson(v.answer, 'overlays');
      } catch (err) {
        // the sim raises ValueError (no object, bad JSON, JSONDecodeError is one), KeyError, or TypeError for a non-dict
        expect((err as AnswerError).pyClass).toBe(v.error === 'JSONDecodeError' ? 'ValueError' : v.error);
      }
    }
  });

  it('never carries the answer in its error', () => {
    try {
      answerJson('secret words {"a": }', 'a');
    } catch (err) {
      expect(JSON.stringify(err)).not.toContain('secret');
      expect((err as Error).message).not.toContain('secret');
    }
  });
});
