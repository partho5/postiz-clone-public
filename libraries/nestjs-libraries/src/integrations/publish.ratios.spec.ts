// Ratio per platform (TSP-12, contract C10): GET /public/v1/publish/ratios answers the P1 table. The
// public controller pulls in ES-module-only packages jest here cannot load, so the route is read from
// its source; the body it returns is the config object tested here.
import * as fs from 'fs';
import * as path from 'path';
import {
  PUBLISH_RATIOS,
  ratioMediaFor,
} from '@gitroom/nestjs-libraries/integrations/publish.ratios';

const CONTROLLER = fs.readFileSync(
  path.resolve(
    __dirname,
    '../../../../apps/backend/src/public-api/routes/v1/public.integrations.controller.ts'
  ),
  'utf8'
);

// What the phone does with an unlisted provider.
const ratioOf = (identifier: string) =>
  PUBLISH_RATIOS.byProvider[identifier] ?? PUBLISH_RATIOS.default;

describe('publish ratios (C10)', () => {
  it('the body has the C10 shape', () => {
    expect(PUBLISH_RATIOS).toEqual({
      byProvider: expect.any(Object),
      instagramFeed: '4:5',
      facebookFeed: '4:5',
      default: '1:1',
      fallback: ['9:16', '4:5', '1:1', '16:9', 'original'],
      longVideo: { overSeconds: 180, byProvider: { youtube: '16:9' } },
    });
  });

  it('youtube is 9:16, linkedin 4:5, x 1:1', () => {
    expect(ratioOf('youtube')).toBe('9:16');
    expect(ratioOf('linkedin')).toBe('4:5');
    expect(ratioOf('x')).toBe('1:1');
    expect(PUBLISH_RATIOS.byProvider).toMatchObject({
      youtube: '9:16',
      linkedin: '4:5',
      x: '1:1',
    });
  });

  it('an unknown provider is the default 1:1', () => {
    expect(PUBLISH_RATIOS.byProvider['nope-network']).toBeUndefined();
    expect(ratioOf('nope-network')).toBe('1:1');
  });

  it('reels are 9:16 and the other P1 rows are mapped', () => {
    for (const id of [
      'tiktok',
      'tiktok-business',
      'instagram',
      'instagram-standalone',
      'facebook',
      'pinterest',
      'kick',
      'twitch',
    ]) {
      expect(ratioOf(id)).toBe('9:16');
    }
    for (const id of ['linkedin-page', 'gmb']) {
      expect(ratioOf(id)).toBe('4:5');
    }
    for (const id of [
      'threads',
      'bluesky',
      'mastodon',
      'mastodon-custom',
      'telegram',
      'discord',
      'slack',
      'reddit',
      'vk',
      'tumblr',
    ]) {
      expect(ratioOf(id)).toBe('1:1');
    }
  });

  it('every ratio is one the fallback order knows', () => {
    for (const ratio of Object.values(PUBLISH_RATIOS.byProvider)) {
      expect(PUBLISH_RATIOS.fallback).toContain(ratio);
    }
  });

  it('longVideo lists youtube at 16:9 over 180 seconds, and every ratio in it is one the fallback knows', () => {
    expect(PUBLISH_RATIOS.longVideo).toEqual({
      overSeconds: 180,
      byProvider: { youtube: '16:9' },
    });
    for (const ratio of Object.values(PUBLISH_RATIOS.longVideo.byProvider)) {
      expect(PUBLISH_RATIOS.fallback).toContain(ratio);
    }
  });

  it('the public route GET /public/v1/publish/ratios returns it', () => {
    expect(CONTROLLER).toMatch(
      /@Get\('\/publish\/ratios'\)[\s\S]*?async publishRatios\(\)[\s\S]*?return PUBLISH_RATIOS;/
    );
    expect(CONTROLLER).toMatch(/@Controller\('\/public\/v1'\)/);
  });
});

describe('ratioMediaFor (TSP-17)', () => {
  const all = { '9:16': 'a', '4:5': 'b', '1:1': 'c', original: 'd' };

  it("picks the file of the provider's ratio", () => {
    expect(ratioMediaFor('youtube', all, 'single')).toBe('a');
    expect(ratioMediaFor('linkedin', all, 'single')).toBe('b');
    expect(ratioMediaFor('x', all, 'single')).toBe('c');
  });

  it('an unknown provider gets the default 1:1', () => {
    expect(ratioMediaFor('nope-network', all, 'single')).toBe('c');
  });

  it('a missing ratio falls back to the first present in fallback order', () => {
    expect(ratioMediaFor('x', { '4:5': 'b', original: 'd' }, 'single')).toBe('b');
    expect(ratioMediaFor('x', { original: 'd' }, 'single')).toBe('d');
  });

  it('nothing matching gives the fallback media', () => {
    expect(ratioMediaFor('youtube', {}, 'single')).toBe('single');
    // 16:9 is in the fallback order (before original), so a 16:9-only upload is never lost
    expect(ratioMediaFor('youtube', { '16:9': 'z' }, 'single')).toBe('z');
  });
});

describe('ratioMediaFor with the video length (long-video rule)', () => {
  const all = { '9:16': 'a', '4:5': 'b', '1:1': 'c', '16:9': 'w', original: 'd' };
  const noWide = { '9:16': 'a', '4:5': 'b', '1:1': 'c', original: 'd' };

  it('youtube at exactly 180000 ms is still 9:16', () => {
    expect(ratioMediaFor('youtube', all, 'single', 180000)).toBe('a');
  });

  it('youtube at 180001 ms with a 16:9 file is 16:9', () => {
    expect(ratioMediaFor('youtube', all, 'single', 180001)).toBe('w');
  });

  it('youtube at 180001 ms without a 16:9 file is 9:16', () => {
    expect(ratioMediaFor('youtube', noWide, 'single', 180001)).toBe('a');
    expect(ratioMediaFor('youtube', { '4:5': 'b' }, 'single', 999999)).toBe('b');
  });

  it('a short video is 9:16 even when a 16:9 file exists', () => {
    expect(ratioMediaFor('youtube', all, 'single', 60000)).toBe('a');
    expect(ratioMediaFor('youtube', all, 'single', 0)).toBe('a');
  });

  it('no duration is exactly today', () => {
    expect(ratioMediaFor('youtube', all, 'single')).toBe('a');
    expect(ratioMediaFor('youtube', all, 'single', undefined)).toBe('a');
    expect(ratioMediaFor('youtube', noWide, 'single')).toBe('a');
  });

  it('other providers never take 16:9, however long the video is', () => {
    for (const id of ['tiktok', 'instagram', 'facebook', 'linkedin', 'x', 'nope-network']) {
      expect(ratioMediaFor(id, all, 'single', 3600000)).toBe(
        ratioMediaFor(id, all, 'single')
      );
    }
    expect(ratioMediaFor('linkedin', all, 'single', 3600000)).toBe('b');
    expect(ratioMediaFor('x', all, 'single', 3600000)).toBe('c');
    expect(ratioMediaFor('tiktok', all, 'single', 3600000)).toBe('a');
  });
});
