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
import { AiCostsQueryDto } from '@gitroom/nestjs-libraries/dtos/admin/ai.costs.query.dto';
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

  // AI cost ledger (TCL-04): what AI spend costs, per video above all, for the dates (default: this month), for
  // everyone or for one user or account.
  @Get('/ai-costs')
  async getAiCosts(
    @GetUserFromRequest() user: User,
    @Query() query: AiCostsQueryDto
  ) {
    this.assertSuperAdmin(user);
    const fromDate = query.from ? dayjs(query.from) : dayjs().startOf('month');
    const toDate = query.to ? dayjs(query.to) : dayjs();
    return this._aiCostReportService.report({
      from: fromDate.startOf('day').toDate(),
      to: toDate.endOf('day').toDate(),
      userId: query.userId || undefined,
      organizationId: query.organizationId || undefined,
    });
  }

  // One video's AI calls, its caption job and its edit together; `id` is a caption id or an edit id.
  @Get('/ai-costs/videos/:id')
  async getAiCostVideo(
    @GetUserFromRequest() user: User,
    @Param('id') id: string
  ) {
    this.assertSuperAdmin(user);
    return this._aiCostReportService.video(id);
  }
}
