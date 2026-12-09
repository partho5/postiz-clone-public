// The query of GET /videos/history: the id of the last entry of the page before.
import { IsOptional, IsUUID } from 'class-validator';

export class VideoHistoryQueryDto {
  @IsOptional()
  @IsUUID()
  cursor?: string;
}
