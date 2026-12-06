// Activity tracker (api.activity-tracker): the pages of one person's log for the super admin (TSD-09): the timeline's
// lines newest first, cut into pages by a cursor, each line marked when it is an error, and a line's stored data over
// 256 KB sent as a reference the data route answers.
import { createHash } from 'crypto';
import type { TimelineEvent } from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.timeline';
import { RENDER_REPORT_STAGE } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.stage.repository';

// The most lines a page holds, and the most bytes of stored data a line carries inline.
export const MAX_LOG_PAGE = 500;
export const MAX_INLINE_BYTES = 256 * 1024;

// Where a page of the log ends: the time of its last line and how many lines at exactly that time were sent so far
// (the next page skips them).
export interface LogCursor {
  at: Date;
  n: number;
}

// A line's stored data that was too big to send inline: its size and hash, and what the data route needs to fetch it.
// A trace row: `edit_id` and `seq` (`bytes` and `sha256` are the trace's own payload numbers). A hand-over or stage
// row: `edit_id`, `stage` and `task`. The edit itself: `edit_id` alone. A caption: `caption_id`.
export interface DeferredData {
  deferred: true;
  bytes: number;
  sha256: string;
  edit_id?: string;
  seq?: number;
  stage?: string;
  task?: string;
  caption_id?: string;
}

// Which stored row a line's data is, so the data route can fetch it again; null for data no route fetches (a phone
// activity, a recorded script, a post or a channel's text, all small).
export type DataKey = Omit<DeferredData, 'deferred' | 'bytes' | 'sha256'>;

const objectOf = (data: unknown): Record<string, unknown> | null =>
  data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : null;

// The stored row a line's data is (see DataKey).
export function dataKeyOf(data: unknown): DataKey | null {
  const d = objectOf(data);
  if (!d) {
    return null;
  }
  if ('payloadSha256' in d && typeof d.editId === 'string' && typeof d.seq === 'number') {
    return { edit_id: d.editId, seq: d.seq };
  }
  if (typeof d.editId === 'string' && typeof d.stage === 'string' && typeof d.taskId === 'string') {
    return { edit_id: d.editId, stage: d.stage, task: d.taskId };
  }
  if (typeof d.id === 'string' && 'sessionId' in d && 'level' in d) {
    return { edit_id: d.id };
  }
  if (typeof d.id === 'string' && 'audioUploadId' in d && 'mode' in d && 'integrationIds' in d) {
    return { caption_id: d.id };
  }
  return null;
}

// Whether a line shows an error or a failed step: a phone error, a failed or error trace step, the server's error row,
// a render receipt with failures, a failed post, or an edit or caption that ended FAILED (or kept an error).
export function isErrorLine(event: Pick<TimelineEvent, 'data'>): boolean {
  const d = objectOf(event.data);
  if (!d) {
    return false;
  }
  if ('sessionKey' in d) {
    return d.kind === 'error';
  }
  if ('payloadSha256' in d) {
    return d.ok === false || d.kind === 'error';
  }
  if ('taskId' in d && typeof d.stage === 'string') {
    const failures = objectOf(d.request)?.failures;
    return d.stage === 'error' || (d.stage === RENDER_REPORT_STAGE && Array.isArray(failures) && failures.length > 0);
  }
  if ('state' in d && 'publishDate' in d) {
    return d.state === 'ERROR';
  }
  return d.status === 'FAILED' || (typeof d.error === 'string' && d.error.length > 0);
}

// A line's data as a page sends it: whole, or as a DeferredData when its JSON is over MAX_INLINE_BYTES and a route can
// fetch it again.
export function inlineOrDeferred(data: unknown): unknown {
  if (data === null || data === undefined) {
    return data;
  }
  const key = dataKeyOf(data);
  if (!key) {
    return data;
  }
  const json = JSON.stringify(data);
  const bytes = Buffer.byteLength(json, 'utf8');
  if (bytes <= MAX_INLINE_BYTES) {
    return data;
  }
  return { deferred: true, bytes, sha256: createHash('sha256').update(json).digest('hex'), ...key } satisfies DeferredData;
}

// The cursor of the next page, as an opaque text.
export function encodeLogCursor(cursor: LogCursor) {
  return Buffer.from(JSON.stringify([cursor.at.getTime(), cursor.n])).toString('base64url');
}

// The cursor a text holds; null when it is missing or not one.
export function decodeLogCursor(raw?: string): LogCursor | null {
  if (!raw) {
    return null;
  }
  try {
    const value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      Number.isFinite(value[0]) &&
      Number.isInteger(value[1]) &&
      value[1] >= 0
    ) {
      return { at: new Date(value[0]), n: value[1] };
    }
  } catch {
    // not a cursor
  }
  return null;
}

// One page of the log from the timeline's lines (oldest first, all at or before the page's top time): newest first,
// the `skip` newest lines at exactly the top time left out (sent on the page before), at most `limit` lines, and the
// cursor of the next page (null when nothing older is left).
export function logPage<T extends Pick<TimelineEvent, 'at'>>(
  events: readonly T[],
  top: Date,
  skip: number,
  limit: number
): { lines: T[]; next: LogCursor | null } {
  const newest = [...events].reverse();
  let skipped = 0;
  while (skipped < skip && skipped < newest.length && newest[skipped].at.getTime() === top.getTime()) {
    skipped++;
  }
  const rest = newest.slice(skipped);
  const lines = rest.slice(0, limit);
  if (rest.length <= limit || !lines.length) {
    return { lines, next: null };
  }
  const last = lines[lines.length - 1].at;
  const atLast = lines.filter((line) => line.at.getTime() === last.getTime()).length;
  return { lines, next: { at: last, n: atLast + (last.getTime() === top.getTime() ? skipped : 0) } };
}
