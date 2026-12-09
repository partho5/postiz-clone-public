// Free monthly grant: gone (the free plan has no monthly grant, R21). The activity stays, empty, because the
// frozen freeGrantWorkflow of a running orchestrator still calls it every 24 hours; changing the workflow would
// fail its history.
import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';

@Injectable()
@Activity()
export class FreeGrantActivity {
  // Grants nothing.
  @ActivityMethod()
  async runMonthlyGrants() {
    return { checked: 0, granted: 0 };
  }
}
