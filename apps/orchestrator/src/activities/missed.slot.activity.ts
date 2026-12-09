// Missed-slot posting: the activity the 15-minute tick runs. The state lives in the slot claims, so the activity takes
// one object and a field can be added to it without a new activity.
import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { MissedSlotService } from '@gitroom/nestjs-libraries/database/prisma/autopost/missed.slot.service';

@Injectable()
@Activity()
export class MissedSlotActivity {
  constructor(private _missedSlotService: MissedSlotService) {}

  // Writes a post for every brand slot that ended without one (at most one per slot).
  @ActivityMethod()
  async missedSlotTick(_input: Record<string, never>) {
    return this._missedSlotService.tick(new Date());
  }
}
