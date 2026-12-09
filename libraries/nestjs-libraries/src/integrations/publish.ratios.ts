// The video ratio each provider is posted with (PRICING_CHANGES.md P1). The phone reads it from
// GET /public/v1/publish/ratios and never hard-codes it: it makes one file per distinct ratio the
// job's channels need and attaches each channel's own media. A provider that is not listed gets
// `default`; a ratio the recording does not have falls back along `fallback`, in that order.
export type PublishRatio = '9:16' | '4:5' | '1:1';

export interface PublishRatiosView {
  byProvider: Record<string, PublishRatio>;
  instagramFeed: PublishRatio;
  facebookFeed: PublishRatio;
  default: PublishRatio;
  fallback: string[];
}

// Instagram and Facebook are listed at their Reel ratio (the auto-publish default, see
// AUTO_DEFAULTS); `instagramFeed` / `facebookFeed` give the ratio when posted as a feed post.
export const PUBLISH_RATIOS: PublishRatiosView = {
  byProvider: {
    youtube: '9:16',
    tiktok: '9:16',
    'tiktok-business': '9:16',
    instagram: '9:16',
    'instagram-standalone': '9:16',
    facebook: '9:16',
    pinterest: '9:16',
    kick: '9:16',
    twitch: '9:16',
    linkedin: '4:5',
    'linkedin-page': '4:5',
    gmb: '4:5',
    x: '1:1',
    threads: '1:1',
    bluesky: '1:1',
    mastodon: '1:1',
    'mastodon-custom': '1:1',
    telegram: '1:1',
    discord: '1:1',
    slack: '1:1',
    reddit: '1:1',
    vk: '1:1',
    tumblr: '1:1',
  },
  instagramFeed: '4:5',
  facebookFeed: '4:5',
  default: '1:1',
  fallback: ['9:16', '4:5', '1:1', 'original'],
};

// The media a channel posts when the phone sent one file per ratio (TSP-17): the file of the provider's
// ratio, else the first of `fallback` the phone sent, else `fallbackMedia` (the single `media`). Instagram
// and Facebook use `byProvider` (their Reel ratio), never instagramFeed / facebookFeed: a single video
// with post_type 'post' is posted as a Reel.
export const ratioMediaFor = <M>(
  identifier: string,
  byRatio: Partial<Record<string, M>>,
  fallbackMedia: M
): M => {
  const wanted = PUBLISH_RATIOS.byProvider[identifier] ?? PUBLISH_RATIOS.default;
  const exact = byRatio[wanted];
  if (exact) {
    return exact;
  }
  const key = PUBLISH_RATIOS.fallback.find((ratio) => byRatio[ratio]);
  return (key && byRatio[key]) || fallbackMedia;
};
