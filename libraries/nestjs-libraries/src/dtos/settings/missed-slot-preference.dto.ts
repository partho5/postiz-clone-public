import { IsBoolean } from 'class-validator';

export class MissedSlotPreferenceDto {
  @IsBoolean()
  missedSlotOn: boolean;
}
