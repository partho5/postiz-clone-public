// AI captions (ai.video-captions): the body of POST /public/v1/ai-captions/:id/write-text, which writes the post text of a
// recording whose transcript is kept already.
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  AI_CAPTION_MODES,
  AiCaptionMode,
} from '@gitroom/nestjs-libraries/dtos/ai-captions/ai.captions.create.dto';

// The same choices as a create, for a caption that exists: how the recording will be published, the channels, the
// creator's own words and the phone's settings at the moment of the request.
export class AiCaptionWriteTextDto {
  @IsIn(AI_CAPTION_MODES)
  mode: AiCaptionMode;

  // `manual` only: the channels to write for (live channels of the workspace)
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  integrationIds?: string[];

  // the caption the creator typed (manual publish), plain text; it is published after the AI text
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  userText?: string;

  // the phone's settings (see AiCaptionCreateDto): `false` writes nothing, so the answer is SKIPPED NO_CHANNELS
  @IsOptional()
  @IsBoolean()
  aiCaption?: boolean;

  @IsOptional()
  @IsBoolean()
  autoPublish?: boolean;
}
