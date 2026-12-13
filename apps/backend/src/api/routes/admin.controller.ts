import {
  Controller,
  Get,
  HttpException,
  Param,
  Query,
} from '@nestjs/common';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { User } from '@prisma/client';
import { ApiTags } from '@nestjs/swagger';
import { ErrorsService } from '@gitroom/nestjs-libraries/database/prisma/errors/errors.service';
import { AdminStatsService } from '@gitroom/nestjs-libraries/database/prisma/admin-stats/admin-stats.service';
import { AiCostReportService } from '@gitroom/nestjs-libraries/database/prisma/ai-costs/ai.cost.report.service';
import { AiCostsJobsQueryDto, AiCostsQueryDto } from '@gitroom/nestjs-libraries/dtos/admin/ai.costs.query.dto';
import dayjs from 'dayjs';

@ApiTags('Admin')
@Controller('/admin')
export class AdminController {
  constructor(
    private _errorsService: ErrorsService,
    private _adminStatsService: AdminStatsService,
    private _aiCostReportService: AiCostReportService
  ) {}

  private assertSuperAdmin(user: User) {
    if (!user?.isSuperAdmin) {
      throw new HttpException('Unauthorized', 400);
    }
  }

  @Get('/errors')
  async listErrors(
    @GetUserFromRequest() user: User,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('platform') platform?: string,
    @Query('email') email?: string,
    @Query('unknownFirst') unknownFirst?: string
  ) {
    this.assertSuperAdmin(user);
    return this._errorsService.listErrors({
      page: page ? parseInt(page, 10) : 0,
      limit: limit ? parseInt(limit, 10) : 20,
      platform: platform || undefined,
      email: email || undefined,
      unknownFirst: unknownFirst === 'true' || unknownFirst === '1',
    });
  }

  @Get('/errors/platforms')
  async listPlatforms(@GetUserFromRequest() user: User) {
    this.assertSuperAdmin(user);
    return this._errorsService.listPlatforms();
  }

  @Get('/stats')
  async getStats(
    @GetUserFromRequest() user: User,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('unknownOnly') unknownOnly?: string
  ) {
    this.assertSuperAdmin(user);

    const fromDate = from ? dayjs(from) : dayjs().subtract(30, 'day');
    const toDate = to ? dayjs(to) : dayjs();

    return this._adminStatsService.getStats({
      from: fromDate.startOf('day').toDate(),
      to: toDate.endOf('day').toDate(),
      unknownOnly: unknownOnly === 'true' || unknownOnly === '1',
    });
  }

  // AI costs page: the header cards, the users table and the money not tied to a video, for the dates (default: the
  // last 30 days). `from` and `to` are exact instants; the page sends the start and the end of the owner's days.
  @Get('/ai-costs')
  async getAiCosts(
    @GetUserFromRequest() user: User,
    @Query() query: AiCostsQueryDto
  ) {
    this.assertSuperAdmin(user);
    return this._aiCostReportService.summary({
      from: query.from ? new Date(query.from) : dayjs().subtract(30, 'day').toDate(),
      to: query.to ? new Date(query.to) : new Date(),
      userId: query.userId || undefined,
      organizationId: query.organizationId || undefined,
    });
  }

  // AI costs page: one page of the jobs table (edit runs or caption jobs, each with its own cost). With no dates it
  // covers all time (a user's panel).
  @Get('/ai-costs/jobs')
  async getAiCostJobs(
    @GetUserFromRequest() user: User,
    @Query() query: AiCostsJobsQueryDto
  ) {
    this.assertSuperAdmin(user);
    return this._aiCostReportService.jobs({
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      userId: query.userId || undefined,
      organizationId: query.organizationId || undefined,
      kind: query.kind,
      status: query.status,
      sort: query.sort,
      cursor: query.cursor || undefined,
    });
  }

  // AI costs page: one video, its caption job and every run made from it, each with its steps; `id` is a run id or a
  // caption id.
  @Get('/ai-costs/videos/:id')
  async getAiCostVideo(
    @GetUserFromRequest() user: User,
    @Param('id') id: string
  ) {
    this.assertSuperAdmin(user);
    return this._aiCostReportService.video(id);
  }

  // AI costs page: one user, all time.
  @Get('/ai-costs/users/:id')
  async getAiCostUser(
    @GetUserFromRequest() user: User,
    @Param('id') id: string
  ) {
    this.assertSuperAdmin(user);
    return this._aiCostReportService.user(id);
  }
}
