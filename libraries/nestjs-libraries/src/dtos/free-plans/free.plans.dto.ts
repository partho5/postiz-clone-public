// Free video plans (set TSF): the query of GET /free-plans.
import { IsUUID } from 'class-validator';

// The phone that asks (the device id of the app, `tracker/DeviceId`).
export class FreePlansQueryDto {
  @IsUUID()
  deviceId: string;
}
