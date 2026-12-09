// The query and bodies of /free-tools go through the backend's ValidationPipe: the phone is a uuid, the recording
// a plain file name, and the tools are only the five free ones.
import { ValidationPipe } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  FreeToolsQueryDto,
  FreeToolsReleaseDto,
  FreeToolsUseDto,
} from '@gitroom/nestjs-libraries/dtos/free-tools/free.tools.dto';

// Runs a value through the pipe as the backend's `main.ts` configures it.
const parse = (type: 'query' | 'body', metatype: any, value: Record<string, unknown>) =>
  new ValidationPipe({ transform: true }).transform(value, { type, metatype });

describe('free tools DTOs', () => {
  const deviceId = randomUUID();
  const recordingKey = '09-23-55-AM-2026-12-06-Face';

  it('keeps a device id on the query', async () => {
    const parsed = (await parse('query', FreeToolsQueryDto, { deviceId })) as FreeToolsQueryDto;

    expect(parsed.deviceId).toBe(deviceId);
  });

  it.each([undefined, 'abc', ''])('refuses the device id %p with 400', async (bad) => {
    await expect(parse('query', FreeToolsQueryDto, { deviceId: bad })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('keeps the tools of a use', async () => {
    const parsed = (await parse('body', FreeToolsUseDto, {
      deviceId,
      recordingKey,
      tools: ['pen', 'board'],
    })) as FreeToolsUseDto;

    expect(parsed.tools).toEqual(['pen', 'board']);
    expect(parsed.recordingKey).toBe(recordingKey);
  });

  it.each([[[]], [['captions']], [['pen', 'bg_custom']], ['pen']])(
    'refuses the tools %p with 400',
    async (tools) => {
      await expect(
        parse('body', FreeToolsUseDto, { deviceId, recordingKey, tools })
      ).rejects.toMatchObject({ status: 400 });
    }
  );

  it.each(['', '../x', 'a/b', 'a\\b', 'x'.repeat(201)])(
    'refuses the recording key %p of a release with 400',
    async (bad) => {
      await expect(
        parse('body', FreeToolsReleaseDto, { deviceId, recordingKey: bad })
      ).rejects.toMatchObject({ status: 400 });
    }
  );
});
