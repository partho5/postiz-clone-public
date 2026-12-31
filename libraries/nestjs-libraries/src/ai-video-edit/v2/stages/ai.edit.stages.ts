// AI edit flow v2 (guide S6, V7): the names of the hand-overs between the phone and the server, shared by the routes,
// the stage storage and the workflow (so none of them spells a stage twice).

// The routes the phone posts to, one stage each (`/public/v1/ai-edits/:id/<stage>`); `mix-check` is not built (Q24 = b).
// `render-report` is the existing route: for an edit of flow v2 it also tells the workflow that the render is over.
export const PHONE_STAGES = [
  'clef-windows',
  'pause-labels',
  'plan-request',
  'broll-results',
  'icon-checks',
  'picture-measures',
  'gate-results',
  'sound-request',
  'music-openings',
  'render-report',
] as const;
export type PhoneStage = (typeof PHONE_STAGES)[number];

// The rows the server writes for the poll answer: `progress` {stage}, `phone_task` {kind, items} (its task id is the
// row's `taskId`), `words`, `plan`, `sound` and `error` {code}; and `clef_profile`, the profile in SRC seconds kept with the
// job for the plan steps (the poll does not answer it); `plan_inputs`, the trimmed words and event log and the mapped Clef profile of the
// plan request (guide Steps 8-10, kept for the plan steps, not answered either); `plan_broll`, the B-roll choices, the clips the phone cut and the Pexels ids used (guide Steps 13-14, kept for the plan, not answered either); `plan_text`, `plan_effects` and `plan_variation`, the decisions of the text, effects and variation calls (guide Steps 11, 12, 15, kept for the plan, not answered either); `plan_html_animations`, the generated HTML canvas animations kept for the build (not answered either); `plan_pictures`, the pictures found for the plan (cache or pick, or none), the phone's measures of their assets (guide Steps 17-19, kept for the plan, not answered either); `sound_picks`, the sound effects picked and the music candidates in the order the phone checks them (guide Steps 30-31, kept until the phone's openings come, not answered either); and `model_answer` (task id = the prompt's sha256[:16], answer {text}), a model's
// answer kept per job so the same prompt is never asked twice (sim: cuts.py:ask, guide V6; the poll does not answer it either).
export const SERVER_STAGES = ['progress', 'phone_task', 'words', 'plan', 'sound', 'error', 'clef_profile', 'plan_inputs', 'plan_html_animation_decision', 'plan_text', 'plan_effects', 'plan_html_animations', 'plan_broll', 'plan_variation', 'plan_pictures', 'plan_build', 'sound_picks', 'model_answer'] as const;
export type ServerStage = (typeof SERVER_STAGES)[number];

// The model of every v2 text call (guide V4, sim: common.py MODELS["haiku"]): Claude Haiku 5.5 at high effort.
export const AI_EDIT_V2_LLM = { model: 'claude-haiku-5-5', effort: 'high' } as const;

// What the phone is asked to do, and the stage that answers it.
export const PHONE_TASK_RESULT = {
  cut_broll: 'broll-results',
  check_icons: 'icon-checks',
  measure_pictures: 'picture-measures',
  measure_openings: 'music-openings',
} as const;
export type PhoneTaskKind = keyof typeof PHONE_TASK_RESULT;

// The signal a phone hand-over sends to the edit's workflow: one argument `{ stage, taskId }` (the stored request is
// read by the workflow, not carried by the signal).
export const AI_EDIT_STAGE_SIGNAL = 'aiEditStage';
export interface AiEditStageSignal {
  stage: PhoneStage;
  taskId: string;
}

// The step names of the poll answer's `stage` (guide S6, S7): where the workflow stands. `clef_profile` is the one the guide
// names; the others follow the order of S7.
export const AI_EDIT_PROGRESS = ['transcribe', 'clef_profile', 'plan', 'broll', 'pictures', 'build', 'render', 'sound'] as const;
export type AiEditProgress = (typeof AI_EDIT_PROGRESS)[number];

// What the workflow of flow v2 starts with: the edit, its level and the request's switches (guide S9).
export interface AiEditFlowInput {
  editId: string;
  level: string;
  switches?: { [name: string]: boolean | string[] | undefined };
}

// Which optional parts the edit has (guide S8, S9, Q2): Clef only above Basic and with `clef_profile` on, pictures only above
// Basic and with `pictures` on, B-roll only at Heavy and with `apply_broll` on. A switch that is absent keeps the sim's default (on).
export const flowOf = ({ level, switches }: Pick<AiEditFlowInput, 'level' | 'switches'>) => ({
  clef: level !== 'basic' && switches?.clef_profile !== false,
  pictures: level !== 'basic' && switches?.pictures !== false,
  broll: level === 'heavy' && switches?.apply_broll !== false,
});

// Which sounds the edit has (guide S8, S9, Q25): sound effects only above Basic and with `sound_effects` on (the switch, and the request's
// `options.sound_effects` of today's phones); the music bed with `music_bed` on at every level. K1 (the Clef tags of the sound files) follows
// the Clef rule of `flowOf`: Basic runs without Clef (Q2), as the sim's CLEF=0. A switch that is absent keeps the sim's default (on).
export const soundFlowOf = ({ level, switches, options }: Pick<AiEditFlowInput, 'level' | 'switches'> & { options?: { sound_effects?: boolean } }) => ({
  effects: level !== 'basic' && switches?.sound_effects !== false && options?.sound_effects !== false,
  music: switches?.music_bed !== false,
  clefTags: flowOf({ level, switches }).clef,
});

// Whether HTML canvas animations are enabled for this edit: Heavy only, switch not turned off (absent keeps the default, on),
// and only when the phone declares `html_animation` in `capabilities.effects` (older apps reject unknown effects).
export const htmlAnimationEnabled = ({
  level,
  switches,
  capabilities,
}: Pick<AiEditFlowInput, 'level' | 'switches'> & { capabilities?: { effects?: readonly string[] | null } | null }): boolean =>
  level === 'heavy' &&
  switches?.html_animations !== false &&
  capabilities?.effects?.includes('html_animation') === true;
