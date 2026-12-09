import { HttpException, Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { ApplicationFailure } from '@temporalio/activity';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { VideoDto } from '@gitroom/nestjs-libraries/dtos/videos/video.dto';

@Injectable()
@Activity()
export class VideoActivity {
  constructor(
    private _mediaService: MediaService,
    private _organizationService: OrganizationService
  ) {}

  @ActivityMethod()
  async generateVideo(organizationId: string, body: VideoDto) {
    // the video's type decides whether the workspace may use it, so the workspace is loaded whole
    const org = await this._organizationService.getOrgByIdWithSubscription(
      organizationId
    );
    if (!org) {
      throw new Error('Organization not found');
    }

    try {
      return await this._mediaService.generateVideo(org, body);
    } catch (err) {
      // only the message survives the workflow failure; a switched-off generator is not retried
      if (err instanceof HttpException && err.getStatus() === 403) {
        throw ApplicationFailure.nonRetryable(
          err.message,
          'feature_unavailable',
          err.getResponse()
        );
      }
      throw err;
    }
  }
}
