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
      fallback: ['9:16', '4:5', '1:1', 'original'],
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
    expect(ratioMediaFor('youtube', { '16:9': 'z' }, 'single')).toBe('single');
  });
});
