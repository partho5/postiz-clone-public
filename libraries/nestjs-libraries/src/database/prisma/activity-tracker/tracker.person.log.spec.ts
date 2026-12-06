// Activity tracker (api.activity-tracker): the pages of one person's log (TSD-09): a line's data inline or deferred
// past 256 KB, the error mark, the log cursor and the newest-first pages. Pure functions, no database.
import { createHash } from 'crypto';
import {
  MAX_INLINE_BYTES,
  MAX_LOG_PAGE,
  dataKeyOf,
  decodeLogCursor,
  encodeLogCursor,
  inlineOrDeferred,
  isErrorLine,
  logPage,
} from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.person.log';

const T0 = new Date('2026-12-04T03:00:00Z').getTime();
const at = (seconds: number) => new Date(T0 + seconds * 1000);

// A trace row as the timeline carries it.
const trace = (payload: unknown, over: Record<string, unknown> = {}) => ({
  id: 'trace-7',
  editId: 'edit-1',
  organizationId: 'org-1',
  seq: 7,
  step: 'deliver',
  kind: 'output',
  attempt: 1,
  durationMs: 10,
  ok: true,
  payload,
  payloadBytes: 20,
  payloadSha256: 'a'.repeat(64),
  createdAt: at(0),
  ...over,
});

// A stage row whose JSON is exactly `bytes` long.
const stageOfSize = (bytes: number) => {
  const base = { editId: 'edit-1', stage: 'render_report', taskId: 't1', request: { blob: '' } };
  const pad = bytes - JSON.stringify(base).length;
  return { ...base, request: { blob: 'a'.repeat(pad) } };
};

describe('api.activity-tracker: the log of one person, its pages (TSD-09)', () => {
  describe('inlineOrDeferred', () => {
    it('keeps data under 256 KB inline, as it is', () => {
      const small = trace({ plan: { cuts: 14 } });
      expect(inlineOrDeferred(small)).toBe(small);
      expect(inlineOrDeferred(null)).toBeNull();
      expect(inlineOrDeferred(undefined)).toBeUndefined();
    });

    it('defers a trace row over 256 KB as its size, hash, edit id and seq', () => {
      const big = trace({ blob: 'x'.repeat(300 * 1024) });
      const json = JSON.stringify(big);
      expect(inlineOrDeferred(big)).toEqual({
        deferred: true,
        bytes: Buffer.byteLength(json, 'utf8'),
        sha256: createHash('sha256').update(json).digest('hex'),
        edit_id: 'edit-1',
        seq: 7,
      });
    });

    it('cuts at exactly 256 KB: that many bytes stay inline, one more is deferred with the stage key', () => {
      const exact = stageOfSize(MAX_INLINE_BYTES);
      expect(JSON.stringify(exact).length).toBe(MAX_INLINE_BYTES);
      expect(inlineOrDeferred(exact)).toBe(exact);
      expect(inlineOrDeferred(stageOfSize(MAX_INLINE_BYTES + 1))).toMatchObject({
        deferred: true,
        bytes: MAX_INLINE_BYTES + 1,
        edit_id: 'edit-1',
        stage: 'render_report',
        task: 't1',
      });
    });

    it('keeps big data inline when no route can fetch it again (a phone activity)', () => {
      const activity = { id: 'act-1', sessionKey: 'device-1:s1', kind: 'activity', meta: { blob: 'x'.repeat(300 * 1024) } };
      expect(inlineOrDeferred(activity)).toBe(activity);
    });
  });

  describe('dataKeyOf', () => {
    it('names the stored row a line is: a trace, a stage, an edit, a caption, or none', () => {
      expect(dataKeyOf(trace(null))).toEqual({ edit_id: 'edit-1', seq: 7 });
      expect(dataKeyOf({ editId: 'edit-1', stage: 'plan', taskId: '' })).toEqual({
        edit_id: 'edit-1',
        stage: 'plan',
        task: '',
      });
      expect(dataKeyOf({ id: 'edit-1', sessionId: 'rec-1', level: 'standard', request: {} })).toEqual({
        edit_id: 'edit-1',
      });
      expect(dataKeyOf({ id: 'cap-1', audioUploadId: 'a', mode: 'auto', integrationIds: [] })).toEqual({
        caption_id: 'cap-1',
      });
      expect(dataKeyOf({ id: 'post-1', releaseURL: null })).toBeNull();
      expect(dataKeyOf('text')).toBeNull();
    });
  });

  describe('isErrorLine', () => {
    it('marks phone errors, failed steps, render failures, failed posts and failed edits', () => {
      expect(isErrorLine({ data: { sessionKey: 'k', kind: 'error' } })).toBe(true);
      expect(isErrorLine({ data: { sessionKey: 'k', kind: 'activity' } })).toBe(false);
      expect(isErrorLine({ data: trace(null, { ok: false }) })).toBe(true);
      expect(isErrorLine({ data: trace(null) })).toBe(false);
      expect(isErrorLine({ data: { editId: 'e', stage: 'render_report', taskId: '', request: { failures: [{}] } } })).toBe(true);
      expect(isErrorLine({ data: { editId: 'e', stage: 'render_report', taskId: '', request: { failures: [] } } })).toBe(false);
      expect(isErrorLine({ data: { id: 'p', state: 'ERROR', publishDate: at(0) } })).toBe(true);
      expect(isErrorLine({ data: { id: 'e', status: 'FAILED' } })).toBe(true);
      expect(isErrorLine({ data: { id: 'e', status: 'READY', error: null } })).toBe(false);
      expect(isErrorLine({ data: null })).toBe(false);
    });
  });

  describe('the log cursor', () => {
    it('decodes what it encodes', () => {
      const cursor = { at: at(42), n: 3 };
      expect(decodeLogCursor(encodeLogCursor(cursor))).toEqual(cursor);
    });

    it('answers null for a missing cursor or anything that is not one', () => {
      expect(decodeLogCursor(undefined)).toBeNull();
      expect(decodeLogCursor('%%% not base64 %%%')).toBeNull();
      expect(decodeLogCursor(Buffer.from('[1,-1]').toString('base64url'))).toBeNull();
      expect(decodeLogCursor(Buffer.from('[1,1.5]').toString('base64url'))).toBeNull();
      expect(decodeLogCursor(Buffer.from('["x",1]').toString('base64url'))).toBeNull();
    });
  });

  describe('logPage', () => {
    // seven lines, oldest first, three of them at the same time
    const event = (seconds: number, text: string) => ({ at: at(seconds), text });
    const EVENTS = [event(1, 'a'), event(2, 'b'), event(3, 'c'), event(3, 'd'), event(3, 'e'), event(4, 'f'), event(5, 'g')];
    // one page as the service asks for it: the lines up to the page's top time
    const page = (top: Date, skip: number, limit: number) =>
      logPage(
        EVENTS.filter((e) => e.at.getTime() <= top.getTime()),
        top,
        skip,
        limit
      );

    it('pages newest first through a tie at a page edge, every line once', () => {
      const first = page(at(10), 0, 3);
      expect(first.lines.map((l) => l.text)).toEqual(['g', 'f', 'e']);
      expect(first.next).toEqual({ at: at(3), n: 1 });

      const second = page(first.next!.at, first.next!.n, 3);
      expect(second.lines.map((l) => l.text)).toEqual(['d', 'c', 'b']);
      expect(second.next).toEqual({ at: at(2), n: 1 });

      const third = page(second.next!.at, second.next!.n, 3);
      expect(third.lines.map((l) => l.text)).toEqual(['a']);
      expect(third.next).toBeNull();
    });

    it('counts the lines skipped before when a page ends at its own top time', () => {
      // the page before sent e; this one sends d and ends still at 3 s: the next one skips e and d
      const mid = page(at(3), 1, 1);
      expect(mid.lines.map((l) => l.text)).toEqual(['d']);
      expect(mid.next).toEqual({ at: at(3), n: 2 });
      expect(page(at(3), 2, 10).lines.map((l) => l.text)).toEqual(['c', 'b', 'a']);
    });

    it('holds at most the limit, 500 at most, and says more is left', () => {
      const many = Array.from({ length: 600 }, (_, i) => ({ at: at(i), text: `${i}` }));
      const { lines, next } = logPage(many, at(1000), 0, MAX_LOG_PAGE);
      expect(lines).toHaveLength(500);
      expect(lines[0].text).toBe('599');
      expect(lines[499].text).toBe('100');
      expect(next).toEqual({ at: at(100), n: 1 });
    });

    it('answers no next page when everything fits', () => {
      expect(page(at(10), 0, 7)).toMatchObject({ next: null });
      expect(page(at(10), 0, 7).lines).toHaveLength(7);
    });
  });
});
