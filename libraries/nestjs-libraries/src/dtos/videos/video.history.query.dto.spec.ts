// The query string of GET /videos/history goes through the backend's ValidationPipe: a cursor is an entry id
// (a uuid) or the request is refused with 400.
import { ValidationPipe } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { VideoHistoryQueryDto } from '@gitroom/nestjs-libraries/dtos/videos/video.history.query.dto';

// Runs a query object through the pipe as the backend's `main.ts` configures it.
const parse = (query: Record<string, unknown>) =>
  new ValidationPipe({ transform: true }).transform(query, {
    type: 'query',
    metatype: VideoHistoryQueryDto,
  });

describe('VideoHistoryQueryDto', () => {
  it('keeps a uuid cursor', async () => {
    const cursor = randomUUID();

    const parsed = (await parse({ cursor })) as VideoHistoryQueryDto;

    expect(parsed.cursor).toBe(cursor);
  });

  it('accepts no query at all', async () => {
    const parsed = (await parse({})) as VideoHistoryQueryDto;

    expect(parsed.cursor).toBeUndefined();
  });

  it.each(['abc', '123', ''])(
    'refuses the cursor "%s" with 400',
    async (cursor) => {
      await expect(parse({ cursor })).rejects.toMatchObject({ status: 400 });
    }
  );
});
