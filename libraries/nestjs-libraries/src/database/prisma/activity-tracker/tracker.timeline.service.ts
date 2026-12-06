// Activity tracker (api.activity-tracker): the video timeline of one user for the super admin: what the user did on the
// phone and what the server did for each video (script recorded, caption and transcript, AI edit steps, plan delivered,
// render, posts and their links), in time order.
import { HttpException, Injectable } from '@nestjs/common';
import { TrackerRepository } from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.repository';
import { AiCaptionsRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-captions/ai.captions.repository';
import { AiVideoEditsRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edits.repository';
import { ContentPlanRepository } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.repository';
import {
  TimelineEvent,
  onlyVideo,
  phoneClock,
  phoneJournals,
  renderVideoTimeline,
  timelineEvents,
  videoOf,
} from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.timeline';
import {
  PersonRef,
  personFilter,
  personWhere,
} from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.person';

// What a video timeline is asked for: a user by id or email, or an anonymous phone by its device id (TSD-09), a time
// range (default the last 7 days, at most 365) and, optionally, one video (a recording, an edit id or a caption id).
export interface TrackerTimelineQuery {
  userId?: string;
  email?: string;
  deviceId?: string;
  from?: string;
  to?: string;
  video?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAYS = 7;
const MAX_DAYS = 365;
// The most phone activities one timeline reads.
const MAX_ACTIVITIES = 5000;
// How far before `from` a video may have started and still have lines in the range.
const LOOK_BACK_MS = DAY_MS;

// A date from a query string; undefined when it is missing, 400 when it is not a date.
const dateOf = (value?: string) => {
  if (!value?.trim()) {
    return undefined;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new HttpException({ msg: `Not a date: ${value}` }, 400);
  }
  return date;
};

// The time range of a timeline or a log: `to` (default now) back to `from` (default 7 days before `to`), at most 365
// days. 400 for a value that is not a date or a range that ends before it starts.
export function timelineRange(from: string | undefined, to: string | undefined, now: Date) {
  const until = dateOf(to) ?? now;
  const asked = dateOf(from) ?? new Date(until.getTime() - DEFAULT_DAYS * DAY_MS);
  const since = new Date(Math.max(asked.getTime(), until.getTime() - MAX_DAYS * DAY_MS));
  if (since.getTime() > until.getTime()) {
    throw new HttpException({ msg: 'from is after to' }, 400);
  }
  return { since, until };
}

// Receives the repositories the timeline reads: the phone's activities, the captions, the edits and the plan.
@Injectable()
export class TrackerTimelineService {
  constructor(
    private _tracker: TrackerRepository,
    private _captions: AiCaptionsRepository,
    private _edits: AiVideoEditsRepository,
    private _plan: ContentPlanRepository
  ) {}

  // Reads a timeline: the person (a user, or an anonymous phone), the range, the phone's clock offset (`tz`, minutes east
  // of UTC, from the newest activity read) and every line with the stored data behind it. The phone's activities are the
  // person's by the person rule (tracker.person.ts): a user's own rows and the anonymous rows of their phones before
  // they signed in; a device's anonymous rows after its last sign-in. A device has only activities. 400 without exactly
  // one of userId, email or deviceId, or for a range that ends before it starts; 404 for an unknown user or device, or a
  // video that is not the person's in the range.
  private async readTimeline(query: TrackerTimelineQuery, now: Date) {
    const userId = query.userId?.trim();
    const email = query.email?.trim();
    const deviceId = query.deviceId?.trim();
    if ([userId, email, deviceId].filter(Boolean).length !== 1) {
      throw new HttpException({ msg: 'Give exactly one of userId, email or deviceId' }, 400);
    }
    const { since, until } = timelineRange(query.from, query.to, now);
    let user: { id: string; email: string } | null = null;
    let person: PersonRef;
    if (deviceId) {
      if (!(await this._tracker.findDevice(deviceId))) {
        throw new HttpException({ msg: 'Device not found' }, 404);
      }
      person = { kind: 'device', id: deviceId };
    } else {
      user = await this._tracker.findUser(userId ? { id: userId } : { email: email! });
      if (!user) {
        throw new HttpException({ msg: 'User not found' }, 404);
      }
      person = { kind: 'user', id: user.id };
    }

    const lookBack = new Date(since.getTime() - LOOK_BACK_MS);
    const filter = await personFilter(person, since, until, this._tracker);
    const [read, captions, edits, [days, ideas]] = await Promise.all([
      // one more than the limit, to know whether the limit cut it
      this._tracker.activitiesOf({ where: personWhere(filter, since, until), take: MAX_ACTIVITIES + 1 }),
      user ? this._captions.captionsOfUser(user.id, lookBack, until) : [],
      user ? this._edits.editsOfUser(user.id, lookBack, until) : [],
      user ? this._plan.recordedByUser(user.id, since, until) : [[], []],
    ]);
    const postIds = [
      ...new Set(captions.flatMap((c) => c.outputs.map((o) => o.postId)).filter((id): id is string => !!id)),
    ];
    const posts = postIds.length ? await this._captions.postsByIds(postIds) : [];
    const activities = read.slice(0, MAX_ACTIVITIES);

    let events = timelineEvents({ activities, days, ideas, captions, posts, edits }).filter(
      (event) => event.at.getTime() >= since.getTime() && event.at.getTime() <= until.getTime()
    );
    const video = query.video?.trim();
    if (video) {
      const key = videoOf(video, { captions, edits, activities });
      if (!key) {
        throw new HttpException({ msg: 'Video not found for this person in this range' }, 404);
      }
      events = onlyVideo(events, key);
    }
    return {
      user,
      person,
      from: since,
      to: until,
      tz: activities.length ? activities[activities.length - 1].tz : 0,
      truncated: read.length > MAX_ACTIVITIES || filter.truncated,
      events,
      edits,
    };
  }

  // The timeline as the text the super admin reads: a header, then one line per event in the phone's clock.
  async timeline(query: TrackerTimelineQuery, now = new Date()) {
    const found = await this.readTimeline(query, now);
    const videos = new Set(found.events.map((e) => e.video).filter(Boolean)).size;
    const minutes = Math.abs(found.tz);
    const offset = `${found.tz < 0 ? '-' : '+'}${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    return renderVideoTimeline(
      [
        found.user ? `User ${found.user.id} ${found.user.email}` : `Device ${found.person.id} (anonymous phone)`,
        `From ${phoneClock(found.from, found.tz)} to ${phoneClock(found.to, found.tz)} (phone time, UTC${offset})` +
          ` · ${videos} video(s) · ${found.events.length} events`,
      ],
      found.events,
      found.tz,
      found.truncated
    );
  }

  // The timeline as data for a page or a script: every line also carries its time in the phone's clock, and `edits` lists
  // each AI edit with lines in it and, as `phone_journal`, the lines of the phone's job journal matched to it (they stay
  // among the events too; a journal line of no edit is only there).
  async timelineJson(query: TrackerTimelineQuery, now = new Date()) {
    const { edits, ...found } = await this.readTimeline(query, now);
    const asJson = (event: TimelineEvent) => ({
      ...event,
      at: event.at.toISOString(),
      time: phoneClock(event.at, found.tz),
    });
    return {
      ...found,
      from: found.from.toISOString(),
      to: found.to.toISOString(),
      events: found.events.map(asJson),
      edits: phoneJournals(found.events, edits).map((edit) => ({
        ...edit,
        phone_journal: edit.phone_journal.map(asJson),
      })),
    };
  }
}
