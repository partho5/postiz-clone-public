// Activity tracker (api.activity-tracker): the video timeline of one user that the super admin reads. It turns the stored
// rows (the phone's activities, the scripts the user recorded, captions, AI edits with their hand-overs and traces, and
// the posts made from them) into one list of lines in time order, and renders it as text.
import type { AiCaptionsRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-captions/ai.captions.repository';
import type { AiVideoEditsRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edits.repository';
import type { ContentPlanRepository } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.repository';
import type { TrackerRepository } from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.repository';
import { SERVER_STAGES } from '@gitroom/nestjs-libraries/ai-video-edit/v2/stages/ai.edit.stages';
import { RENDER_REPORT_STAGE } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.stage.repository';

// The rows a repository read answers.
type RowsOf<T extends (...args: never[]) => unknown> = Awaited<ReturnType<T>>;
export type TimelineActivity = RowsOf<TrackerRepository['activitiesOf']>[number];
export type TimelineCaption = RowsOf<AiCaptionsRepository['captionsOfUser']>[number];
export type TimelinePost = RowsOf<AiCaptionsRepository['postsByIds']>[number];
export type TimelineEdit = RowsOf<AiVideoEditsRepository['editsOfUser']>[number];
type Recorded = RowsOf<ContentPlanRepository['recordedByUser']>;
export type TimelineDay = Recorded[0][number];
export type TimelineIdea = Recorded[1][number];

// One line of the timeline: when, who did it (the phone or the server), the video it belongs to (null for a phone
// activity or a recorded script, which carry no video id), the line, and the stored data behind it (the data form only).
// A hand-over the phone sent for an edit is the phone's, with its video. `edit` is the id of the AI edit the line belongs
// to: on the edit's own lines and on the lines of the phone's job journal matched to it (absent on every other line).
export interface TimelineEvent {
  at: Date;
  who: 'PHONE' | 'SERVER';
  video: string | null;
  text: string;
  data: unknown;
  edit?: string;
}

// Everything a timeline is built from.
export interface TimelineRows {
  activities: TimelineActivity[];
  days: TimelineDay[];
  ideas: TimelineIdea[];
  captions: TimelineCaption[];
  posts: TimelinePost[];
  edits: TimelineEdit[];
}

// The stages the server writes (for the poll, or kept for the plan steps); every other stage is a hand-over the phone sent.
const SERVER_WRITTEN: ReadonlySet<string> = new Set(SERVER_STAGES);

// How a few trace steps read; any other step reads as `step <name>`.
const STEP_TEXT: Record<string, string> = {
  create: 'edit started',
  deliver: 'plan delivered to the phone',
  render_report: 'the phone reported its render',
  settle: 'credits settled',
};

// How long before and after its own lines a video's filter keeps the phone's lines, which carry no video id.
const VIDEO_MARGIN_MS = 10 * 60 * 1000;

// The phone's job journal (app AiEditJournal, TAD-01): every phone step of an AI edit job is a tracker activity of this
// name; its description is the event (stage_start, stage_end, call, retry, failed, task, done, cancelled, resumed) and its
// meta names the job (`edit_id` once the server made the edit, `session`, `level`, `flow`) and the fact (`stage`, `ms`,
// `code`, `attempt`, `status`, `error_class`, `message`, ...).
export const JOURNAL_ACTIVITY = 'ai_edit_job';

// The meta keys a journal line shows in its head (`ai edit <level> <stage>: <event> (<ms> ms) <code>`) or by its video;
// every other key follows as `key=value`.
const JOURNAL_HEAD_KEYS: ReadonlySet<string> = new Set(['edit_id', 'session', 'level', 'flow', 'stage', 'ms', 'code']);

// How long before an edit was made a journal line that carries only the session (the upload and the create call, before
// the server had the edit) still counts as that edit's.
const JOURNAL_LEAD_MS = 60 * 60 * 1000;

// The first 8 characters of an id, as a line shows it.
const short = (id: string) => id.slice(0, 8);

// A detail value as it reads in a line: bare, or quoted when it holds spaces, `|` or `=`.
const valueText = (value: unknown) =>
  typeof value === 'string' && /[\s|=]/.test(value)
    ? JSON.stringify(value)
    : String(value);

// The recording of an edit. An edit set aside keeps `<recording>:<reason>:<id>` as its session (`flow-v1`, `failed`,
// `hold-failed`).
const recordingOf = (edit: Pick<TimelineEdit, 'sessionId'>) => edit.sessionId.split(':')[0];

// The meta of an activity as an object (empty when it has none).
const metaOf = (row: Pick<TimelineActivity, 'meta'>): Record<string, unknown> =>
  row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta) ? (row.meta as Record<string, unknown>) : {};

// A meta value as a non-empty text; null when it is missing or empty.
const textOf = (value: unknown) => {
  if (typeof value === 'string') {
    return value.trim() || null;
  }
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : null;
};

// Whether an activity is a line of the phone's job journal.
const isJournal = (row: Pick<TimelineActivity, 'name'>) => row.name === JOURNAL_ACTIVITY;

// The time of an edit's last stage row or trace step (its creation when it has none).
const lastStepAt = (edit: TimelineEdit) =>
  Math.max(
    edit.createdAt.getTime(),
    ...edit.stages.map((stage) => stage.createdAt.getTime()),
    ...edit.traces.map((trace) => trace.createdAt.getTime())
  );

// The edit a journal line belongs to: the edit named by its `edit_id`; for a line with only a session (written before the
// server had the edit), the edit of that recording whose time window holds it (from an hour before the edit was made to
// 10 minutes after its last step), the next one made after the line first. Undefined when none of the rows is it.
function journalEditOf(row: TimelineActivity, edits: TimelineEdit[]) {
  const meta = metaOf(row);
  const editId = textOf(meta.edit_id);
  if (editId) {
    return edits.find((edit) => edit.id === editId);
  }
  const session = textOf(meta.session);
  if (!session) {
    return undefined;
  }
  const recording = session.split(':')[0];
  const t = row.startedAt.getTime();
  const fits = edits.filter(
    (edit) =>
      recordingOf(edit) === recording &&
      t >= edit.createdAt.getTime() - JOURNAL_LEAD_MS &&
      t <= lastStepAt(edit) + VIDEO_MARGIN_MS
  );
  const made = (edit: TimelineEdit) => edit.createdAt.getTime();
  const next = fits.filter((edit) => made(edit) >= t).sort((a, b) => made(a) - made(b))[0];
  return next ?? fits.filter((edit) => made(edit) < t).sort((a, b) => made(b) - made(a))[0];
}

// The video of a journal line: the recording of its edit (the key the edit's own lines use), else the recording of its
// session, else its edit id; null when it names none.
function journalVideoOf(row: TimelineActivity, edit: TimelineEdit | undefined) {
  if (edit) {
    return recordingOf(edit);
  }
  const meta = metaOf(row);
  const session = textOf(meta.session);
  return session ? session.split(':')[0] : textOf(meta.edit_id);
}

// A journal line as it reads: `ai edit <level> <stage>: <event> (<ms> ms) <code>` (a missing part is left out), then the
// rest of its meta as `key=value`, and for an error with no `error_class` in its meta the tracker's error type and message.
function journalText(row: TimelineActivity) {
  const meta = metaOf(row);
  const head = ['ai edit', textOf(meta.level), textOf(meta.stage)].filter(Boolean).join(' ');
  const event = textOf(row.description);
  const ms = textOf(meta.ms);
  const rest = Object.entries(meta)
    .filter(([key, value]) => !JOURNAL_HEAD_KEYS.has(key) && value !== null && value !== undefined)
    .map(([key, value]) => `${key}=${valueText(value)}`)
    .join(' ');
  const error =
    row.errorType && meta.error_class === undefined ? `${row.errorType}: ${row.errorMessage ?? ''}` : null;
  return [
    [event ? `${head}: ${event}` : head, ms ? `(${ms} ms)` : null, textOf(meta.code)].filter(Boolean).join(' '),
    rest,
    error,
  ]
    .filter(Boolean)
    .join(' · ');
}

// The video each caption belongs to: the recording of the edit that reuses it, else the caption itself.
function captionVideos(captions: TimelineCaption[], edits: TimelineEdit[]) {
  const videos = new Map<string, string>();
  for (const caption of captions) {
    const edit = edits.find((e) => e.aiCaptionId === caption.id);
    videos.set(caption.id, edit ? recordingOf(edit) : caption.id);
  }
  return videos;
}

// The lines of the phone's activities. A line of the job journal reads as a step of its AI edit, with the edit's video
// (or its session's) and the edit it belongs to.
function phoneEvents(activities: TimelineActivity[], edits: TimelineEdit[]): TimelineEvent[] {
  return activities.map((row) => {
    if (isJournal(row)) {
      const edit = journalEditOf(row, edits);
      return {
        at: row.startedAt,
        who: 'PHONE' as const,
        video: journalVideoOf(row, edit),
        text: journalText(row),
        data: row,
        ...(edit ? { edit: edit.id } : {}),
      };
    }
    const meta = Object.entries((row.meta as Record<string, unknown> | null) ?? {})
      .map(([key, value]) => `${key}=${valueText(value)}`)
      .join(' ');
    const error = row.errorType ? `${row.errorType}: ${row.errorMessage ?? ''}` : null;
    return {
      at: row.startedAt,
      who: 'PHONE' as const,
      video: null,
      text: [
        row.kind === 'error' ? `error ${row.name}` : row.name,
        row.description,
        row.screen ? `on ${row.screen}` : null,
        meta,
        error,
      ]
        .filter(Boolean)
        .join(' · '),
      data: row,
    };
  });
}

// The lines of the plan's scripts the user reported recorded (the time is when the report reached the server).
function scriptEvents(days: TimelineDay[], ideas: TimelineIdea[]): TimelineEvent[] {
  return [
    ...days.map((day) => ({
      at: day.recordedAt as Date,
      who: 'PHONE' as const,
      video: null,
      text: `recorded the plan's video "${day.title}" (${day.date})`,
      data: {
        kind: 'day',
        id: day.id,
        date: day.date,
        title: day.title,
        angle: day.angle,
        why: day.why,
        beats: day.beats,
        closingLine: day.closingLine,
      },
    })),
    ...ideas.map((idea) => ({
      at: idea.recordedAt as Date,
      who: 'PHONE' as const,
      video: null,
      text: `recorded the instant idea "${idea.title}" (${idea.date})`,
      data: {
        kind: 'instant_idea',
        id: idea.id,
        date: idea.date,
        title: idea.title,
        idea: idea.idea,
        why: idea.why,
        beats: idea.beats,
        closingLine: idea.closingLine,
      },
    })),
  ];
}

// The lines of a post made from a caption: created, then published or failed.
function postEvents(post: TimelinePost, video: string): TimelineEvent[] {
  const where = `${post.integration.providerIdentifier} "${post.integration.name}"`;
  const lines: TimelineEvent[] = [
    {
      at: post.createdAt,
      who: 'SERVER',
      video,
      text: `post created for ${where}, to go out ${post.publishDate.toISOString()}`,
      data: post,
    },
  ];
  if (post.state === 'PUBLISHED') {
    lines.push({
      at: post.updatedAt,
      who: 'SERVER',
      video,
      text: `published on ${where} → ${post.releaseURL ?? 'no link kept'}`,
      data: { id: post.id, releaseURL: post.releaseURL },
    });
  }
  if (post.state === 'ERROR') {
    lines.push({
      at: post.updatedAt,
      who: 'SERVER',
      video,
      text: `failed on ${where}: ${post.error ?? 'no reason kept'}`,
      data: { id: post.id, error: post.error },
    });
  }
  if (post.deletedAt) {
    lines.push({
      at: post.deletedAt,
      who: 'SERVER',
      video,
      text: `post on ${where} deleted`,
      data: { id: post.id },
    });
  }
  return lines;
}

// The lines of the captions: started (with its final state and the transcript), deleted, each channel's text, and the
// posts made from them.
function captionEvents(
  captions: TimelineCaption[],
  posts: TimelinePost[],
  videos: Map<string, string>
): TimelineEvent[] {
  const postById = new Map(posts.map((post) => [post.id, post]));
  const shown = new Set<string>();
  return captions.flatMap((caption) => {
    const video = videos.get(caption.id) ?? caption.id;
    const { outputs, ...stored } = caption;
    const lines: TimelineEvent[] = [
      {
        at: caption.createdAt,
        who: 'SERVER',
        video,
        text: [
          `caption ${short(caption.id)} started`,
          caption.mode,
          `${caption.integrationIds.length} channel(s)`,
          `now ${caption.status}${caption.error ? ` (${caption.error})` : ''}`,
          caption.transcript ? `transcript ${caption.transcript.length} characters` : null,
          caption.language,
          caption.audioSeconds ? `${caption.audioSeconds} s of audio` : null,
        ]
          .filter(Boolean)
          .join(' · '),
        data: stored,
      },
    ];
    if (caption.deletedAt) {
      lines.push({
        at: caption.deletedAt,
        who: 'SERVER',
        video,
        text: `caption ${short(caption.id)} deleted by the user (its data is kept)`,
        data: { id: caption.id },
      });
    }
    for (const output of outputs) {
      lines.push({
        at: output.createdAt,
        who: 'SERVER',
        video,
        text: `${output.kind} text written for ${output.providerIdentifier} (prompt ${output.promptKey} v${output.promptVersion} ${output.promptSource}, ${output.model})`,
        data: output,
      });
      const post = output.postId ? postById.get(output.postId) : undefined;
      if (post && !shown.has(post.id)) {
        shown.add(post.id);
        lines.push(...postEvents(post, video));
      }
    }
    return lines;
  });
}

// The line of one stage row of an edit: a stage the server writes, a render receipt the phone sent (one short line; the
// whole receipt, which can be megabytes, is only its data), or another hand-over the phone sent.
function stageEvent(stage: TimelineEdit['stages'][number], video: string, edit: string): TimelineEvent {
  if (SERVER_WRITTEN.has(stage.stage)) {
    return { at: stage.createdAt, who: 'SERVER', video, text: `server kept ${stage.stage}`, data: stage, edit };
  }
  if (stage.stage === RENDER_REPORT_STAGE) {
    return {
      at: stage.createdAt,
      who: 'PHONE',
      video,
      text: `${STEP_TEXT.render_report}${stage.taskId ? ` (${stage.taskId})` : ''}`,
      data: stage,
      edit,
    };
  }
  return {
    at: stage.createdAt,
    who: 'PHONE',
    video,
    text: `sent ${stage.stage}${stage.answer === null ? ' (not answered)' : ''}`,
    data: stage,
    edit,
  };
}

// The lines of the AI edits: started, every hand-over with the phone and every traced step, deleted, and where the
// edit stands now with everything it made (words, scores, texts, moments, plan, assets, the body delivered, the log).
// Every line carries the edit's id.
function editEvents(edits: TimelineEdit[]): TimelineEvent[] {
  return edits.flatMap((edit) => {
    const video = recordingOf(edit);
    const { stages, traces, ...stored } = edit;
    const lines: TimelineEvent[] = [
      {
        at: edit.createdAt,
        who: 'SERVER',
        video,
        text: [
          `AI edit ${short(edit.id)} started`,
          edit.level,
          `${edit.sourceSeconds} s`,
          `${edit.cost} credits`,
          edit.aiCaptionId ? `uses caption ${short(edit.aiCaptionId)}` : null,
        ]
          .filter(Boolean)
          .join(' · '),
        data: { id: edit.id, sessionId: edit.sessionId, level: edit.level, request: edit.request },
      },
      ...stages.map((stage) => stageEvent(stage, video, edit.id)),
      ...traces.map((trace) => ({
        at: trace.createdAt,
        who: 'SERVER' as const,
        video,
        text: [
          STEP_TEXT[trace.step] ?? `step ${trace.step}`,
          trace.kind,
          trace.ok === false ? 'failed' : null,
          trace.durationMs === null ? null : `${(trace.durationMs / 1000).toFixed(1)} s`,
        ]
          .filter(Boolean)
          .join(' · '),
        data: trace,
      })),
    ];
    // at its last step (not `updatedAt`, which a later delete or settle moves), so a range that saw the work keeps it
    lines.push({
      at: new Date(Math.max(edit.createdAt.getTime(), ...lines.map((line) => line.at.getTime()))),
      who: 'SERVER',
      video,
      text: `AI edit ${short(edit.id)} now ${edit.status}${edit.error ? ` (${edit.error})` : ''}`,
      data: stored,
    });
    if (edit.deletedAt) {
      lines.push({
        at: edit.deletedAt,
        who: 'SERVER',
        video,
        text: `AI edit ${short(edit.id)} deleted (its data is kept)`,
        data: { id: edit.id },
      });
    }
    return lines.map((line) => ({ ...line, edit: edit.id }));
  });
}

// Every line of the rows, in time order (a tie keeps the order the lines were made in).
export function timelineEvents(rows: TimelineRows): TimelineEvent[] {
  const videos = captionVideos(rows.captions, rows.edits);
  return [
    ...phoneEvents(rows.activities, rows.edits),
    ...scriptEvents(rows.days, rows.ideas),
    ...captionEvents(rows.captions, rows.posts, videos),
    ...editEvents(rows.edits),
  ]
    .map((event, i) => ({ event, i }))
    .sort((a, b) => a.event.at.getTime() - b.event.at.getTime() || a.i - b.i)
    .map(({ event }) => event);
}

// The video an id names: a recording, an edit or a caption of the rows, or the session or edit id of a line of the phone's
// job journal (a job that failed before the server had its edit); null when none of them is it.
export function videoOf(
  id: string,
  rows: Pick<TimelineRows, 'captions' | 'edits'> & Partial<Pick<TimelineRows, 'activities'>>
) {
  const edit = rows.edits.find((e) => e.id === id || recordingOf(e) === id);
  if (edit) {
    return recordingOf(edit);
  }
  const caption = rows.captions.find((c) => c.id === id);
  if (caption) {
    return captionVideos([caption], rows.edits).get(caption.id) ?? null;
  }
  for (const row of (rows.activities ?? []).filter(isJournal)) {
    const meta = metaOf(row);
    const session = textOf(meta.session)?.split(':')[0];
    if (session === id || textOf(meta.edit_id) === id) {
      return journalVideoOf(row, undefined);
    }
  }
  return null;
}

// The AI edits that have lines among `events`, in the order they were made, each with the lines of the phone's job
// journal matched to it (by its `edit_id`, or by its session before the server had the edit) as `phone_journal`.
export function phoneJournals(events: TimelineEvent[], edits: TimelineEdit[]) {
  const shown = new Set(events.map((event) => event.edit).filter((id): id is string => !!id));
  return edits
    .filter((edit) => shown.has(edit.id))
    .map((edit) => ({
      id: edit.id,
      video: recordingOf(edit),
      level: edit.level,
      status: edit.status,
      phone_journal: events.filter(
        (event) =>
          event.edit === edit.id &&
          event.who === 'PHONE' &&
          (event.data as Partial<TimelineActivity> | null)?.name === JOURNAL_ACTIVITY
      ),
    }));
}

// The lines of one video, and the lines without a video (the phone's) from shortly before its first line to shortly
// after its last.
export function onlyVideo(events: TimelineEvent[], video: string) {
  const own = events.filter((event) => event.video === video);
  if (!own.length) {
    return [];
  }
  const start = own[0].at.getTime() - VIDEO_MARGIN_MS;
  const end = own[own.length - 1].at.getTime() + VIDEO_MARGIN_MS;
  return events.filter(
    (event) =>
      event.video === video ||
      (event.video === null && event.at.getTime() >= start && event.at.getTime() <= end)
  );
}

// A time in the phone's clock (`tz` minutes east of UTC), `2026-12-04 09:02:11`.
export function phoneClock(at: Date, tz: number) {
  return new Date(at.getTime() + tz * 60000).toISOString().slice(0, 19).replace('T', ' ');
}

// The whole text: the header lines, then one line per event, with a marker before the first line of each video.
// `truncated` says the phone's activities were cut at the limit.
export function renderVideoTimeline(
  header: string[],
  events: TimelineEvent[],
  tz: number,
  truncated: boolean
) {
  const lines = [...header, ''];
  const seen = new Set<string>();
  for (const event of events) {
    if (event.video && !seen.has(event.video)) {
      seen.add(event.video);
      lines.push(`── video ${short(event.video)} ──`);
    }
    lines.push(
      [
        phoneClock(event.at, tz),
        event.who.padEnd(6),
        event.video ? `[${short(event.video)}]` : null,
        event.text.replace(/\s+/g, ' '),
      ]
        .filter(Boolean)
        .join('  ')
    );
  }
  if (!events.length) {
    lines.push('(nothing in this range)');
  }
  if (truncated) {
    lines.push('... more phone activity exists; narrow from / to to see it');
  }
  return lines.join('\n') + '\n';
}
