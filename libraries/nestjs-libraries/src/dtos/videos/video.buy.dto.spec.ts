// The bodies of POST /videos/quote, /videos/buy and /videos/confirm go through the backend's ValidationPipe: a
// count is a whole number and an order id a non-empty string, or the request is refused with 400.
import { ValidationPipe } from '@nestjs/common';
import {
  VideoCountDto,
  VideoOrderDto,
} from '@gitroom/nestjs-libraries/dtos/videos/video.buy.dto';

// Runs a body through the pipe as the backend's `main.ts` configures it.
const parse = (metatype: new () => object, body: Record<string, unknown>) =>
  new ValidationPipe({ transform: true }).transform(body, {
    type: 'body',
    metatype,
  });

describe('VideoCountDto', () => {
  it('keeps a whole number', async () => {
    expect(await parse(VideoCountDto, { count: 3 })).toMatchObject({ count: 3 });
  });

  it.each([{ count: 1.5 }, { count: '3' }, { count: null }, {}])(
    'refuses %j with 400',
    async (body) => {
      await expect(parse(VideoCountDto, body)).rejects.toMatchObject({
        status: 400,
      });
    }
  );
});

describe('VideoOrderDto', () => {
  it('keeps an order id', async () => {
    expect(await parse(VideoOrderDto, { orderId: 'ORD-1' })).toMatchObject({
      orderId: 'ORD-1',
    });
  });

  it.each([{ orderId: '' }, { orderId: 7 }, {}])(
    'refuses %j with 400',
    async (body) => {
      await expect(parse(VideoOrderDto, body)).rejects.toMatchObject({
        status: 400,
      });
    }
  );
});
