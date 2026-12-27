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
import { ALTERNATING, DIP_FLASH_MS, PACE } from './ai.edit.build.constants';
import { PlanItem } from './ai.edit.build.types';
import { Registry } from './ai.edit.build.guards';
import { Candidate, CandidatesLog } from '../../trace/ai.edit.candidates';

// sim: build-plan.py:vary_zoom_blurs: no variation for `tr_zoom_blur` since FZ1 (owner 2026-12-04). The final look arrives sharp, which ignores
// arrive_from, so the code sets no variation param; every item plays the registry defaults (version B). With `candidates` (diagnosis trace, TSD-04),
// one `vary_zoom_blur` row per item: the arrive_from it had (removed, `sharp_arrival`). The log changes nothing.
export const varyZoomBlurs = (items: PlanItem[], log: string[], effectVariations: boolean, candidates?: CandidatesLog): void => {
  const zb = items.filter((i) => i.effect === 'tr_zoom_blur');
  if (!zb.length) {
    return;
  }
  for (const it of zb) {
    candidates?.add(() => ({
      point: 'vary_zoom_blur',
      subject: { effect: it.effect, start_ms: it.start_ms, end_ms: it.end_ms },
      picked: 'registry_default',
      candidates: [{ id: 'arrive_from', ok: false, reason: 'sharp_arrival', detail: { had: it.params.arrive_from === undefined ? null : it.params.arrive_from } }],
    }));
  }
  for (const it of zb) delete it.params.arrive_from;
  if (effectVariations) {
    log.push('zoom blur variation: none (sharp arrival)');
  }
};

// sim: build-plan.py:vary_alternating (EFFECT_VARIATIONS, collection only) on the finished plan items: in time order the `v_reframe` items alternate
// center_x 0.40, 0.60, 0.40, ... and the `l_light_leak` items alternate edge left, right, left, ... (the first is the registry default). Each choice is
// logged. Off: the param is removed, so the registry default applies. EC7: a `v_reframe` takes the alternation's side only where `layout()` (a Layout of
// the finished plan) shows the face and every title wholly inside the crop; else the other side (logged); when both would cut, the item is dropped (logged
// "v_reframe: title or face would be cut") and does not advance the alternation, which continues from the side last used. `layout` is a function so the
// Layout is only built when a `v_reframe` needs it (building it changes nothing). With `candidates` (diagnosis trace, TSD-04), one `vary_alternating`
// row per item: the values of the alternation, the preferred one, the one taken (`cuts_title_or_face` for a side refused; `both_sides_cut`: dropped;
// `variations_off`: the param removed). The log changes nothing.
export const varyAlternating = (items: PlanItem[], log: string[], effectVariations: boolean, layout: () => Layout, candidates?: CandidatesLog): void => {
  // the row of one item (diagnosis only)
  const row = (it: PlanItem, param: string, picked: string | null, looked: Candidate[], note?: string) =>
    candidates?.add(() => ({
      point: 'vary_alternating',
      subject: { effect: it.effect, start_ms: it.start_ms, end_ms: it.end_ms, param },
      picked,
      candidates: looked,
      ...(note === undefined ? {} : { note }),
    }));
  for (const [eid, param, values, tag] of ALTERNATING) {
    const its = items.filter((i) => i.effect === eid).sort((x, y) => x.start_ms - y.start_ms);
    if (!its.length) {
      continue;
    }
    if (!effectVariations) {
      const layOff = eid === 'v_reframe' ? layout() : null;
      for (const it of its) {
        row(it, param, null, [{ id: py(it.params[param]), ok: false, reason: 'variations_off' }], 'effect_variations is off: the registry default applies');
        delete it.params[param];
        if (layOff !== null && layOff.reframeCutoffs(it).length) {
          log.push(`${tag}: ${formatFixed(it.start_ms / 1000, 2)} s v_reframe: default crop would cut title or face, dropped`);
          items.splice(items.indexOf(it), 1);
        }
      }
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
          row(
            it,
            param,
            null,
            values.map((v) => ({ id: py(v), ok: false, reason: 'cuts_title_or_face', ...(v === preferred ? { detail: { preferred: true, cut } } : {}) })),
            'both_sides_cut: dropped'
          );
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
      const taken = last;
      row(
        it,
        param,
        py(taken),
        values.map((v) =>
          v === taken
            ? { id: py(v), ok: true, detail: { preferred: v === preferred } }
            : v === preferred
              ? { id: py(v), ok: false, reason: 'cuts_title_or_face', detail: { preferred: true } }
              : { id: py(v), ok: false, reason: 'alternation', detail: { preferred: false } }
        )
      );
    }
  }
};

// sim: build-plan.py:vary_pace (EC12, switch nonlinear_pace) on the finished plan items: every `tr_push`, `f_step_aside` and `l_light_leak` item gets pace
// `varied`, every `tr_dip_color` item pace `flash` and a length of 200 ms (clamped to the registry's min / max duration) around its centre; when that would
// overlap a neighbour of the same layer (only possible when it was shorter than 200 ms) it keeps its start and is shortened to the gap (never below the
// registry minimum, else it keeps its own length). Each change is logged ("pace variation: ..."). Off: nothing is set (the registry default `standard`).
// With `candidates` (diagnosis trace, TSD-04), one `vary_pace` row per item: the pace set and, for a dip colour, the length it got and why (`flash`,
// `start_taken`, `cut_to_neighbour`, `no_room_kept_length`). The log changes nothing.
export const varyPace = (items: PlanItem[], reg: Registry, log: string[], videoEndMs: number, nonlinearPace: boolean, candidates?: CandidatesLog): void => {
  if (!nonlinearPace) {
    return;
  }
  for (const it of items.filter((i) => i.effect in PACE).sort((x, y) => x.start_ms - y.start_ms)) {
    const eid = it.effect;
    const at = `${formatFixed(it.start_ms / 1000, 2)} s`;
    it.params.pace = PACE[eid];
    let note = `pace variation: ${at} ${eid} pace ${PACE[eid]}`;
    // the steps of the dip colour's length, for the row (diagnosis only)
    const steps: Candidate[] = [];
    const from: [number, number] = [it.start_ms, it.end_ms];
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
      steps.push({ id: 'flash', ok: true, detail: { want_ms: want, start_ms: sMs, end_ms: eMs } });
      if (others.some((o) => o.start_ms <= sMs && sMs < o.end_ms)) {
        // the start itself is taken: keep the old start
        sMs = it.start_ms;
        hit = others.filter((o) => o.start_ms < sMs + want && sMs < o.end_ms && o.start_ms > sMs).map((o) => o.start_ms);
        steps.push({ id: 'centred_start', ok: false, reason: 'start_taken', detail: { start_ms: sMs } });
      }
      if (hit.length) {
        eMs = Math.min(...hit);
        steps.push({ id: 'end', ok: true, reason: 'cut_to_neighbour', detail: { end_ms: eMs } });
      }
      if (eMs - sMs < lo) {
        // no room for the minimum: keep the old length
        steps.push({ id: 'flash_length', ok: false, reason: 'no_room_kept_length', detail: { had_ms: eMs - sMs, min_ms: lo } });
        sMs = it.start_ms;
        eMs = it.end_ms;
      }
      note += `, length ${it.end_ms - it.start_ms} -> ${eMs - sMs} ms (${it.start_ms}-${it.end_ms} -> ${sMs}-${eMs} ms)`;
      it.start_ms = sMs;
      it.end_ms = eMs;
    }
    log.push(note);
    candidates?.add(() => ({
      point: 'vary_pace',
      subject: { effect: eid, start_ms: from[0], end_ms: from[1] },
      picked: PACE[eid],
      candidates: [...steps, { id: `pace ${PACE[eid]}`, ok: true, detail: { start_ms: it.start_ms, end_ms: it.end_ms } }],
    }));
  }
};
