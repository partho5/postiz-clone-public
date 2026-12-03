// AI edit flow v2 (TS2-08, guide Step 11, D6.2): the JSON a model answer holds, as the sim reads it (sim: common.py:answer_json). Every
// call that answers JSON (text, effects, B-roll, variation, sound) reads its answer through this one function.

// A model answer that is no usable JSON: what Python would have raised (`ValueError`: no object or invalid JSON, `KeyError`: no such key,
// `TypeError`: the JSON is not an object).
export class AnswerError extends Error {
  constructor(readonly pyClass: 'ValueError' | 'KeyError' | 'TypeError') {
    super(pyClass);
  }
}

// sim: common.py:answer_json. The JSON object in a model answer (a ```json fence is fine: the text from the first `{` to the last `}`),
// its `key` value. Throws `AnswerError`; the text itself is never put in the error (it is the customer's words).
export const answerJson = (text: string, key: string): unknown => {
  const found = /\{[\s\S]*\}/.exec(text);
  if (!found) {
    throw new AnswerError('ValueError');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(found[0]);
  } catch {
    throw new AnswerError('ValueError');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AnswerError('TypeError');
  }
  if (!Object.prototype.hasOwnProperty.call(parsed, key)) {
    throw new AnswerError('KeyError');
  }
  return (parsed as Record<string, unknown>)[key];
};
