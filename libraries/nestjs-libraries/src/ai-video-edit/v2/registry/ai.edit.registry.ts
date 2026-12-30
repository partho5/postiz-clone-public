// AI edit flow v2 (TS2-04, guide V3, S8, S9, D6.19): the server's effect registry and the effect menu, ported from the sim
// (`run.py`: entries, limits, registry, collection_rows, collection_menu, look_groups_text, still_stretches, still_text;
// `common.py`: model_text). The registry is the mirror of the app's contract.json (`../data/contract.mirror.ts`) filtered by what
// the request says: the phone's `capabilities.effects`, the switches (`ec_effects`, `smooth_zoom`, `pictures`) and the level.
// Q26: the contract's `levels` and per-effect `min_level` are never read; Q27: Basic has no picture parts.
import { CONTRACT_MIRROR, ContractEffect } from '../data/contract.mirror';
import { formatFixed, formatG } from '../py/format';
import { PyRandom } from '../py/random';
import { AiEditFlowInput, flowOf, htmlAnimationEnabled } from '../stages/ai.edit.stages';
import {
  EC_DEFAULT_ON,
  EC_GROUP_LABELS,
  EC_GROUP_NAMES,
  EC_MENU_SEED,
  EC_ROW_ORDER,
  EC_SECTIONS,
  STILL_EFFECT_SECONDS,
  STILL_LIMIT_S,
} from './ai.edit.registry.constants';

// sim: common.py:model_text: a registry text as a model may see it: the sentence about `pace` is removed.
export const modelText = (text?: string | null): string => (text || '').replace(/\.?\s*With pace\b[^.]*\.?/g, '');

// sim: run.py:limits: (describe, min s, max s, max per video, s apart) of one registry entry. A smooth zoom is a slow move: the
// model picks the lengths the phone keeps (E1, switch `smooth_zoom`).
export interface EffectLimits {
  describe: string;
  minS: number;
  maxS: number;
  maxPerVideo: number;
  gapS: number;
}

export const limitsOf = (e: ContractEffect, smoothZoom: boolean): EffectLimits => {
  let lo = e.min_duration_ms;
  let hi = e.max_duration_ms;
  if (smoothZoom && e.smooth_duration_ms) [lo, hi] = e.smooth_duration_ms;
  return {
    describe: modelText(e.describe),
    minS: lo / 1000,
    maxS: hi / 1000,
    maxPerVideo: e.max_per_video,
    gapS: e.cooldown_ms / 1000,
  };
};

// sim: run.py:entries: every contract effect by id, in the contract's order.
const ENTRIES: Map<string, ContractEffect> = new Map(CONTRACT_MIRROR.effects.map((e): [string, ContractEffect] => [e.id, e]));

// sim: run.py:CONTENT: icon / animated clip enter with the app's icon entry i_scale_pop, so its count and spacing limits apply.
const POP = ENTRIES.get('i_scale_pop');
export const CONTENT: { [kind: string]: EffectLimits } = {
  icon: {
    describe: 'one static icon',
    minS: 1.0,
    maxS: 1.5,
    maxPerVideo: POP!.max_per_video,
    gapS: POP!.cooldown_ms / 1000,
  },
  animated_clip: {
    describe: 'one short animation',
    minS: 2.0,
    maxS: 4.0,
    maxPerVideo: POP!.max_per_video,
    gapS: POP!.cooldown_ms / 1000,
  },
};

export const contractEffects = (): Map<string, ContractEffect> => ENTRIES;

// What the registry is built from (everything the request says).
export interface RegistryInput {
  level: string;
  switches?: AiEditFlowInput['switches'];
  // The request's `capabilities`: the effect ids the phone can render. Absent: no filter (as the sim, which has none).
  capabilities?: { effects?: string[] | null } | null;
}

export interface EffectRegistry {
  level: string;
  // The still limit of the level in seconds (S8; the sim's `layout.IDLE_GAP_MAX_S` is this value).
  stillLimitS: number;
  smoothZoom: boolean;
  // The ids ON (`switches.ec_effects`, else the sim's 17).
  ecOn: string[];
  // sim: run.py:collection_rows: the effects in the menu, in the menu's base order.
  rows: ContractEffect[];
  // sim: run.py:REG: {layer: {id: limits}} of the menu's effects, in the contract's order.
  layers: Map<string, Map<string, EffectLimits>>;
  // sim: run.py:ALLOWED: every id the model may name: the pictures (not at Basic, Q27), then the facecam, transition and video
  // layers, then the other layers.
  allowed: Map<string, EffectLimits>;
}

// sim: common.py:EC_ON: the ON list. The sim's env EC_EFFECTS is a comma list; an empty one keeps the default.
const ecOnOf = (switches: RegistryInput['switches']): string[] => {
  const given = switches?.ec_effects;
  if (Array.isArray(given) && given.length) return given.map((x) => String(x).trim()).filter((x) => x);
  return [...EC_DEFAULT_ON];
};

// sim: run.py:registry (EFFECT_COLLECTION on) + collection_rows + ALLOWED.
export const buildRegistry = (input: RegistryInput): EffectRegistry => {
  if (!Object.prototype.hasOwnProperty.call(STILL_LIMIT_S, input.level)) throw new Error(`unknown level ${input.level}`);
  const stillLimitS = STILL_LIMIT_S[input.level];
  const smoothZoom = input.switches?.smooth_zoom !== false;
  const ecOn = ecOnOf(input.switches);
  const canRender = input.capabilities?.effects ? new Set(input.capabilities.effects) : null;

  // sim: run.py:collection_rows: ON, with best_use and menu_name, sorted by (EC_ROW_ORDER place, registry place).
  const pos = new Map([...ENTRIES.keys()].map((k, n): [string, number] => [k, n]));
  const place = (k: string) => (EC_ROW_ORDER.includes(k) ? EC_ROW_ORDER.indexOf(k) : EC_ROW_ORDER.length);
  const rows = [...ENTRIES.values()]
    .filter((e) => ecOn.includes(e.id) && e.best_use && e.menu_name && (!canRender || canRender.has(e.id)))
    .sort((a, b) => place(a.id) - place(b.id) || pos.get(a.id)! - pos.get(b.id)!);

  // sim: run.py:registry: grouped by layer in the contract's order (not the menu's order).
  const layers = new Map<string, Map<string, EffectLimits>>();
  const inMenu = new Set(rows.map((e) => e.id));
  for (const e of ENTRIES.values()) {
    if (!inMenu.has(e.id)) continue;
    if (!layers.has(e.layer)) layers.set(e.layer, new Map());
    layers.get(e.layer)!.set(e.id, limitsOf(e, smoothZoom));
  }

  // sim: run.py:TYPES / ALLOWED: ICON, ANIMATED CLIP, FACECAM MOVE, TRANSITION, SCREEN MOVE (layer video), then the other layers.
  const allowed = new Map<string, EffectLimits>();
  if (flowOf({ level: input.level, switches: input.switches }).pictures) {
    for (const [kind, limits] of Object.entries(CONTENT)) allowed.set(kind, limits);
  }
  const head = ['facecam', 'transition', 'video'];
  for (const layer of [...head, ...[...layers.keys()].filter((l) => !head.includes(l))]) {
    for (const [id, limits] of layers.get(layer) ?? []) allowed.set(id, limits);
  }
  const htmlAnimation = ENTRIES.get('html_animation');
  if (htmlAnimation && htmlAnimationEnabled({ level: input.level, switches: input.switches, capabilities: input.capabilities })) {
    allowed.set('html_animation', limitsOf(htmlAnimation, smoothZoom));
  }

  return { level: input.level, stillLimitS, smoothZoom, ecOn, rows, layers, allowed };
};

// sim: run.py:ec_section.
export const ecSection = (eid: string): string => {
  if (eid.startsWith('f_') || eid.startsWith('y_')) return 'face';
  if (eid.startsWith('tr_') || eid === 'l_light_leak') return 'trans';
  return eid.startsWith('v_') ? 'cam' : 'look';
};

// sim: run.py:collection_menu. The sections FACE MOVES, TRANSITIONS, CAMERA MOVES, LOOK; a row is
// `  - <id> = <menu_name> (<lo> to <hi> s, at most <cap> per video, <gap> s apart). Best for: <best_use>.`. With a seed the rows of
// each section are shuffled with Random(seed), one generator for the whole menu, one shuffle per section in order (a section
// with no row is skipped before its shuffle); null: the base order. The default is the sim's EC_MENU_SEED (0).
export const collectionMenu = (registry: EffectRegistry, seed: number | null = EC_MENU_SEED): string => {
  const rng = seed !== null ? new PyRandom(seed) : null;
  const out: string[] = [];
  for (const [key, head] of EC_SECTIONS) {
    const sec = registry.rows.filter((e) => ecSection(e.id) === key);
    if (!sec.length) continue;
    if (rng) rng.shuffle(sec);
    out.push(head);
    for (const e of sec) {
      const { minS, maxS } = limitsOf(e, registry.smoothZoom);
      const ml = e.menu_limits!;
      out.push(
        `  - ${e.id} = ${e.menu_name} (${formatG(minS)} to ${formatG(maxS)} s, at most ${ml.max_per_video} per video, ` +
          `${formatG(ml.cooldown_ms / 1000)} s apart). Best for: ${e.best_use}.`
      );
    }
    out.push('');
  }
  return out.join('\n');
};

// sim: run.py:look_groups_text: `  * <label> (<member names>)` for each look group with 2 or more members in the menu.
export const lookGroupsText = (registry: EffectRegistry): string => {
  const members = new Map<string, string[]>();
  for (const e of registry.rows) {
    if (!e.look_group) continue;
    if (!members.has(e.look_group)) members.set(e.look_group, []);
    members.get(e.look_group)!.push(EC_GROUP_NAMES[e.id] ?? e.menu_name!);
  }
  const keys = [
    ...Object.keys(EC_GROUP_LABELS).filter((g) => members.has(g)),
    ...[...members.keys()].filter((g) => !(g in EC_GROUP_LABELS)),
  ];
  return keys
    .filter((g) => members.get(g)!.length >= 2)
    .map((g) => `  * ${EC_GROUP_LABELS[g] ?? g.replace(/_/g, ' ')} (${members.get(g)!.join(', ')})`)
    .join('\n');
};

// One row of the activity list: [start s, end s, what happens on screen] (sim: common.activity).
export type ActivityRow = readonly [number, number, string];

// sim: run.py:still_stretches: [a, b] seconds longer than limitS with nothing happening, from ACTIVITY only; from time 0.
export const stillStretches = (act: readonly ActivityRow[], dur: number, limitS: number): Array<[number, number]> => {
  const out: Array<[number, number]> = [];
  let last = 0.0;
  const spans = act.map(([a, b]): [number, number] => [a, b]).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  for (const [a, b] of spans) {
    if (a - last > limitS) out.push([last, a]);
    last = Math.max(last, b);
  }
  if (dur - last > limitS) out.push([last, dur]);
  return out;
};

// sim: run.py:still_text. The sim picks its stretches inside (`gate_still_stretches` reads the layout, which is TS2-09); here the
// caller passes them: `stillStretches(...)` or the gate's. The divisor stays 4.5 s at every level (Q27).
export const stillText = (stretches: ReadonlyArray<readonly [number, number]>, limitS: number): string => {
  const rows = stretches.map(([a, b]) => {
    const need = Math.max(1, Math.ceil((b - a - limitS) / STILL_EFFECT_SECONDS));
    return `- ${formatFixed(a, 1)}-${formatFixed(b, 1)} s (${formatFixed(b - a, 1)} s still): needs at least ${need} effect${need > 1 ? 's' : ''}`;
  });
  return rows.join('\n') || '- none';
};
