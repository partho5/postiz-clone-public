// TS2-07: the transcript helpers against the sim's common.py (golden: `to-build/golden/print_plan_inputs.py helpers`): `norm`, `model_text`,
// `transcript`, `find_anchor` (with the difflib fuzzy match) and `word_time`; and `run <name>`: the transcript of each proof run's trimmed words.
import { readFileSync } from 'fs';
import { join } from 'path';
import { findAnchor, modelText, norm, spokenWords, transcript, wordTime } from './ai.edit.transcript';

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, '__fixtures__', name), 'utf8'));
const h = fixture('transcript-vectors.json');

describe('norm', () => {
  it.each(h.norm as [string, string][])('%j is %j as in the sim', (text, want) => {
    expect(norm(text)).toBe(want);
  });

  it('puts a decomposed letter and its composed form together (NFC)', () => {
    expect(norm('Café')).toBe(norm('Café'));
  });
});

describe('modelText', () => {
  it.each(h.model_text as [string | null, string][])('%j is %j as in the sim', (text, want) => {
    expect(modelText(text)).toBe(want);
  });
});

describe('transcript', () => {
  it('numbers the sentences as the sim does: sentence marks, a danda, a gap of 1.2 s, a long line at a 0.35 s gap; spoken words only', () => {
    expect(transcript(h.transcript.words)).toBe(h.transcript.text);
    expect(spokenWords(h.transcript.words).length).toBe(h.transcript.words.length - 1);
  });

  it('has no lines for no words', () => {
    expect(transcript([])).toBe('');
  });

  it.each(['reference', 'newest'])('the trimmed words of the %s proof run give the sim\'s transcript', (run) => {
    const f = fixture(`trimmed-${run}.json`);

    expect(transcript(f.expected.sub.words)).toBe(f.expected.transcript);
  });
});

describe('findAnchor', () => {
  it.each(h.find_anchor.cases.map((c: any): [string | null, number, number | null] => [c.anchor, c.near_s, c.index]))('%j near %d s is word %j as in the sim', (anchor, near, index) => {
    expect(findAnchor(anchor, near, h.find_anchor.words)).toBe(index);
  });
});

describe('wordTime', () => {
  it.each(h.word_time.cases.map((c: any): [string, any] => [c.item.id, c]))('item %s equals the sim (time, kept model time, note)', (_id, c) => {
    const notes: string[] = [];

    const result = wordTime(JSON.parse(JSON.stringify(c.item)), h.word_time.words, notes);

    expect(result).toEqual(c.result);
    expect(notes).toEqual(c.notes);
  });
});
