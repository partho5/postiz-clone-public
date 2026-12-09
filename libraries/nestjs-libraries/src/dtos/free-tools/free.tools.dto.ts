// Free tools (R19, R20): the query and bodies of GET /free-tools, POST /free-tools/use and /release.
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { FREE_TOOL_KEYS, FreeToolKey } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';

// The query of GET /free-tools: the phone that asks.
export class FreeToolsQueryDto {
  @IsUUID()
  deviceId: string;
}

// The body of POST /free-tools/release: the recording the post-recording Undo discarded.
export class FreeToolsReleaseDto extends FreeToolsQueryDto {
  // The recording's file name without extension, e.g. `09-23-55-AM-2026-12-06-Face`
  @IsString()
  @MaxLength(200)
  @Matches(/^[^/\\]+$/)
  recordingKey: string;
}

// The body of POST /free-tools/use: the tools one recording used.
export class FreeToolsUseDto extends FreeToolsReleaseDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(FREE_TOOL_KEYS.length)
  @IsIn(FREE_TOOL_KEYS, { each: true })
  tools: FreeToolKey[];
}
