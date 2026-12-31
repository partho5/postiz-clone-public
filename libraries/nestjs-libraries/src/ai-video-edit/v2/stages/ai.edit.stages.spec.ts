// TS2-02 (ai.video-editing, flow v2): which optional parts an edit has, by level and switches (guide S8, S9, Q2).
import {
  PHONE_STAGES,
  PHONE_TASK_RESULT,
  SERVER_STAGES,
  flowOf,
  htmlAnimationEnabled,
  soundFlowOf,
} from '@gitroom/nestjs-libraries/ai-video-edit/v2/stages/ai.edit.stages';

describe('ai.video-editing flow v2: flowOf', () => {
  it('Basic has no Clef, no pictures and no B-roll', () => {
    expect(flowOf({ level: 'basic' })).toEqual({ clef: false, pictures: false, broll: false });
  });

  it('Standard has Clef and pictures, no B-roll', () => {
    expect(flowOf({ level: 'standard' })).toEqual({ clef: true, pictures: true, broll: false });
  });

  it('Heavy has everything', () => {
    expect(flowOf({ level: 'heavy' })).toEqual({ clef: true, pictures: true, broll: true });
  });

  it('a switch that is off removes its part; an absent one keeps the default', () => {
    expect(flowOf({ level: 'heavy', switches: { clef_profile: false, pictures: false, apply_broll: false } })).toEqual({
      clef: false,
      pictures: false,
      broll: false,
    });
    expect(flowOf({ level: 'heavy', switches: { music_bed: false } })).toEqual({ clef: true, pictures: true, broll: true });
  });

  it('a switch never adds a part the level does not have', () => {
    expect(flowOf({ level: 'basic', switches: { clef_profile: true, pictures: true, apply_broll: true } })).toEqual({
      clef: false,
      pictures: false,
      broll: false,
    });
  });
});

describe('ai.video-editing flow v2: soundFlowOf', () => {
  it('Basic has the music bed only, and no Clef tags (Basic runs without Clef, as the sim\'s CLEF=0)', () => {
    expect(soundFlowOf({ level: 'basic' })).toEqual({ effects: false, music: true, clefTags: false });
  });

  it('Standard and Heavy have both, with the Clef tags', () => {
    expect(soundFlowOf({ level: 'standard' })).toEqual({ effects: true, music: true, clefTags: true });
    expect(soundFlowOf({ level: 'heavy' })).toEqual({ effects: true, music: true, clefTags: true });
  });

  it('a switch that is off removes its part; today\'s options.sound_effects off removes the effects too', () => {
    expect(soundFlowOf({ level: 'heavy', switches: { sound_effects: false } })).toMatchObject({ effects: false, music: true });
    expect(soundFlowOf({ level: 'heavy', switches: { music_bed: false } })).toMatchObject({ effects: true, music: false });
    expect(soundFlowOf({ level: 'heavy', options: { sound_effects: false } })).toMatchObject({ effects: false, music: true });
    expect(soundFlowOf({ level: 'heavy', switches: { clef_profile: false } })).toMatchObject({ clefTags: false });
  });

  it('a switch never adds a part the level does not have', () => {
    expect(soundFlowOf({ level: 'basic', switches: { sound_effects: true, clef_profile: true }, options: { sound_effects: true } })).toEqual({
      effects: false,
      music: true,
      clefTags: false,
    });
  });
});

describe('ai.video-editing flow v2: htmlAnimationEnabled', () => {
  it('enables HTML animations only for Heavy when the switch is not off and the phone supports html_animation', () => {
    expect(htmlAnimationEnabled({ level: 'heavy', capabilities: { effects: ['html_animation'] } })).toBe(true);
    expect(
      htmlAnimationEnabled({
        level: 'heavy',
        switches: { html_animations: true },
        capabilities: { effects: ['i_scale_pop', 'html_animation'] },
      })
    ).toBe(true);
  });

  it('disables HTML animations for Basic and Standard even when switch and capability are on', () => {
    expect(
      htmlAnimationEnabled({ level: 'basic', switches: { html_animations: true }, capabilities: { effects: ['html_animation'] } })
    ).toBe(false);
    expect(
      htmlAnimationEnabled({ level: 'standard', switches: { html_animations: true }, capabilities: { effects: ['html_animation'] } })
    ).toBe(false);
  });

  it('disables HTML animations when the kill switch is false', () => {
    expect(
      htmlAnimationEnabled({ level: 'heavy', switches: { html_animations: false }, capabilities: { effects: ['html_animation'] } })
    ).toBe(false);
  });

  it('disables HTML animations when capabilities.effects is absent, null, empty, or lacks html_animation', () => {
    expect(htmlAnimationEnabled({ level: 'heavy' })).toBe(false);
    expect(htmlAnimationEnabled({ level: 'heavy', capabilities: null })).toBe(false);
    expect(htmlAnimationEnabled({ level: 'heavy', capabilities: { effects: null } })).toBe(false);
    expect(htmlAnimationEnabled({ level: 'heavy', capabilities: { effects: [] } })).toBe(false);
    expect(htmlAnimationEnabled({ level: 'heavy', capabilities: { effects: ['i_scale_pop'] } })).toBe(false);
  });
});

describe('ai.video-editing flow v2: stage names', () => {
  it('every stage that answers a phone task is a stage the phone posts to', () => {
    for (const stage of Object.values(PHONE_TASK_RESULT)) {
      expect(PHONE_STAGES).toContain(stage);
    }
    expect(PHONE_STAGES).toContain('render-report');
  });

  it('includes plan_html_animation_decision before plan_text and plan_html_animations after plan_effects', () => {
    expect(SERVER_STAGES).toContain('plan_html_animation_decision');
    expect(SERVER_STAGES.indexOf('plan_html_animation_decision')).toBe(SERVER_STAGES.indexOf('plan_text') - 1);
    expect(SERVER_STAGES).toContain('plan_html_animations');
    expect(SERVER_STAGES.indexOf('plan_html_animations')).toBe(SERVER_STAGES.indexOf('plan_effects') + 1);
  });
});
