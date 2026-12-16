// Schedule Plan: the web routes of a workspace's weekly posting rhythm (the Schedule Plan tab of the plan page).
import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { CheckPolicies } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import { AuthorizationActions, Sections } from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { SchedulePlanService } from '@gitroom/nestjs-libraries/database/prisma/schedule-plan/schedule.plan.service';
import type { PlanOrganization } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.service';
import {
  SchedulePlanDto,
  SchedulePlanView,
} from '@gitroom/nestjs-libraries/dtos/schedule-plan/schedule.plan.dto';

// The `/schedule-plan` endpoints: read the plan, and save it (admins only; no day clears it).
@ApiTags('Schedule plan')
@Controller('/schedule-plan')
export class SchedulePlanController {
  constructor(private _schedulePlanService: SchedulePlanService) {}

  @Get('/')
  view(@GetOrgFromRequest() org: PlanOrganization): Promise<SchedulePlanView> {
    return this._schedulePlanService.view(org);
  }

  @Put('/')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  save(
    @GetOrgFromRequest() org: PlanOrganization,
    @Body() body: SchedulePlanDto
  ): Promise<SchedulePlanView> {
    return this._schedulePlanService.save(org, body);
  }
}
