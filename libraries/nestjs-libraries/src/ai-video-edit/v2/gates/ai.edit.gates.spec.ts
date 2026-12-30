// TS2-15: the gates on the plan against the sim (`check-word-sync.py`, `check-layout.py`). Golden: both proof runs' own plans pass with the lines the sim printed on
// them (the run's decisions, placement and plan from the TS2-14 fixture `plan/build/__fixtures__/plan-<run>.json`; the sim's lines from `__fixtures__/gates-<run>.json`,
// `to-build/golden/print_gates.py run <name>`), and a broken plan fails as the sim's selftest cases do (`gates-vectors.json`, `... vectors`). No network, no model call.
import { readFileSync } from 'fs';
import { join } from 'path';
import { cutPointsOf } from '../layout/ai.edit.layout';
import { TimeMap } from '../plan/ai.edit.timemap';
import { GateInput, failureText, placementInOrder, runGates } from './ai.edit.gates';
import { checkLayout } from './ai.edit.gates.layout';
import { checkWordSync } from './ai.edit.gates.wordsync';

const read = (path: string) => JSON.parse(readFileSync(join(__dirname, path), 'utf8'));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
// the sim prints a float with no fraction as `41.0`; a value read from a stored file cannot tell it from `41`
const floats = (value: unknown) => JSON.parse(JSON.stringify(value).replace(/(\d)\.0\b/g, '$1'));

const plans = { reference: read('../plan/build/__fixtures__/plan-reference.json'), newest: read('../plan/build/__fixtures__/plan-newest.json') };
const vectors = read('__fixtures__/gates-vectors.json');

// What the gates read for one proof run, as the workflow assembles it from its stage rows.
const inputOf = (run: 'reference' | 'newest', changed?: { decisions: any; placement: any; plan: any }): GateInput => {
  const f = plans[run];
  const cuts = f.cuts;
  const tm = new TimeMap(cuts.source_ms, cuts.cuts);
  return {
    decisions: plain((changed?.decisions ?? f.decisions).items),
    plan: plain(changed?.plan ?? f.saved.plan),
    placement: plain(changed?.placement ?? f.saved.placement),
    eventlog: f.eventlog,
    words: f.words,
    cutPoints: cutPointsOf(cuts.cuts, tm),
    cutAssets: new Set<string>(Object.values<any>(f.broll.clips).map((c) => c.asset_id)),
    stillLimitS: 4,
    firstSecondGuard: true,
  };
};

// The ops of a vector case (`print_gates.py`), applied as the script applies them: `keep_not_layers` and `drop` first.
const applyOps = (ops: any[], run: 'reference' | 'newest') => {
  const f = plans[run];
  const d = plain(f.decisions);
  const placement = plain(f.saved.placement);
  const plan = plain(f.saved.plan);
  const items = (on: string) => (on === 'decisions' ? d.items : plan.items);
  const ordered = [...ops.filter((o) => o.op === 'keep_not_layers' || o.op === 'drop'), ...ops.filter((o) => o.op !== 'keep_not_layers' && o.op !== 'drop')];
  for (const op of ordered) {
    if (op.op === 'keep_not_layers') {
      plan.items = plan.items.filter((i: any) => !op.layers.includes(i.layer));
    } else if (op.op === 'drop') {
      delete placement[op.id];
    } else if (op.op === 'put') {
      placement[op.key] = plain(op.value);
    } else if (op.op === 'assets') {
      plan.assets = [...(plan.assets ?? []), ...plain(op.assets)];
    } else if (op.op === 'add') {
      items(op.on).push(plain(op.item));
    } else {
      let holder = op.on === 'placement' ? placement[op.id] : items(op.on).find((i: any) => i.id === op.id);
      for (const key of op.path.slice(0, -1)) {
        holder = holder[key];
      }
      if (op.op === 'set') {
        holder[op.path[op.path.length - 1]] = plain(op.value);
      } else {
        delete holder[op.path[op.path.length - 1]];
      }
    }
  }
  return { decisions: d, placement, plan };
};

describe.each(['reference', 'newest'] as const)('the %s proof run: its plan passes the gates with the sim\'s lines (golden)', (run) => {
  const golden = read(`__fixtures__/gates-${run}.json`);

  it('prints the lines of check-word-sync.py and passes', () => {
    const got = checkWordSync(inputOf(run).decisions, inputOf(run).placement, inputOf(run).plan.items);
    expect(floats(got.lines)).toEqual(floats(golden.word_sync.lines));
    expect(got.ok).toBe(golden.word_sync.exit === 0);
    expect(got.ok).toBe(true);
  });

  it('prints the lines of check-layout.py and passes', () => {
    const got = checkLayout(inputOf(run));
    expect(floats(got.lines)).toEqual(floats(golden.layout.lines));
    expect(got.fails).toEqual(golden.layout.fails);
    expect(got.ok).toBe(true);
  });

  it('runs both gates and says ok', () => {
    expect(runGates(inputOf(run)).ok).toBe(true);
  });

  it('gives the same answer when the placement table comes back from a jsonb column (keys sorted), put in the build\'s order', () => {
    const input = inputOf(run);
    const order = Object.keys(input.placement);
    const shuffled = Object.fromEntries(Object.entries(input.placement).sort(([a], [b]) => a.length - b.length || a.localeCompare(b)));
    const got = checkLayout({ ...input, placement: placementInOrder(shuffled, order) });
    expect(floats(got.lines)).toEqual(floats(golden.layout.lines));
  });
});

describe('a broken plan fails the gates as the sim\'s does (golden vectors of the sim\'s own selftest cases)', () => {
  for (const c of vectors.layout_cases) {
    it(`layout: ${c.name}`, () => {
      const got = checkLayout(inputOf('reference', applyOps(c.ops, 'reference')));
      expect(floats(got.fails)).toEqual(floats(c.fails));
      expect(got.ok).toBe(c.fails.length === 0);
    });
  }

  for (const c of vectors.word_sync_cases) {
    it(`word sync: ${c.name}`, () => {
      const changed = applyOps(c.ops, 'reference');
      const got = checkWordSync(plain(changed.decisions.items), changed.placement, changed.plan.items);
      expect(floats(got.lines)).toEqual(floats(c.lines));
      expect(got.ok).toBe(c.exit === 0);
    });
  }

  it('has cases that fail and cases that pass (the vectors are not all one answer)', () => {
    expect(vectors.layout_cases.some((c: any) => c.fails.length)).toBe(true);
    expect(vectors.layout_cases.some((c: any) => !c.fails.length)).toBe(true);
    expect(vectors.word_sync_cases.some((c: any) => c.exit === 1)).toBe(true);
  });
});

describe('what a failing gate says', () => {
  it('names the gate and the count, never a title', () => {
    const broken = applyOps(vectors.layout_cases[0].ops, 'reference');
    const result = runGates(inputOf('reference', broken));
    expect(result.ok).toBe(false);
    expect(failureText(result)).toBe('The plan failed its gates (layout: 1 failed)');
  });
});

describe('html_animation layout gate', () => {
  const withHtmlAnimations = (addedItems: any[], addedAssets: any[] = []) => {
    const f = plans.reference;
    const plan = plain(f.saved.plan);
    plan.items = [...plan.items, ...plain(addedItems)];
    plan.assets = [...(plan.assets ?? []), ...plain(addedAssets)];
    return inputOf('reference', { decisions: f.decisions, placement: f.saved.placement, plan });
  };

  const htmlItem = (id: string, start_ms: number, end_ms: number, params: Record<string, unknown> = { asset: 'ha_1', clip_in_ms: 0, fade_ms: 150 }) => ({
    id,
    layer: 'video',
    effect: 'html_animation',
    start_ms,
    end_ms,
    params,
  });

  const htmlAsset = (id: string, kind = 'html_animation') => ({ id, kind, url: `https://example.invalid/${id}.html` });

  it('passes for a valid html_animation item', () => {
    const got = checkLayout(withHtmlAnimations([htmlItem('ha1', 21000, 24000)], [htmlAsset('ha_1')]));
    expect(got.fails).toEqual([]);
    expect(got.ok).toBe(true);
    expect(got.lines).toContain(
      'ok   ha1 html_animation 21.00-24.00 s: valid duration; clear of b_roll and other html_animation; asset ha_1 present'
    );
  });

  it.each([
    ['end_ms equals start_ms', 21000, 21000, 'invalid duration 0 s (end_ms must be greater than start_ms)'],
    ['end_ms before start_ms', 22000, 21000, 'invalid duration -1 s (end_ms must be greater than start_ms)'],
    ['shorter than 2 s contract min', 21000, 22500, 'it is 1.5 s long, outside 2-5 s'],
    ['longer than 5 s contract max', 21000, 26500, 'it is 5.5 s long, outside 2-5 s'],
  ])('fails for invalid duration (%s)', (_label, startMs, endMs, expectedReason) => {
    const got = checkLayout(withHtmlAnimations([htmlItem('ha1', startMs, endMs)], [htmlAsset('ha_1')]));
    expect(got.ok).toBe(false);
    expect(got.fails.some((line) => line.startsWith('ha1: FAIL html_animation ') && line.includes(expectedReason))).toBe(true);
  });

  it.each([
    ['missing asset param', {}, []],
    ['missing plan.assets entry', { asset: 'ha_missing' }, []],
    ['wrong asset kind (video)', { asset: 'ha_wrong' }, [htmlAsset('ha_wrong', 'video')]],
    ['existing b_roll video asset', { asset: 'broll_1' }, []],
  ])('fails for %s', (_label, params, assets) => {
    const got = checkLayout(withHtmlAnimations([htmlItem('ha1', 21000, 24000, params)], assets));
    expect(got.ok).toBe(false);
    expect(
      got.fails.some((line) => line.startsWith('ha1: FAIL html_animation ') && line.includes("is not an html_animation entry of the plan's assets"))
    ).toBe(true);
  });

  it('fails when overlapping a b_roll item', () => {
    const got = checkLayout(withHtmlAnimations([htmlItem('ha1', 19000, 22000)], [htmlAsset('ha_1')]));
    expect(got.ok).toBe(false);
    expect(got.fails.some((line) => line.startsWith('ha1: FAIL html_animation ') && line.includes('it overlaps e7 b_roll'))).toBe(true);
  });

  it('fails when overlapping another html_animation item', () => {
    const got = checkLayout(
      withHtmlAnimations(
        [htmlItem('ha1', 21000, 24000, { asset: 'ha_1' }), htmlItem('ha2', 23999, 26000, { asset: 'ha_2' })],
        [htmlAsset('ha_1'), htmlAsset('ha_2')]
      )
    );
    expect(got.ok).toBe(false);
    expect(got.fails.some((line) => line.startsWith('ha1: FAIL html_animation ') && line.includes('it overlaps ha2 html_animation'))).toBe(true);
    expect(got.fails.some((line) => line.startsWith('ha2: FAIL html_animation ') && line.includes('it overlaps ha1 html_animation'))).toBe(true);
  });

  it('passes for back-to-back touching spans against b_roll and another html_animation', () => {
    const got = checkLayout(
      withHtmlAnimations(
        [
          htmlItem('ha0', 16190, 18190, { asset: 'ha_0' }),
          htmlItem('ha1', 20190, 22190, { asset: 'ha_1' }),
          htmlItem('ha2', 22190, 27190, { asset: 'ha_2' }),
        ],
        [htmlAsset('ha_0'), htmlAsset('ha_1'), htmlAsset('ha_2')]
      )
    );
    expect(got.fails).toEqual([]);
    expect(got.ok).toBe(true);
  });
});
