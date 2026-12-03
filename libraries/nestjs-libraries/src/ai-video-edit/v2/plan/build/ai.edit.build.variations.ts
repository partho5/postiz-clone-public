// AI edit flow v2 (TS2-12, guide Step 22, single source section 13a): the code variations on the finished plan items, ported line by line from the sim
// (`build-plan.py`: vary_zoom_blurs, vary_alternating, vary_pace). The server (never the model, never the phone) picks a variation each time it uses an
// effect and writes it into the plan as a param; it never uses the same variation of the same effect twice in a row in one video. Where code sets a param
// for layout reasons (f_step_aside's side), code's choice wins. There is no random choice, so no seed: the alternation starts at the registry's default
// look and each choice is logged ("seed: none, alternation"), which is the logged seed of section 13a (a seed of none).
// Switches: `effect_variations` (off: every effect uses its registry default, the param is removed), `nonlinear_pace`.
import { ContractEffect } from '../../data/contract.mirror';
import { py } from '../../effects/ai.edit.effects';
import { Layout } from '../../layout/ai.edit.layout';
import { formatFixed, pyRound } from '../../py/format';
import { ALTERNATING, ARRIVE_FROM, DIP_FLASH_MS, PACE } from './ai.edit.build.constants';
import { PlanItem } from './ai.edit.build.types';
import { Registry } from './ai.edit.build.guards';

// sim: build-plan.py:vary_zoom_blurs (EFFECT_VARIATIONS) on the finished plan items: in time order the `tr_zoom_blur` items alternate arrive_from 0.85,
// 1.15, 0.85, ... (the first is the reference look), so no two in a row look the same. Off: no arrive_from param at all (the phone's registry default,
// 0.85, applies).
export const varyZoomBlurs = (items: PlanItem[], log: string[], effectVariations: boolean): void => {
  const zb = items.filter((i) => i.effect === 'tr_zoom_blur').sort((x, y) => x.start_ms - y.start_ms);
  if (!zb.length) {
    return;
  }
  if (!effectVariations) {
    for (const it of zb) delete it.params.arrive_from;
    return;
  }
  log.push('zoom blur variation: seed: none, alternation');
  zb.forEach((it, k) => {
    it.params.arrive_from = ARRIVE_FROM[k % ARRIVE_FROM.length];
    log.push(`zoom blur variation: ${formatFixed(it.start_ms / 1000, 2)} s arrive_from ${py(it.params.arrive_from)}`);
  });
};

// sim: build-plan.py:vary_alternating (EFFECT_VARIATIONS, collection only) on the finished plan items: in time order the `v_reframe` items alternate
// center_x 0.40, 0.60, 0.40, ... and the `l_light_leak` items alternate edge left, right, left, ... (the first is the registry default). Each choice is
// logged. Off: the param is removed, so the registry default applies. EC7: a `v_reframe` takes the alternation's side only where `layout()` (a Layout of
// the finished plan) shows the face and every title wholly inside the crop; else the other side (logged); when both would cut, the item is dropped (logged
// "v_reframe: title or face would be cut") and does not advance the alternation, which continues from the side last used. `layout` is a function so the
// Layout is only built when a `v_reframe` needs it (building it changes nothing).
export const varyAlternating = (items: PlanItem[], log: string[], effectVariations: boolean, layout: () => Layout): void => {
  for (const [eid, param, values, tag] of ALTERNATING) {
    const its = items.filter((i) => i.effect === eid).sort((x, y) => x.start_ms - y.start_ms);
    if (!its.length) {
      continue;
    }
    if (!effectVariations) {
      for (const it of its) delete it.params[param];
      continue;
    }
    log.push(`${tag}: seed: none, alternation`);
    let last: number | string | null = null; // the side last used: the next item prefers the other one
    const lay = eid === 'v_reframe' ? layout() : null;
    for (const it of its) {
      const at = `${formatFixed(it.start_ms / 1000, 2)} s`;
      const preferred: number | string = last === null ? values[0] : values[(values.indexOf(last) + 1) % values.length];
      if (lay !== null) {
        const [got, cut] = lay.reframeSide(it, values as number[], preferred as number);
        if (got === null) {
          const why = (cut ?? [])
            .map(([lb, side, o]) => `${lb} cut off at the ${side} by ${formatFixed(o, 3)}`)
            .join('; ')
            .split(/\s+/)
            .filter((w) => w !== '')
            .join(' ');
          log.push(`${tag}: ${at} v_reframe: title or face would be cut (center_x ${values.map((v) => py(v)).join(' and ')} both fail: ${why}), dropped`);
          items.splice(items.indexOf(it), 1);
          continue;
        }
        if (got !== preferred) {
          log.push(`${tag}: ${at} center_x ${py(preferred)} would cut the title or face, took ${py(got)}`);
        }
        it.params[param] = got;
      } else {
        it.params[param] = preferred;
      }
      last = it.params[param] as number | string;
      log.push(`${tag}: ${at} ${param} ${py(last)}`);
    }
  }
};

// sim: build-plan.py:vary_pace (EC12, switch nonlinear_pace) on the finished plan items: every `tr_push`, `f_step_aside` and `l_light_leak` item gets pace
// `varied`, every `tr_dip_color` item pace `flash` and a length of 200 ms (clamped to the registry's min / max duration) around its centre; when that would
// overlap a neighbour of the same layer (only possible when it was shorter than 200 ms) it keeps its start and is shortened to the gap (never below the
// registry minimum, else it keeps its own length). Each change is logged ("pace variation: ..."). Off: nothing is set (the registry default `standard`).
export const varyPace = (items: PlanItem[], reg: Registry, log: string[], videoEndMs: number, nonlinearPace: boolean): void => {
  if (!nonlinearPace) {
    return;
  }
  for (const it of items.filter((i) => i.effect in PACE).sort((x, y) => x.start_ms - y.start_ms)) {
    const eid = it.effect;
    const at = `${formatFixed(it.start_ms / 1000, 2)} s`;
    it.params.pace = PACE[eid];
    let note = `pace variation: ${at} ${eid} pace ${PACE[eid]}`;
    if (eid === 'tr_dip_color') {
      const entry = reg.get(eid) as ContractEffect | undefined;
      const lo = entry?.min_duration_ms ?? 150;
      const hi = entry?.max_duration_ms ?? 600;
      const want = Math.min(hi, Math.max(lo, DIP_FLASH_MS));
      const centre = (it.start_ms + it.end_ms) / 2;
      let sMs = Math.max(0, pyRound(centre - want / 2));
      let eMs = Math.min(videoEndMs, sMs + want);
      const others = items.filter((o) => o !== it && o.layer === it.layer);
      let hit = others.filter((o) => o.start_ms < eMs && sMs < o.end_ms && o.start_ms > sMs).map((o) => o.start_ms);
      if (others.some((o) => o.start_ms <= sMs && sMs < o.end_ms)) {
        // the start itself is taken: keep the old start
        sMs = it.start_ms;
        hit = others.filter((o) => o.start_ms < sMs + want && sMs < o.end_ms && o.start_ms > sMs).map((o) => o.start_ms);
      }
      if (hit.length) {
        eMs = Math.min(...hit);
      }
      if (eMs - sMs < lo) {
        // no room for the minimum: keep the old length
        sMs = it.start_ms;
        eMs = it.end_ms;
      }
      note += `, length ${it.end_ms - it.start_ms} -> ${eMs - sMs} ms (${it.start_ms}-${it.end_ms} -> ${sMs}-${eMs} ms)`;
      it.start_ms = sMs;
      it.end_ms = eMs;
    }
    log.push(note);
  }
};
