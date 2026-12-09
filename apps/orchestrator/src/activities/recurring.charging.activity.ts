// Repeats of a post are no longer charged. The methods stay because publish workflow v1.1.4 is frozen and still calls
// them: the next occurrence always answers reserved, so the repeat goes on; once no v1.1.4 workflow runs, this file goes.
import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';

@Injectable()
@Activity()
export class RecurringChargingActivity {
  @ActivityMethod()
  async reserveNextOccurrence(
    organizationId: string,
    postId: string,
    integrationId: string,
    occurrence: number,
    dueAt: string
  ): Promise<{ reserved: boolean }> {
    return { reserved: true };
  }

  @ActivityMethod()
  async clearRecurringFlag(postId: string) {}
}
