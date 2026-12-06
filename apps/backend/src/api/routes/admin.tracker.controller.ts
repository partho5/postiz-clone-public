// Activity tracker (api.activity-tracker): /admin/tracker, the super admin's read API for the Activity tab (overview, devices, activity log),
// the video timeline of one user or phone, and the log per person (TSD-09: the people, the log of one, one stored payload).
// Session auth like every /admin route. Every handler answers 403 to anyone who is not a super admin.
import { Controller, Get, HttpException, Param, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { User } from '@prisma/client';
import { Response } from 'express';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { TrackerService } from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.service';
import { TrackerTimelineService } from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.timeline.service';
import { TrackerPeopleService } from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.people.service';

@ApiTags('Admin')
@Controller('/admin/tracker')
export class AdminTrackerController {
  // Receives the services that read the tracker tables, build the video timeline and the log per person.
  constructor(
    private _trackerService: TrackerService,
    private _trackerTimelineService: TrackerTimelineService,
    private _trackerPeopleService: TrackerPeopleService
  ) {}

  // The overview of the last `days` days (1 to 90, default 7): totals, top features, drop-off, entry sources and top errors.
  @Get('/overview')
  async overview(
    @GetUserFromRequest() user: User,
    @Query('days') days?: string
  ) {
    if (!user?.isSuperAdmin) {
      throw new HttpException({ msg: 'Unauthorized' }, 403);
    }
    return this._trackerService.overview(days);
  }

  // The devices, newest first, filtered by `q`, `hasErrors` and the `cursor` of the page before.
  @Get('/devices')
  async devices(
    @GetUserFromRequest() user: User,
    @Query('q') q?: string,
    @Query('hasErrors') hasErrors?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string
  ) {
    if (!user?.isSuperAdmin) {
      throw new HttpException({ msg: 'Unauthorized' }, 403);
    }
    return this._trackerService.devices({ q, hasErrors, cursor, limit });
  }

  // The activity log, newest first: every device, or one device with `deviceId`. `cursor` continues after a row, `at` starts at one.
  @Get('/feed')
  async feed(
    @GetUserFromRequest() user: User,
    @Query('deviceId') deviceId?: string,
    @Query('cursor') cursor?: string,
    @Query('at') at?: string,
    @Query('limit') limit?: string
  ) {
    if (!user?.isSuperAdmin) {
      throw new HttpException({ msg: 'Unauthorized' }, 403);
    }
    return this._trackerService.feed({ deviceId, cursor, at, limit });
  }

  // One full activity by its id, for the error detail panel.
  @Get('/activity/:id')
  async activity(@GetUserFromRequest() user: User, @Param('id') id: string) {
    if (!user?.isSuperAdmin) {
      throw new HttpException({ msg: 'Unauthorized' }, 403);
    }
    return this._trackerService.activity(id);
  }

  // The video timeline of one user (`userId` or `email`) or anonymous phone (`deviceId`), its phone activities by the
  // person rule, between `from` and `to` (default the last 7 days, at most 365), optionally of one `video` (a recording,
  // an edit id or a caption id): text by default, data with `format=json`.
  @Get('/timeline')
  async timeline(
    @GetUserFromRequest() user: User,
    @Res({ passthrough: true }) response: Response,
    @Query('userId') userId?: string,
    @Query('email') email?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('video') video?: string,
    @Query('format') format?: string,
    @Query('deviceId') deviceId?: string
  ) {
    if (!user?.isSuperAdmin) {
      throw new HttpException({ msg: 'Unauthorized' }, 403);
    }
    const query = { userId, email, deviceId, from, to, video };
    if (format === 'json') {
      return this._trackerTimelineService.timelineJson(query);
    }
    response.type('text/plain; charset=utf-8');
    return this._trackerTimelineService.timeline(query);
  }

  // The people (signed-in users by user id, anonymous phones by device id), newest last seen first or by `sort`
  // (last_seen | errors | edits), filtered by `q` (a user id, a device id or an email), `limit` (at most 100) a page.
  @Get('/people')
  async people(
    @GetUserFromRequest() user: User,
    @Query('q') q?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Query('sort') sort?: string
  ) {
    if (!user?.isSuperAdmin) {
      throw new HttpException({ msg: 'Unauthorized' }, 403);
    }
    return this._trackerPeopleService.people({ q, cursor, limit, sort });
  }

  // The whole log of one person (`id`: a user id or a device id) between `from` and `to`, newest page first, at most
  // 500 lines a page; a stored payload over 256 KB comes as a reference to fetch from `/people/:id/data`.
  @Get('/people/:id/log')
  async personLog(
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string
  ) {
    if (!user?.isSuperAdmin) {
      throw new HttpException({ msg: 'Unauthorized' }, 403);
    }
    return this._trackerPeopleService.log(id, { from, to, cursor, limit });
  }

  // One stored payload of a person's log, whole: `edit` with `seq` (a trace row), with `stage` and `task` (a hand-over
  // or stage row), or alone (the edit), or `caption`.
  @Get('/people/:id/data')
  async personData(
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Query('edit') edit?: string,
    @Query('seq') seq?: string,
    @Query('stage') stage?: string,
    @Query('task') task?: string,
    @Query('caption') caption?: string
  ) {
    if (!user?.isSuperAdmin) {
      throw new HttpException({ msg: 'Unauthorized' }, 403);
    }
    return this._trackerPeopleService.data(id, { edit, seq, stage, task, caption });
  }
}
