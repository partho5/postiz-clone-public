// Content plan: the prompt list the generator reads. Pure, needs no database.
import {
  ANGLE_HINTS,
  PLANNER_MODEL,
  PLANNER_PROMPTS,
  PLANNER_RULES,
  PlannerPromptKey,
  VIDEO_SCRIPT_RULES,
} from './index';

const KEYS: PlannerPromptKey[] = [
  'planner.frame.setup',
  'planner.frame.proposal',
  'planner.frame.roadmap',
  'planner.frame.outline',
  'planner.frame.week',
  'planner.frame.day',
  'planner.frame.instant',
  'planner.frame.video_set_round',
  'planner.frame.video_set_free_round',
  'planner.frame.video_set',
];

describe('content plan prompts', () => {
  it('has a non-empty body and a valid effort for every prompt key', () => {
    expect(Object.keys(PLANNER_PROMPTS).sort()).toEqual([...KEYS].sort());
    for (const key of KEYS) {
      expect(PLANNER_PROMPTS[key].body.trim().length).toBeGreaterThan(0);
      expect(['minimal', 'low', 'medium', 'high']).toContain(
        PLANNER_PROMPTS[key].effort
      );
    }
  });

  it('runs question rounds on low, planning calls on medium and script-writing calls on high effort', () => {
    const rounds: PlannerPromptKey[] = [
      'planner.frame.setup',
      'planner.frame.video_set_round',
      'planner.frame.video_set_free_round',
    ];
    const scripts: PlannerPromptKey[] = [
      'planner.frame.week',
      'planner.frame.day',
      'planner.frame.instant',
      'planner.frame.video_set',
    ];
    for (const key of rounds) {
      expect(PLANNER_PROMPTS[key].effort).toBe('low');
    }
    for (const key of scripts) {
      expect(PLANNER_PROMPTS[key].effort).toBe('high');
    }
    for (const key of KEYS.filter((k) => !rounds.includes(k) && !scripts.includes(k))) {
      expect(PLANNER_PROMPTS[key].effort).toBe('medium');
    }
  });

  it('asks the video set writer for the slide count and the round frame for the owner\'s instructions', () => {
    expect(PLANNER_PROMPTS['planner.frame.video_set'].body).toContain('slideCount');
    expect(PLANNER_PROMPTS['planner.frame.video_set'].body).toContain('originalIdea');
    expect(PLANNER_PROMPTS['planner.frame.video_set'].body).toContain('clarifications');
    expect(PLANNER_PROMPTS['planner.frame.video_set'].body).toContain('userEditedBrief');
    expect(PLANNER_PROMPTS['planner.frame.video_set'].body).toContain('fromUserText');
    expect(PLANNER_PROMPTS['planner.frame.instant'].body).toContain('`idea`');
    expect(PLANNER_PROMPTS['planner.frame.instant'].body).not.toContain('originalIdea');
    expect(PLANNER_PROMPTS['planner.frame.video_set_round'].body).toContain(
      'Keep the owner\'s instructions for how the video is built'
    );
  });

  it('asks the video set without a weekly plan for one round of questions that keep the owner\'s instructions', () => {
    const body = PLANNER_PROMPTS['planner.frame.video_set_free_round'].body;
    expect(body).toContain('This is the only round');
    expect(body).toContain('Always ask questions');
    expect(body).toContain('Keep every instruction the person wrote');
    expect(body).toContain('`readyForPlan` is always true');
  });

  it('adds the angle hints to the outline, week and day frames only', () => {
    for (const key of KEYS) {
      expect(PLANNER_PROMPTS[key].body.includes(ANGLE_HINTS)).toBe(
        ['planner.frame.outline', 'planner.frame.week', 'planner.frame.day'].includes(key)
      );
    }
  });

  it('uses the Muse Spark 1.3 model and has the trust rules', () => {
    expect(PLANNER_MODEL).toBe('muse-spark-1.3');
    expect(PLANNER_RULES).toContain('Trust rules:');
  });

  it('shares the exact VIDEO_SCRIPT_RULES constant across instant, video_set and week frames', () => {
    for (const key of ['planner.frame.instant', 'planner.frame.video_set', 'planner.frame.week'] as const) {
      const body = PLANNER_PROMPTS[key].body;
      expect(body).toContain(VIDEO_SCRIPT_RULES);
      expect(body).toContain(
        'One natural spoken conversation split across cues. Each beat picks up the previous thought and gives a reason to hear the next.'
      );
      expect(body).toContain('maxWords');
      expect(body).toContain('maxWordsPerBeat');
      expect(body).not.toContain('targetWords');
    }
  });
});
