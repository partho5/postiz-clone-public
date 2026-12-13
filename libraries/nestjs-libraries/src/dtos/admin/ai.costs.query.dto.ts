import { IsDateString, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

// The query of the super admin's AI costs page. `from` and `to` are exact instants (the page sends the start and the
// end of the chosen days in the owner's time zone); with neither, the jobs table covers all time. `userId` or
// `organizationId`, when given, narrows the page to that user or account.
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

// The query of the jobs table: runs or caption jobs, which status, which order, and where the page starts.
export class AiCostsJobsQueryDto extends AiCostsQueryDto {
  @IsOptional()
  @IsIn(['runs', 'captions'])
  kind?: 'runs' | 'captions';

  @IsOptional()
  @IsIn(['all', 'finished', 'failed'])
  status?: 'all' | 'finished' | 'failed';

  @IsOptional()
  @IsIn(['newest', 'cost'])
  sort?: 'newest' | 'cost';

  @IsOptional()
  @IsString()
  @MaxLength(64)
  cursor?: string;
}
