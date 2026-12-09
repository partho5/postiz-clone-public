// AI charging: the body of POST /ai/quote.
import { IsIn, IsInt, IsOptional, Min, ValidateIf } from 'class-validator';
import {
  AI_EDIT_LEVELS,
  AiEditLevel,
  AiKind,
} from '@gitroom/nestjs-libraries/database/prisma/credits/ai/ai.charging.service';

export class AiQuoteDto {
  @IsIn(['edit'])
  kind: AiKind;

  // edit: seconds of the recording
  @IsOptional()
  @IsInt()
  @Min(1)
  quantity?: number;

  // ai.video-editing: required for an edit, which is priced by its level
  @ValidateIf((o: AiQuoteDto) => o.kind === 'edit' || o.editLevel !== undefined)
  @IsIn(AI_EDIT_LEVELS)
  editLevel?: AiEditLevel;
}
