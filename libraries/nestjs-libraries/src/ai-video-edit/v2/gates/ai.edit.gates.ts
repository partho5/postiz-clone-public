// AI edit flow v2 (TS2-15, guide Step 25): the server's gates on the plan, run before the plan is answered (sim: `run-all.py:gates`, the steps `check-word-sync.py`
// and `check-layout.py`, `check=True`: a failure stops the run). Production: a failing gate fails the edit, the credits are given back and the trace is kept (Q15 a).
// The self-tests of the sim's gates are unit tests (Q17 a), and `check-cuts.py` runs on the phone (Q16 a, Step 26).
import { Decision, Placement } from '../plan/build/ai.edit.build.types';
import { GateReport } from './ai.edit.gates.format';
import { LayoutGateInput, checkLayout } from './ai.edit.gates.layout';
import { checkWordSync } from './ai.edit.gates.wordsync';

// What the gates read: the variation's decisions beside what the build kept (the plan and its placement table) and what the layout is made from.
export interface GateInput extends LayoutGateInput {
  decisions: Decision[];
}

export interface GateResult {
  wordSync: GateReport;
  layout: GateReport;
  ok: boolean;
}

// sim: run-all.py:gates, steps 4b and 4c.
export const runGates = (input: GateInput): GateResult => {
  const wordSync = checkWordSync(input.decisions, input.placement, input.plan.items);
  const layout = checkLayout(input);
  return { wordSync, layout, ok: wordSync.ok && layout.ok };
};

// The placement table as the build made it: a jsonb column keeps no key order, and the layout gate takes the first of two overlays that start together by it
// (sim: dict order of placement.json). `order` = the keys in the build's order (the `plan_build` row keeps them); a key it does not name goes last.
export const placementInOrder = (placement: Placement, order: readonly string[] | undefined): Placement => {
  if (!order) {
    return placement;
  }
  const out: Placement = {};
  for (const key of order) {
    if (key in placement) {
      out[key] = placement[key];
    }
  }
  for (const key of Object.keys(placement)) {
    if (!(key in out)) {
      out[key] = placement[key];
    }
  }
  return out;
};

// The text a failing gate stops the edit with (for the developer: the ids and counts only, never a title).
export const failureText = (result: GateResult): string => {
  const parts = [
    ...(result.wordSync.ok ? [] : [`word sync: ${result.wordSync.fails.length} failed`]),
    ...(result.layout.ok ? [] : [`layout: ${result.layout.fails.length} failed`]),
  ];
  return `The plan failed its gates (${parts.join('; ')})`;
};
