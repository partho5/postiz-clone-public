// AI edit flow v2 (TS2-15, guide Step 25): the word-sync and overlap gate on the plan, ported from the sim (`check-word-sync.py:main`) with its thresholds.
// 1. Every word-timed item of the decisions starts within WINDOW_S before its anchor word, and so does its final time (the placement), except a text moved by rule
//    A (right after a picture on the same word) and a picture on the top band (counted when it is fully in place within WINDOW_S before the word). One moved
//    off a silence cut, or by repair, to another word of its sentence is checked on that word.
// 2. In the plan no text and no picture are on screen together, and no two texts are.
// Pure code over what the build kept (`plan_variation` items, `plan_build` placement and plan). The lines are the sim's, for the trace.
import { Decision, Placement, PlanItem } from '../plan/build/ai.edit.build.types';
import { formatG, reprStr } from '../py/format';
import { GateReport, cut, padLeft, padRight, str } from './ai.edit.gates.format';

// sim: check-word-sync.py constants.
export const WINDOW_S = 0.3;
export const GAP_AFTER_TEXT = 0.2;
const WORD_TIMED = new Set(['text', 'icon', 'animated_clip', 'f_hero', 'v_punch_in', 'v_push_in']);

type Entry = { [name: string]: any };

// sim: check-word-sync.py:main. `decisions`: the variation's items (decisions.json); `placed`: each decision's final time (placement.json); `plan`: plan.json's items.
export const checkWordSync = (decisions: Decision[], placed: Placement, plan: PlanItem[]): GateReport => {
  const byId = new Map(decisions.map((d) => [d.id, d]));
  const fails: string[] = [];
  let [onWord, moved, dropped, total, keptFar] = [0, 0, 0, 0, 0];
  const lines: string[] = [
    `${padRight('id', 4)} ${padRight('kind', 13)} ${padRight('what', 28)} ${padRight('anchor', 22)} ${padLeft('word s', 7)} ${padLeft('start', 7)} ${padLeft('final', 7)}  status`,
  ];
  const row = (i: Decision, what: string, word: string, start: string, final: string, status: string) =>
    `${padRight(i.id, 4)} ${padRight(i.kind, 13)} ${padRight(cut(what, 28), 28)} ${padRight(cut(str(i.anchor), 22), 22)} ${padLeft(word, 7)} ${padLeft(start, 7)} ${padLeft(final, 7)}  ${status}`;

  for (const i of decisions) {
    if (!WORD_TIMED.has(i.kind) && !WORD_TIMED.has(i.effect_id)) {
      continue;
    }
    total += 1;
    const what = (i.text as string) || (i.visual as string) || i.effect_id;
    let word: number | null = typeof i.anchor_ms === 'number' ? i.anchor_ms / 1000 : null;
    const p = placed[i.id] as Entry | undefined;
    if (i.model_time_kept !== undefined) {
      // EC1b: a motion effect whose anchor word is far keeps the model's time
      const kept = i.model_time_kept as unknown as { anchor_ms: number; away_s: number };
      lines.push(
        row(i, what, str(kept.anchor_ms / 1000), str(i.start), p ? str(p.start) : '-', `ok model time kept (anchor far: ${formatG(Math.abs(kept.away_s))} s)${p === undefined ? '; dropped (see build-log.txt)' : ''}`)
      );
      keptFar += 1;
      dropped += p === undefined ? 1 : 0;
      continue;
    }
    if (p && 'model_time_cut' in p) {
      // EC2: word timing put a face move at a cut; build-plan kept the model's time
      lines.push(row(i, what, str(p.anchor_ms / 1000), str(i.start), str(p.start), 'ok model time kept (the word\'s time is within the cut guard)'));
      keptFar += 1;
      continue;
    }
    if (p && ('moved_off_cut' in p || 'repaired_from' in p)) {
      word = p.anchor_ms / 1000;
    }
    const status: string[] = [];
    if (word === null) {
      status.push('FAIL anchor not resolved');
    } else if (p && 'moved_off_cut' in p) {
      status.push(`moved off a cut from ${reprText(p.moved_off_cut.from_word)}`);
    } else if (p && 'repaired_from' in p) {
      status.push(`moved within its sentence from ${reprText(p.repaired_from.from_word)} (repair by moment)`);
    } else if (!(word - WINDOW_S - 0.001 <= i.start && i.start <= word + 0.001)) {
      status.push(`FAIL decision starts ${str(i.start)} not on its word`);
    }
    if (p === undefined) {
      dropped += 1;
      status.push('dropped (see build-log.txt)');
    } else if (word !== null) {
      if ('rule_a_after' in p) {
        const pic = byId.get(p.rule_a_after as string) as Decision;
        const pp = placed[pic.id] as Entry | undefined;
        const span = pp ? [pp.start, pp.end] : [pic.start, pic.end]; // as it shows (a band: longer)
        const same = span[0] < i.end && i.start < span[1];
        if (pp && Math.abs(p.start - (pp.end + GAP_AFTER_TEXT)) <= 0.02 && same) {
          moved += 1;
          status.push(`rule A: after ${pic.id} (${str(pic.visual)})`);
        } else {
          status.push('FAIL rule-A move does not follow a picture on the same word');
        }
      } else if (p.home === 'band') {
        if (word - WINDOW_S - 0.001 <= p.hold_start && p.hold_start <= word + 0.001) {
          onWord += 1;
          status.push(`on its word (top band: in from ${str(p.enter_start)}, in place at ${str(p.hold_start)})`);
        } else {
          status.push(`FAIL top band in place at ${str(p.hold_start)}, not on its word`);
        }
      } else if (word - WINDOW_S - 0.001 <= p.start && p.start <= word + 0.001) {
        onWord += 1;
        status.push('on its word');
      } else {
        status.push(`FAIL final start ${str(p.start)} not on its word`);
      }
    }
    if (status.some((s) => s.startsWith('FAIL'))) {
      fails.push(i.id);
    }
    lines.push(row(i, what, word !== null ? str(word) : '-', str(i.start), p ? str(p.start) : '-', status.join('; ')));
  }

  const texts = plan.filter((x) => x.effect === 'x_pop');
  const pics = plan.filter((x) => x.effect === 'i_scale_pop');
  const overlaps: string[] = [];
  texts.forEach((a, k) => {
    for (const b of [...pics, ...texts.slice(k + 1)]) {
      if (a.start_ms < b.end_ms && b.start_ms < a.end_ms) {
        overlaps.push(`${a.id} ${a.start_ms}-${a.end_ms} with ${b.id} ${b.start_ms}-${b.end_ms}`);
      }
    }
  });
  for (const o of overlaps) {
    lines.push(`OVERLAP ${o}`);
  }
  lines.push(
    `--- word sync: ${onWord + moved + keptFar}/${total - dropped} placed word-timed items on their word, ${moved} text${moved === 1 ? '' : 's'} moved after a picture, ` +
      `${dropped} dropped by the rules` +
      (keptFar ? `, ${keptFar} motion effects kept their model time (anchor far)` : '') +
      `; overlap check: ${!overlaps.length ? 'OK' : `${overlaps.length} overlaps`}` +
      (fails.length ? `; FAILED: ${fails.join(', ')}` : '')
  );
  return { lines, fails: [...fails, ...overlaps], ok: !fails.length && !overlaps.length };
};

// Python's `{x!r}` of a word of the transcript.
const reprText = (word: unknown): string => (typeof word === 'string' ? reprStr(word) : str(word));
