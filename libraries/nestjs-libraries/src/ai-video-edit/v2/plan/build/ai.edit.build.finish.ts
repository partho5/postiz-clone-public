// AI edit flow v2 (TS2-14, guide Step 24, S11): the end of `build-plan.py:main` that is not a step of its own: `plan.structure` from the cuts, and the plan's shape.
import { FACE_MOVES } from '../../layout/ai.edit.layout.constants';
import { formatFixed } from '../../py/format';
import { TimeMap, TimeMapCut } from '../ai.edit.timemap';
import { CUT_PUNCH_SCALE } from './ai.edit.build.constants';
import { PlanItem } from './ai.edit.build.types';

// The cuts of the edit as the plan reads them (the plan inputs): the cuts.json lengths and cuts and the time map made from them.
export interface BuildCuts {
  source_ms: number;
  output_ms: number;
  cuts: TimeMapCut[];
  tm: TimeMap;
}

// What the plan carries besides what the build made (sim: `main`, the plan dict): the edit's own values.
export interface PlanMeta {
  sessionId: string;
  level: string;
  contractVersion: number;
}

export interface PlanCut {
  src_start_ms: number;
  src_end_ms: number;
  reason: string;
  xfade_ms: number;
  punch?: number;
}
export interface PunchKey {
  t_ms: number;
  scale: number;
  why?: string;
}

// sim: build-plan.py:cut_structure. plan.structure for the phone: the cuts (source ms) with their reason, crossfade and, for every jump cut, the facecam punch
// after it (T10); cut_punch is the punch's step function on the output timeline. The punch alternates 1.00 <-> CUT_PUNCH_SCALE at every jump cut; a face move
// resets it to 1.00 and the alternation restarts there.
export const cutStructure = (cuts: BuildCuts, items: readonly PlanItem[], log: string[]): { cuts: PlanCut[]; cut_punch: PunchKey[] } => {
  const { tm } = cuts;
  // [output ms, 1 = a jump cut / 0 = a face move, the cut]
  const events: Array<[number, number, TimeMapCut | null]> = [
    ...cuts.cuts.filter((c) => c.jump_cut).map((c): [number, number, TimeMapCut | null] => [tm.s2o(c.src_start_ms), 1, c]),
    ...items.filter((i) => FACE_MOVES.includes(i.effect)).map((i): [number, number, TimeMapCut | null] => [i.start_ms, 0, null]),
  ].sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let state = 1.0;
  const keys: PunchKey[] = [];
  const punch = new Map<number, number>();
  for (const [t, kind, c] of events) {
    if (kind === 0) {
      if (state !== 1.0) {
        state = 1.0;
        keys.push({ t_ms: t, scale: 1.0, why: 'a face move resets the punch' });
      }
      continue;
    }
    state = state === 1.0 ? CUT_PUNCH_SCALE : 1.0;
    keys.push({ t_ms: t, scale: state });
    punch.set((c as TimeMapCut).src_start_ms, state);
  }
  const out: PlanCut[] = [...cuts.cuts]
    .sort((x, y) => x.src_start_ms - y.src_start_ms)
    .map((c) => {
      const row: PlanCut = { src_start_ms: c.src_start_ms, src_end_ms: c.src_end_ms, reason: c.reason ?? '', xfade_ms: c.xfade_ms ?? 30 };
      if (c.jump_cut) {
        row.punch = punch.get(c.src_start_ms);
      }
      return row;
    });
  const jumps = keys.filter((k) => k.why === undefined).length;
  const resets = keys.filter((k) => k.why !== undefined).length;
  log.push(`cut punch: ${jumps} jump cuts, ${resets} reset${resets !== 1 ? 's' : ''} at face moves`);
  return { cuts: out, cut_punch: keys };
};

// sim: build-plan.py:main, the log line after the structure: the cuts of this edit.
export const silenceLine = (cuts: BuildCuts): string =>
  `silence trimming: ${cuts.cuts.length} cut${cuts.cuts.length !== 1 ? 's' : ''} from cuts.json, ${formatFixed(cuts.source_ms / 1000, 2)} -> ${formatFixed(cuts.output_ms / 1000, 2)} s; every time here is output time`;
