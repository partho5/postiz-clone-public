// AI video editing (ai.video-editing), flow v2: the bodies of the phone's hand-over routes `POST /public/v1/ai-edits/:id/<stage>`
// (guide S6 items 1-9; `mix-check` is not built, Q24 = b). Ids, numbers and codes only; every list is capped. The routes read
// them with whitelist + forbidNonWhitelisted, so a field that is not named here is a 400.
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

// A task id: letters, digits and `. _ : -`.
const TASK_ID = /^[A-Za-z0-9._:-]{1,64}$/;

// Most windows, pauses, words, clips, pictures, checks and openings one body may carry.
export const AI_EDIT_MAX_CLEF_WINDOWS = 200;
export const AI_EDIT_MAX_PAUSES = 5000;
export const AI_EDIT_MAX_PHANTOMS = 20000;
export const AI_EDIT_MAX_BROLL_CLIPS = 50;
export const AI_EDIT_MAX_PICTURES = 100;
export const AI_EDIT_MAX_ICON_HITS = 50;
export const AI_EDIT_MAX_OPENINGS = 50;
export const AI_EDIT_MAX_GATE_FAILS = 50;

// One 10 s window clip of the source the phone uploaded for Clef (S7 step 1): SRC seconds and the upload's id.
export class AiEditClefWindowDto {
  @IsNumber()
  @Min(0)
  t0_s: number;

  @IsNumber()
  @Min(0)
  t1_s: number;

  @IsString()
  @MaxLength(100)
  @Matches(/\S/)
  upload_id: string;
}

// Round trip B: the Clef window clips.
export class AiEditClefWindowsDto {
  @IsString()
  @Matches(TASK_ID)
  task_id: string;

  @IsNumber()
  @Min(0.001)
  source_duration_s: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(AI_EDIT_MAX_CLEF_WINDOWS)
  @Type(() => AiEditClefWindowDto)
  @ValidateNested({ each: true })
  windows: AiEditClefWindowDto[];
}

// One pause of the recording: its number, kind, the spoken words around it, its edges in SRC ms and its length.
export class AiEditPauseDto {
  @IsInt()
  @Min(0)
  n: number;

  @IsIn(['start', 'pause', 'end'])
  kind: 'start' | 'pause' | 'end';

  // an index into the spoken words, null when there is none (the start has no word before it)
  @ValidateIf((pause: AiEditPauseDto) => pause.before !== null)
  @IsInt()
  @Min(0)
  before: number | null;

  @ValidateIf((pause: AiEditPauseDto) => pause.after !== null)
  @IsInt()
  @Min(0)
  after: number | null;

  @IsInt()
  @Min(0)
  edge0_ms: number;

  @IsInt()
  @Min(0)
  edge1_ms: number;

  @IsInt()
  @Min(0)
  length_ms: number;
}

// Round trip C (answered at once): the phantom words and the pauses.
export class AiEditPauseLabelsDto {
  // indexes into the transcript's words of type word
  @IsArray()
  @ArrayMaxSize(AI_EDIT_MAX_PHANTOMS)
  @IsInt({ each: true })
  @Min(0, { each: true })
  phantom_word_idx: number[];

  @IsArray()
  @ArrayMaxSize(AI_EDIT_MAX_PAUSES)
  @Type(() => AiEditPauseDto)
  @ValidateNested({ each: true })
  pauses: AiEditPauseDto[];
}

// Round trip D: the whole cuts.json (SRC ms; its shape is the sim's, read by the plan code) and, when the phone maps them
// itself, the trimmed words and event log (OUT ms). Q6 (b): the server builds the trimmed inputs, so `trimmed` is absent.
export class AiEditPlanRequestDto {
  @IsDefined()
  @IsObject()
  cuts: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  trimmed?: Record<string, unknown>;
}

// The cut of one B-roll clip: where it starts and how long it takes in the stock clip (s), its speed and whether it loops.
export class AiEditBrollCutDto {
  @IsNumber()
  @Min(0)
  start: number;

  @IsNumber()
  @Min(0)
  take: number;

  @IsNumber()
  @Min(0)
  speed: number;

  @IsBoolean()
  loop: boolean;
}

// One B-roll clip the phone downloaded and cut: `cut` and `cut_ms` when it worked, `why` (a short code) when not.
export class AiEditBrollClipDto {
  @IsString()
  @MaxLength(100)
  @Matches(/\S/)
  chunk: string;

  @IsString()
  @Matches(/^broll_\d{1,4}$/)
  asset_id: string;

  @IsBoolean()
  ok: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  why?: string;

  @ValidateIf((clip: AiEditBrollClipDto) => clip.ok === true)
  @IsDefined()
  @Type(() => AiEditBrollCutDto)
  @ValidateNested()
  cut?: AiEditBrollCutDto;

  @ValidateIf((clip: AiEditBrollClipDto) => clip.ok === true)
  @IsInt()
  @Min(0)
  cut_ms?: number;
}

// Round trip E: the B-roll clips of one `cut_broll` task.
export class AiEditBrollResultsDto {
  @IsString()
  @Matches(TASK_ID)
  task_id: string;

  @IsArray()
  @ArrayMaxSize(AI_EDIT_MAX_BROLL_CLIPS)
  @Type(() => AiEditBrollClipDto)
  @ValidateNested({ each: true })
  clips: AiEditBrollClipDto[];
}

// One icon hit the phone checked: its IconScout uuid and whether the icon shows on a dark background.
export class AiEditIconHitDto {
  @IsString()
  @MaxLength(100)
  @Matches(/\S/)
  uuid: string;

  @IsBoolean()
  visible: boolean;
}

// The hits of one picture's query, in IconScout order.
export class AiEditIconCheckDto {
  @IsString()
  @Matches(TASK_ID)
  picture_id: string;

  @IsString()
  @MaxLength(200)
  query: string;

  @IsArray()
  @ArrayMaxSize(AI_EDIT_MAX_ICON_HITS)
  @Type(() => AiEditIconHitDto)
  @ValidateNested({ each: true })
  hits: AiEditIconHitDto[];
}

// Round trip F (a loop): the checks of one `check_icons` task.
export class AiEditIconChecksDto {
  @IsString()
  @Matches(TASK_ID)
  task_id: string;

  @IsArray()
  @ArrayMaxSize(AI_EDIT_MAX_PICTURES)
  @Type(() => AiEditIconCheckDto)
  @ValidateNested({ each: true })
  checks: AiEditIconCheckDto[];
}

// What the phone measured of an asset's art (`art_of`): the box [x0, y0, x1, y1], the aspect, whether it is a card and why.
export class AiEditArtDto {
  @IsArray()
  @ArrayMinSize(4)
  @ArrayMaxSize(4)
  @IsNumber({}, { each: true })
  bbox: number[];

  @IsNumber()
  @Min(0)
  aspect: number;

  @IsBoolean()
  card: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  card_why?: string;
}

// The trimmed asset the phone made (`trim_asset`): its id ("<uuid>-trim", or the uuid when it was not trimmed), aspect and box.
export class AiEditTrimmedDto {
  @IsString()
  @MaxLength(120)
  @Matches(/\S/)
  asset_id: string;

  @IsNumber()
  @Min(0)
  aspect: number;

  @IsArray()
  @ArrayMinSize(4)
  @ArrayMaxSize(4)
  @IsNumber({}, { each: true })
  bbox: number[];

  @IsBoolean()
  trimmed: boolean;
}

// One picture asset as measured: `ms` for a Lottie, `art` unless the server already had it cached, and the trim.
export class AiEditPictureAssetDto {
  @IsString()
  @MaxLength(100)
  @Matches(/\S/)
  asset_uuid: string;

  @IsBoolean()
  lottie: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  ms?: number;

  @IsOptional()
  @Type(() => AiEditArtDto)
  @ValidateNested()
  art?: AiEditArtDto;

  @IsDefined()
  @Type(() => AiEditTrimmedDto)
  @ValidateNested()
  trimmed: AiEditTrimmedDto;
}

// Round trip G: the measures of one `measure_pictures` task.
export class AiEditPictureMeasuresDto {
  @IsString()
  @Matches(TASK_ID)
  task_id: string;

  @IsArray()
  @ArrayMaxSize(AI_EDIT_MAX_PICTURES)
  @Type(() => AiEditPictureAssetDto)
  @ValidateNested({ each: true })
  assets: AiEditPictureAssetDto[];
}

// Round trip K: the phone's check of the cuts before the render. `go` is "render" when it passed, else "stop" (Q15).
export class AiEditGateResultsDto {
  @IsIn(['check_cuts'])
  gate: 'check_cuts';

  @IsBoolean()
  ok: boolean;

  @IsArray()
  @ArrayMaxSize(AI_EDIT_MAX_GATE_FAILS)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  fails: string[];
}

// Round trip H: the render's length (OUT, ffprobe format duration) and the voice loudness.
export class AiEditSoundRequestDto {
  @IsNumber()
  @Min(0.001)
  duration_s: number;

  @IsNumber()
  @Min(-200)
  @Max(50)
  voice_lufs: number;
}

// One music candidate the phone checked: its file, the nudged start and the loudness deficit at the opening.
export class AiEditOpeningDto {
  @IsString()
  @MaxLength(100)
  @Matches(/\S/)
  file_id: string;

  @IsNumber()
  @Min(0)
  start_s: number;

  @IsNumber()
  deficit_db: number;
}

// One music candidate the phone skipped because downloading or checking it failed (URL-free diagnostics).
export class AiEditSkippedResourceDto {
  @IsString()
  @MaxLength(100)
  @Matches(/\S/)
  file_id: string;

  @IsString()
  @MaxLength(120)
  @Matches(/\S/)
  reason: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(999)
  status?: number;
}

// Round trip I: the openings of one `measure_openings` task, in candidate order.
// `openings` may be empty when every candidate failed to download (see `skipped`).
export class AiEditMusicOpeningsDto {
  @IsString()
  @Matches(TASK_ID)
  task_id: string;

  @IsArray()
  @ArrayMaxSize(AI_EDIT_MAX_OPENINGS)
  @Type(() => AiEditOpeningDto)
  @ValidateNested({ each: true })
  openings: AiEditOpeningDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(AI_EDIT_MAX_OPENINGS)
  @Type(() => AiEditSkippedResourceDto)
  @ValidateNested({ each: true })
  skipped?: AiEditSkippedResourceDto[];
}
