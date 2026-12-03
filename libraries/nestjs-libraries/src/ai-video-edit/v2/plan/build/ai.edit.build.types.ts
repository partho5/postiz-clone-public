// AI edit flow v2 (TS2-12, guide Steps 16-24): the shapes build-plan works on. Field names are the sim's (they end in plan.json).
import { LayoutItem } from '../../layout/ai.edit.layout';

// One decision of the variation answer, in seconds (sim: decisions.json `items`). build-plan changes these in place (the sim does too), so a build
// always starts from a copy.
export interface Decision {
  id: string;
  kind: string;
  effect_id: string;
  start: number;
  end: number;
  anchor?: string | null;
  anchor_ms?: number | null;
  anchor_word?: string | null;
  model_start?: number;
  model_end?: number;
  text?: string;
  visual?: string | null;
  reason?: string;
  variation?: { [name: string]: unknown };
  moved_off_cut?: { from_anchor_ms: number | null | undefined; from_word: string | null | undefined };
  repaired_from?: { from_anchor_ms: number | null | undefined; from_word: string | null | undefined };
  model_time_cut?: { anchor_word: unknown; anchor_ms: unknown; away_s: number };
  rule_a_after?: string;
  [key: string]: unknown;
}

// One plan item as plan.json carries it (output ms). Key order is the sim's (`add`: id, layer, effect, target, start_ms, end_ms, params, then the extras).
export interface PlanItem extends LayoutItem {
  id: string;
  layer: string;
  effect: string;
  target: string;
  start_ms: number;
  end_ms: number;
  params: { [name: string]: unknown };
  reason?: string;
  position?: { zone: string };
  component?: { [name: string]: unknown };
}

// sim: build-plan.py:FATE: what became of a picture that did not reach the screen: {id: {status, why, ...}}. (pictures.json of the sim.)
export interface Fate {
  status: string;
  why?: string;
  [key: string]: unknown;
}
export type FateTable = { [decisionId: string]: Fate };

// sim: build-plan.py:placement: each decision's final time, box, size and reason, for the gates: {decision id: {...}}.
export type Placement = { [decisionId: string]: { [name: string]: unknown } };

// A row of the sim's smooth_zoom.json (`SMOOTH_TABLE`): every smooth zoom of one build (picture priority reads it, TS2-14).
export interface SmoothRow {
  id: string;
  effect: string;
  start_ms: number;
  model_ms: number;
  min_ms: number;
  max_ms: number;
  ms?: number | null;
  why?: string;
}

// The picture priority's request to shorten (level 1) or drop (level 2) a zoom (sim: env SMOOTH_ZOOM_SHRINK): {decision id: {level, why}}.
export type Shrink = { [decisionId: string]: { level: number; why: string } };
