// AI video editing (ai.video-editing): the body of POST /public/v1/ai-edits/:id/render-report, the phone's receipt of one
// render attempt. The fixed fields are codes, ids and numbers, every string limited in charset and length. For diagnosis
// (TSD-07, owner 2026-12-05) it may also carry `applied`, what the phone really drew per ratio and in the sound mix (an
// object, checked only as one: the phone cleans every string in it first), and `failures`, its failed media steps with
// the command (file names only), the log tail and the exception. Every list is capped.
import {
  ArrayMaxSize,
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
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

// The ratios the phone renders, 9:16 first, 16:9 last.
export const RENDER_RATIOS = ['9:16', '4:5', '1:1', '16:9'];

// The warnings the phone's painters reported when this list was written (`property_not_drawn`: a look property the painter could not draw, so the overlay
// fell back to the plain look; `text_wrapped`: the text was broken into two lines; `layer_clipped`: a shadow, glow or tilt
// reached the safe-rectangle edge). Each carries the plan item id only. Since TSD-07 any code shaped as a code is accepted
// (the phone's applied record adds `face_not_in_frame`, `no_geometry`, `not_drawn`...): this list only names the known ones.
export const RENDER_WARNING_CODES = [
  'overlay_skipped_no_room',
  'text_shrunk',
  'asset_missing',
  'caption_row_overflow',
  'property_not_drawn',
  'text_wrapped',
  'layer_clipped',
];

// Most warnings one receipt may carry (the phone's RenderNotes.MAX_NOTES).
export const RENDER_MAX_WARNINGS = 1000;

// Most failed media steps one receipt may carry, and the longest each of their texts may be (the phone's FailureRecord caps).
export const RENDER_MAX_FAILURES = 200;
export const RENDER_FAILURE_MAX_COMMAND = 4000;
export const RENDER_FAILURE_MAX_LOG_TAIL = 16000;
export const RENDER_FAILURE_MAX_MESSAGE = 2000;

// Most post-render checks one receipt may carry (the phone's check-sound, audio lag and check-cuts results).
export const RENDER_MAX_CHECKS = 60;

// An id or a code: letters, digits and `. _ : -`.
const CODE = /^[A-Za-z0-9._:-]{1,64}$/;

// What a device model may look like: letters, digits, spaces and `. _ + -`.
const DEVICE = /^[A-Za-z0-9._+ -]{1,64}$/;

// An app version: letters, digits and `. _ + -`.
const VERSION = /^[A-Za-z0-9._+-]{1,32}$/;

// One output the phone rendered (or failed to): its ratio, whether it worked and, when it did not, a code.
export class AiEditRenderOutputDto {
  @IsIn(RENDER_RATIOS)
  ratio: '9:16' | '4:5' | '1:1' | '16:9';

  @IsBoolean()
  ok: boolean;

  @IsOptional()
  @IsString()
  @Matches(CODE)
  error_code?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(86400000)
  duration_ms?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  bytes?: number;
}

// One thing the painters did not draw as planned: the code and the plan item it concerns.
export class AiEditRenderWarningDto {
  @IsString()
  @Matches(CODE)
  code: string;

  @IsOptional()
  @IsString()
  @Matches(CODE)
  item_id?: string;
}

// One post-render check the phone ran on the rendered files: its code, the ratio it ran on (per-file checks run once per
// selected ratio), whether it passed and the number it measured. Codes and numbers only.
export class AiEditPostRenderCheckDto {
  @IsString()
  @MaxLength(64)
  @Matches(CODE)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(8)
  @Matches(CODE)
  ratio?: string;

  @IsBoolean()
  ok: boolean;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  value?: number;
}

// One failed media step of the phone (an ffmpeg run, a MediaCodec decode or encode): the step and our code, and, when known,
// the return code, the command with every path cut to its file name, the end of the tool's log, the exception class and
// its message (with its first cause), the ratio it rendered and when it failed.
export class AiEditRenderFailureDto {
  @IsString()
  @Matches(CODE)
  step: string;

  @IsString()
  @Matches(CODE)
  code: string;

  @IsOptional()
  @IsInt()
  @Min(-2147483648)
  @Max(2147483647)
  rc?: number;

  @IsOptional()
  @IsString()
  @MaxLength(RENDER_FAILURE_MAX_COMMAND)
  command?: string;

  @IsOptional()
  @IsString()
  @MaxLength(RENDER_FAILURE_MAX_LOG_TAIL)
  log_tail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(RENDER_FAILURE_MAX_MESSAGE)
  exception?: string;

  @IsOptional()
  @IsString()
  @MaxLength(RENDER_FAILURE_MAX_MESSAGE)
  message?: string;

  @IsOptional()
  @IsString()
  @Matches(CODE)
  ratio?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  at_ms?: number;
}

// The phone's post-render checks as one summary. Stored with the receipt only: a failed check never fails, refunds or
// changes the status of the edit.
export class AiEditPostRenderChecksDto {
  @IsBoolean()
  ok: boolean;

  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  failed: number;

  @IsDefined()
  @IsArray()
  @ArrayMaxSize(RENDER_MAX_CHECKS)
  @Type(() => AiEditPostRenderCheckDto)
  @ValidateNested({ each: true })
  checks: AiEditPostRenderCheckDto[];
}

// The receipt of one render attempt of the plan the phone was served.
export class AiVideoEditRenderReportDto {
  // one value per attempt: a second receipt with the same one is ignored
  @IsString()
  @Matches(CODE)
  attemptId: string;

  // the sha256 (hex) of the body the phone was served
  @IsString()
  @Matches(/^[A-Fa-f0-9]{64}$/)
  served_sha256: string;

  @IsBoolean()
  parse_ok: boolean;

  @IsString()
  @Matches(VERSION)
  app_version: string;

  @IsString()
  @MaxLength(64)
  @Matches(DEVICE)
  device: string;

  @IsDefined()
  @IsArray()
  @ArrayMaxSize(RENDER_RATIOS.length)
  @Type(() => AiEditRenderOutputDto)
  @ValidateNested({ each: true })
  outputs: AiEditRenderOutputDto[];

  @IsDefined()
  @IsArray()
  @ArrayMaxSize(RENDER_MAX_WARNINGS)
  @Type(() => AiEditRenderWarningDto)
  @ValidateNested({ each: true })
  warnings: AiEditRenderWarningDto[];

  // sent by the app from card TA2-13 on; an older app does not send it
  @IsOptional()
  @ValidateNested()
  @Type(() => AiEditPostRenderChecksDto)
  post_render_checks?: AiEditPostRenderChecksDto;

  // what the phone applied (app card TAD-02): `{ ratios: { "9:16": {...} }, sound: {...} }`; kept whole, checked only as an
  // object (its size is bounded by the route's 8 MB body limit). An older app does not send it.
  @IsOptional()
  @IsObject()
  applied?: Record<string, unknown>;

  // the failed media steps (app card TAD-03); an older app does not send it
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(RENDER_MAX_FAILURES)
  @Type(() => AiEditRenderFailureDto)
  @ValidateNested({ each: true })
  failures?: AiEditRenderFailureDto[];
}
