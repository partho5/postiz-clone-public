import { IsDateString, IsOptional, IsString, MaxLength } from 'class-validator';

// AI cost ledger (TCL-04): the query of `GET /admin/ai-costs`. `from` and `to` are days (YYYY-MM-DD, the whole day of
// each); `userId` or `organizationId`, when given, narrows every number of the page to that user or account.
export class AiCostsQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  userId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  organizationId?: string;
}
