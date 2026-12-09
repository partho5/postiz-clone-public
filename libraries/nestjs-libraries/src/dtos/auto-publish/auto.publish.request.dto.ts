// Mobile auto-publish (api.mobile-auto-publish): the body of POST /public/v1/auto-publish.
import { plainToInstance, Type } from 'class-transformer';
import {
  IsDefined,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateBy,
  validateSync,
  ValidateNested,
} from 'class-validator';

// The video the app uploaded through POST /public/v1/upload.
export class AutoPublishMediaDto {
  @IsString()
  @IsNotEmpty()
  id: string;

  @IsString()
  @IsNotEmpty()
  path: string;
}

// The ratios the phone may send a file for (the keys of `mediaByRatio`).
export const AUTO_PUBLISH_RATIOS = ['9:16', '4:5', '1:1', 'original'] as const;

// An object whose keys are only AUTO_PUBLISH_RATIOS and whose values are each a valid AutoPublishMediaDto.
const IsMediaByRatio = () =>
  ValidateBy({
    name: 'isMediaByRatio',
    validator: {
      validate: (value: unknown) =>
        !!value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.entries(value).every(
          ([key, media]) =>
            (AUTO_PUBLISH_RATIOS as readonly string[]).includes(key) &&
            !!media &&
            typeof media === 'object' &&
            validateSync(plainToInstance(AutoPublishMediaDto, media)).length ===
              0
        ),
      defaultMessage: () =>
        `mediaByRatio must be an object with only the keys ${AUTO_PUBLISH_RATIOS.join(
          ', '
        )}, each an { id, path } media`,
    },
  });

// The recording to publish and the file name the phone sends (never used as a caption), and the AI caption job
// written for it (ai.video-captions) when there is one.
export class AutoPublishRequestDto {
  @IsDefined()
  @ValidateNested()
  @Type(() => AutoPublishMediaDto)
  media: AutoPublishMediaDto;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title: string;

  // a caption that is not READY (or not the workspace's) changes nothing: the posts go out as without it
  @IsOptional()
  @IsString()
  @MaxLength(100)
  aiCaptionId?: string;

  // the AI edit this recording is (R27): an edit that was paid for posts without using a daily post
  @IsOptional()
  @IsString()
  @MaxLength(100)
  aiEditId?: string;

  // one file per ratio the channels need (TSP-17): each channel posts the file of its provider's ratio; without it
  // the one `media` goes to every channel
  @IsOptional()
  @IsMediaByRatio()
  mediaByRatio?: Partial<
    Record<(typeof AUTO_PUBLISH_RATIOS)[number], AutoPublishMediaDto>
  >;
}
