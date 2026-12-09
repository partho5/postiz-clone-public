// Publishing is no longer charged (the daily post limit is checked when a post is saved). The methods stay, empty,
// because publish workflows v1.1.3 and v1.1.4 are frozen and still call them; once none of them runs, this file goes.
import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';

@Injectable()
@Activity()
export class PublishChargingActivity {
  @ActivityMethod()
  async reservePublish(
    organizationId: string,
    postId: string,
    integrationId: string,
    occurrence: number
  ) {}

  @ActivityMethod()
  async commitPublish(postId: string, integrationId: string, occurrence: number) {}

  @ActivityMethod()
  async releasePublish(
    postId: string,
    integrationId: string,
    occurrence: number
  ) {}
}
