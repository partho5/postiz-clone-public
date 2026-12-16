// Schedule Plan: the workspace's weekly posting rhythm. Every scheduled post (web, phone, autopost) takes the next free
// time of it; without one, the channels' own posting times are used as before.
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

// The most posting times one day holds (not shown to the user).
export const SCHEDULE_PLAN_MAX_TIMES = 24;
// A day is 0 (Sunday) to 6 (Saturday), as Date.getDay() counts them.
export const SCHEDULE_PLAN_DAYS = [0, 1, 2, 3, 4, 5, 6] as const;
// A time is minutes after local midnight.
export const SCHEDULE_PLAN_LAST_MINUTE = 24 * 60 - 1;

// One day of the plan and its posting times, ascending.
export interface SchedulePlanDay {
  day: number;
  times: number[];
}
// The plan as stored: only the days that have times, ascending.
export interface SchedulePlan {
  days: SchedulePlanDay[];
}
// What `GET /schedule-plan` answers: the plan (null when none is set), the time zone its times are in, how many posts
// a day the account's plan allows (0: posting is not included) and whether this user may change it.
export interface SchedulePlanView {
  plan: SchedulePlan | null;
  timezone: string;
  postsPerDay: number;
  canEdit: boolean;
}

export class SchedulePlanDayDto {
  @IsInt()
  @Min(0)
  @Max(6)
  day: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SCHEDULE_PLAN_MAX_TIMES)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(SCHEDULE_PLAN_LAST_MINUTE, { each: true })
  times: number[];
}

// The body of `PUT /schedule-plan`: the days with their times; no day clears the plan.
export class SchedulePlanDto {
  @IsArray()
  @ArrayMaxSize(SCHEDULE_PLAN_DAYS.length)
  @ValidateNested({ each: true })
  @Type(() => SchedulePlanDayDto)
  days: SchedulePlanDayDto[];
}
