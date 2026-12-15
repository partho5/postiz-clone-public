// Content plan video set without a weekly plan: the session kind of a video the owner makes when the brand has no active
// plan (the phone's instant video). There is no brand voice and no date: the one round of questions asks what a business
// description would have told, the proposal writes the video from the owner's own direction, and the confirmation creates
// nothing on the server (the phone saves the video itself). It registers itself with the kinds the generic session
// service runs.
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ChatTurn } from '@gitroom/nestjs-libraries/muse/muse.chat.service';
import { displayName } from '@gitroom/nestjs-libraries/database/prisma/brands/brands.service';
import { ContentPlanGenerator, PlanAiFailed } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.generator';
import { ContentPlanService } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.service';
import { ContentPlanSessionRepository } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.session.repository';
import {
  PlanSessionForWrite,
  PlanSessionKind,
  PlanSessionKinds,
  SessionProposalDraft,
} from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.session.kind';
import { PlannerPromptKey, VIDEO_SET_FREE_ROUND_FIELD_HINTS } from '@gitroom/nestjs-libraries/database/prisma/content-plan/prompts';
import { BRAND_DEFAULT_LOCALE } from '@gitroom/nestjs-libraries/dtos/brands/brand.profile.schema';
import {
  PlanAnswer,
  PlanVideoSetFreeOptions,
  PlanVideoSetFreeVideo,
  PlanVideoSetFreeView,
  VIDEO_SET_FREE_KIND,
  VideoSetFreeEditsSchema,
  VideoSetFreeOptionsSchema,
} from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

// The stored proposal of a video set without a weekly plan.
interface StoredVideoSetFree {
  videos: PlanVideoSetFreeVideo[];
}

// The session kind `video_set_free`.
@Injectable()
export class VideoSetFreeSessionKind implements PlanSessionKind {
  readonly kind = VIDEO_SET_FREE_KIND;
  readonly roundFrame: PlannerPromptKey = 'planner.frame.video_set_free_round';
  readonly roundHints = VIDEO_SET_FREE_ROUND_FIELD_HINTS;
  // The videos are the owner's own direction written out, so they are charged as an instant idea is (the same action as
  // `video_set`, so a price set on it applies to both).
  readonly proposalAction = 'plan.instant';
  // The brand has no facts to learn from, so the one round asks everything and the next step writes the video.
  readonly singleRound = true;

  // Receives the kinds to register with, the plan service (the parsing and the answers), the storage of the sessions and
  // the writer of the AI calls.
  constructor(
    kinds: PlanSessionKinds,
    private _contentPlanService: ContentPlanService,
    private _sessionRepository: ContentPlanSessionRepository,
    private _contentPlanGenerator: ContentPlanGenerator
  ) {
    kinds.register(this);
  }

  // The kind has no plan: no plan row is read or made for it, and its sessions belong to none.
  async planOf(): Promise<null> {
    return null;
  }

  // The number of videos (1 by default, at most 7). `countSet` remembers that the owner chose the number. A `date` is
  // accepted and dropped: this kind has no date.
  parseOptions(options: unknown): Prisma.InputJsonObject {
    const body = this._contentPlanService.parse(VideoSetFreeOptionsSchema, options);
    const stored: PlanVideoSetFreeOptions = {
      count: body.count ?? 1,
      countSet: body.count !== undefined,
    };
    return { ...stored };
  }

  // Tells the round how many videos the owner asked for, so the AI never asks about it.
  openingOf(options: Prisma.InputJsonObject) {
    const stored = options as unknown as PlanVideoSetFreeOptions;
    return stored.countSet ? { videoCount: stored.count } : {};
  }

  // Writes the videos from what was understood and the answers of the round (a revise from the owner's feedback), with
  // no brand facts, no direction and no date. The length is the default unless the owner's words say another.
  async buildProposal(
    session: PlanSessionForWrite,
    turns: ChatTurn[],
    feedback: string | null
  ): Promise<SessionProposalDraft> {
    if (!session.summary) {
      throw new PlanAiFailed('The session has no summary');
    }
    const options = session.options as unknown as PlanVideoSetFreeOptions;
    const latest = feedback ? null : await this._sessionRepository.latestRound(session.id);
    const answers =
      latest?.answers
        ? this._contentPlanService.resolveAnswers(latest.questions, latest.answers as unknown as PlanAnswer[])
        : [];
    const org = session.organization;
    const written = await this._contentPlanGenerator.writeVideoSet({
      orgId: org.id,
      name: displayName(org.name),
      locale: org.locale ?? BRAND_DEFAULT_LOCALE,
      direction: null,
      facts: null,
      idea: session.summary,
      answers,
      count: options.count,
      countFixed: options.countSet,
      turns,
      feedback,
    });
    const videos: PlanVideoSetFreeVideo[] = written.videos;
    return {
      proposal: { videos } as unknown as Prisma.InputJsonObject,
      userTurn: written.userTurn,
      assistantTurn: written.assistantTurn,
    };
  }

  // Creates nothing: the phone saves the videos itself from the proposal it showed. The only job here is to refuse an
  // edit (there is nothing to edit): 400 INVALID_PLAN. No plan row and no instant idea is read or made.
  async confirm(_session: PlanSessionForWrite, edits: unknown): Promise<void> {
    this._contentPlanService.parse(VideoSetFreeEditsSchema, edits);
  }

  // The videos, each ready for a phone-shaped preview.
  viewOf(proposal: Prisma.JsonValue): PlanVideoSetFreeView {
    return { videos: (proposal as unknown as StoredVideoSetFree).videos };
  }
}
