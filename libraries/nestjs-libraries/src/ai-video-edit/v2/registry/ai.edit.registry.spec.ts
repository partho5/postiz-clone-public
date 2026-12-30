// TS2-04: the registry mirror and the effect menu against the sim's own output, printed by
// `to-build/golden/print_effect_menu.py` (run.py: collection_rows, collection_menu, look_groups_text, limits, still_text).
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  CONTENT,
  ActivityRow,
  buildRegistry,
  collectionMenu,
  contractEffects,
  ecSection,
  limitsOf,
  lookGroupsText,
  modelText,
  stillStretches,
  stillText,
} from './ai.edit.registry';
import { EC_DEFAULT_ON, EC_MENU_SEED, STILL_LIMIT_S } from './ai.edit.registry.constants';

const vectors = JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'effect-menu-vectors.json'), 'utf8'));

// The sim's CASES: an empty ON list cannot come through `switches` (an empty list keeps the default), so it is an id nobody has.
const switchesOf = (c: { ec_effects: string[]; smooth_zoom: boolean }) => ({
  ec_effects: c.ec_effects.length ? c.ec_effects : ['no_such_effect'],
  smooth_zoom: c.smooth_zoom,
});

describe('registry: the menu equals the sim (golden, run.py:collection_menu with Random(0))', () => {
  it.each(Object.keys(vectors.menus))('%s: rows, menu text (seed 0 and no seed) and look groups', (name) => {
    const want = vectors.menus[name];
    const registry = buildRegistry({ level: 'standard', switches: switchesOf(want) });
    expect(registry.rows.map((e) => e.id)).toEqual(want.row_ids);
    expect(collectionMenu(registry, 0)).toBe(want.menu_seed0);
    expect(collectionMenu(registry)).toBe(want.menu_seed0);
    expect(collectionMenu(registry, null)).toBe(want.menu_no_seed);
    expect(lookGroupsText(registry)).toBe(want.look_groups);
  });

  it('the default seed is the sim EC_MENU_SEED (0)', () => {
    expect(EC_MENU_SEED).toBe(0);
  });

  it('the menu does not depend on the level (Q26: min_level and levels are never read)', () => {
    const want = vectors.menus.default.menu_seed0;
    for (const level of ['basic', 'standard', 'heavy']) {
      expect(collectionMenu(buildRegistry({ level }))).toBe(want);
    }
  });

  it('today app: the default menu is exactly the sim 17 ids in the sim order (D6.19 c)', () => {
    expect(vectors.default_on).toEqual([...EC_DEFAULT_ON]);
    expect(EC_DEFAULT_ON).toHaveLength(16);
    expect(EC_DEFAULT_ON).not.toContain('tr_focus_in');
    const registry = buildRegistry({ level: 'heavy', capabilities: { effects: [...EC_DEFAULT_ON, 'c_word_highlight', 'b_roll'] } });
    expect(registry.rows.map((e) => e.id)).toEqual(vectors.menus.default.row_ids);
    expect(registry.rows).toHaveLength(17);
  });

  it('the menu has no picture rows and no b_roll at any level', () => {
    for (const level of ['basic', 'standard', 'heavy']) {
      const menu = collectionMenu(buildRegistry({ level }));
      expect(menu).not.toMatch(/^ {2}- (icon|animated_clip|b_roll|i_scale_pop) =/m);
    }
  });
});

describe('registry: what the request says narrows the menu', () => {
  it('an effect the phone cannot render is not in the menu or in ALLOWED', () => {
    const effects = EC_DEFAULT_ON.filter((id) => id !== 'tr_whip');
    const registry = buildRegistry({ level: 'standard', capabilities: { effects: [...effects] } });
    expect(registry.rows.map((e) => e.id)).not.toContain('tr_whip');
    expect(registry.allowed.has('tr_whip')).toBe(false);
    expect(collectionMenu(registry)).not.toContain('tr_whip');
    expect(registry.rows).toHaveLength(16);
  });

  it('a capabilities object with no effects list, or none at all, is no filter (the sim has none)', () => {
    expect(buildRegistry({ level: 'standard', capabilities: {} }).rows).toHaveLength(17);
    expect(buildRegistry({ level: 'standard', capabilities: null }).rows).toHaveLength(17);
  });

  it('switches.ec_effects replaces the default list; blanks are dropped; an empty list keeps the default', () => {
    const registry = buildRegistry({ level: 'standard', switches: { ec_effects: [' f_roll ', '', 'tr_whip'] } });
    expect(registry.ecOn).toEqual(['f_roll', 'tr_whip']);
    expect(registry.rows.map((e) => e.id)).toEqual(['f_roll', 'tr_whip']);
    expect(buildRegistry({ level: 'standard', switches: { ec_effects: [] } }).ecOn).toEqual([...EC_DEFAULT_ON]);
  });

  it('an id with no menu fields (b_roll, i_scale_pop) or no entry never enters the menu, even when ON', () => {
    const registry = buildRegistry({ level: 'heavy', switches: { ec_effects: ['b_roll', 'i_scale_pop', 'nope', 'f_hero'] } });
    expect(registry.rows.map((e) => e.id)).toEqual(['f_hero']);
  });

  it('smooth_zoom off shows the plain lengths; on (or absent) shows the smooth ones', () => {
    expect(buildRegistry({ level: 'standard', switches: { smooth_zoom: false } }).smoothZoom).toBe(false);
    expect(buildRegistry({ level: 'standard' }).smoothZoom).toBe(true);
    expect(collectionMenu(buildRegistry({ level: 'standard' }))).toContain('v_push_in = Slow push-in (2 to 4 s');
    expect(collectionMenu(buildRegistry({ level: 'standard', switches: { smooth_zoom: false } }))).toContain(
      'v_push_in = Slow push-in (0.4 to 0.8 s'
    );
  });

  it('an unknown level fails closed', () => {
    expect(() => buildRegistry({ level: 'ultra' })).toThrow(/unknown level/);
  });
});

describe('registry: ALLOWED and the pictures (Q27)', () => {
  it('Basic has no icon or animated clip; Standard and Heavy have them, first', () => {
    expect([...buildRegistry({ level: 'basic' }).allowed.keys()]).not.toContain('icon');
    expect([...buildRegistry({ level: 'basic' }).allowed.keys()]).not.toContain('animated_clip');
    for (const level of ['standard', 'heavy']) {
      const keys = [...buildRegistry({ level }).allowed.keys()];
      expect(keys.slice(0, 2)).toEqual(['icon', 'animated_clip']);
    }
  });

  it('switches.pictures false removes the picture ids above Basic too', () => {
    const keys = [...buildRegistry({ level: 'heavy', switches: { pictures: false } }).allowed.keys()];
    expect(keys).not.toContain('icon');
    expect(keys).toContain('f_roll');
  });

  it('after the pictures: facecam, transition, video, then the other layers (sim: TYPES order)', () => {
    const registry = buildRegistry({ level: 'standard' });
    const layerOf = (id: string) => contractEffects().get(id)!.layer;
    const layers = [...registry.allowed.keys()].filter((k) => !(k in CONTENT)).map(layerOf);
    const firstOf = (l: string) => layers.indexOf(l);
    expect(firstOf('facecam')).toBe(0);
    expect(firstOf('transition')).toBeGreaterThan(layers.lastIndexOf('facecam'));
    expect(firstOf('video')).toBeGreaterThan(layers.lastIndexOf('transition'));
    expect(registry.allowed.size).toBe(2 + 17);
  });

  it('the limits equal the sim (run.py:limits, smooth zoom on and off)', () => {
    for (const [smooth, table] of [
      [true, vectors.limits],
      [false, vectors.limits_smooth_zoom_off],
    ] as const) {
      const described = [...contractEffects().values()].filter((e) => e.describe);
      expect(described.map((e) => e.id)).toEqual(Object.keys(table));
      for (const e of described) {
        const l = limitsOf(e, smooth);
        expect([e.id, [l.describe, l.minS, l.maxS, l.maxPerVideo, l.gapS]]).toEqual([e.id, table[e.id]]);
      }
    }
  });

  it('CONTENT equals the sim (icon 1-1.5 s, animated clip 2-4 s, the limits of i_scale_pop)', () => {
    const got = Object.fromEntries(
      Object.entries(CONTENT).map(([k, l]) => [k, [l.describe, l.minS, l.maxS, l.maxPerVideo, l.gapS]])
    );
    expect(got).toEqual(vectors.content);
  });
});

describe('registry: still limits and still text (Q27)', () => {
  it('the still limit per level is 8 / 6 / 4 s', () => {
    expect(STILL_LIMIT_S).toEqual({ basic: 8, standard: 6, heavy: 4 });
    expect(buildRegistry({ level: 'basic' }).stillLimitS).toBe(8);
    expect(buildRegistry({ level: 'standard' }).stillLimitS).toBe(6);
    expect(buildRegistry({ level: 'heavy' }).stillLimitS).toBe(4);
  });

  it('still stretches and text equal the sim for every case (the divisor stays 4.5 at every limit)', () => {
    expect(vectors.stills.length).toBeGreaterThanOrEqual(20);
    for (const row of vectors.stills) {
      const act = row.act as ActivityRow[];
      const stretches = stillStretches(act, row.dur, row.limit);
      expect(stretches).toEqual(row.stretches);
      expect(stillText(stretches, row.limit)).toBe(row.text);
    }
  });

  it('no stretch prints "- none"', () => {
    expect(stillText([], 4)).toBe('- none');
  });
});

describe('registry: html_animation gate', () => {
  it('allows html_animation only for heavy when switch is not false and phone declares the capability', () => {
    const withDefaultSwitch = buildRegistry({
      level: 'heavy',
      capabilities: { effects: ['html_animation'] },
    });
    expect(withDefaultSwitch.allowed.get('html_animation')).toEqual({
      describe: '',
      minS: 2,
      maxS: 5,
      maxPerVideo: 18,
      gapS: 0,
    });
    expect(withDefaultSwitch.rows.map((e) => e.id)).not.toContain('html_animation');

    const withSwitchOn = buildRegistry({
      level: 'heavy',
      switches: { html_animations: true },
      capabilities: { effects: ['i_scale_pop', 'html_animation'] },
    });
    expect(withSwitchOn.allowed.has('html_animation')).toBe(true);
  });

  it('excludes html_animation for basic, standard, switch off, or missing capability', () => {
    expect(
      buildRegistry({
        level: 'basic',
        switches: { html_animations: true },
        capabilities: { effects: ['html_animation'] },
      }).allowed.has('html_animation')
    ).toBe(false);
    expect(
      buildRegistry({
        level: 'standard',
        switches: { html_animations: true },
        capabilities: { effects: ['html_animation'] },
      }).allowed.has('html_animation')
    ).toBe(false);
    expect(
      buildRegistry({
        level: 'heavy',
        switches: { html_animations: false },
        capabilities: { effects: ['html_animation'] },
      }).allowed.has('html_animation')
    ).toBe(false);
    expect(buildRegistry({ level: 'heavy' }).allowed.has('html_animation')).toBe(false);
    expect(buildRegistry({ level: 'heavy', capabilities: null }).allowed.has('html_animation')).toBe(false);
    expect(buildRegistry({ level: 'heavy', capabilities: { effects: null } }).allowed.has('html_animation')).toBe(false);
    expect(buildRegistry({ level: 'heavy', capabilities: { effects: [] } }).allowed.has('html_animation')).toBe(false);
    expect(buildRegistry({ level: 'heavy', capabilities: { effects: ['i_scale_pop'] } }).allowed.has('html_animation')).toBe(
      false
    );
    expect(
      buildRegistry({
        level: 'heavy',
        switches: { html_animations: false, ec_effects: ['html_animation'] },
        capabilities: { effects: ['html_animation'] },
      }).allowed.has('html_animation')
    ).toBe(false);
  });
});

describe('registry: model_text and sections', () => {
  it('modelText equals the sim', () => {
    for (const [text, want] of vectors.model_text) expect(modelText(text)).toBe(want);
  });

  it('ecSection groups by id prefix (sim: run.py:ec_section)', () => {
    expect(ecSection('f_roll')).toBe('face');
    expect(ecSection('y_face_grow_slide_shrink')).toBe('face');
    expect(ecSection('tr_whip')).toBe('trans');
    expect(ecSection('l_light_leak')).toBe('trans');
    expect(ecSection('v_spotlight')).toBe('cam');
    expect(ecSection('l_rgb_glitch')).toBe('look');
  });
});
