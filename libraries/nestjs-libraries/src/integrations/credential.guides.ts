// Step-by-step guide article per provider that needs app credentials: how to create the developer
// app and find its keys. The owner fills these in; an empty value hides the guide link.
export const CREDENTIAL_GUIDES: Record<string, string> = {
  x: '',
  linkedin: '',
  'linkedin-page': '',
  reddit: '',
  instagram: '',
  facebook: '',
  'instagram-standalone': '',
  threads: '',
  youtube: '',
  gmb: '',
  tiktok: '',
  'tiktok-business': '',
  pinterest: '',
  dribbble: '',
  discord: '',
  slack: '',
  kick: '',
  twitch: '',
  mastodon: '',
  wrapcast: '',
  telegram: '',
  vk: '',
  whop: '',
  mewe: '',
  tumblr: '',
};

// The guide URL of a provider; '' when it has none (unknown identifier or not filled in yet).
export const credentialGuideUrl = (identifier: string): string =>
  CREDENTIAL_GUIDES[identifier] || '';

// The platforms whose developer app the browser extension guides the person through; Instagram uses the
// Facebook app.
export const EXTENSION_GUIDED = [
  'facebook',
  'instagram',
  'threads',
  'youtube',
  'linkedin',
  'linkedin-page',
  'x',
  'tiktok',
];

export const EXTENSION_PAGE_PATH = '/extension/social-connector';

// The extension's page for a provider it guides; '' for the others.
export const credentialExtensionUrl = (identifier: string): string =>
  EXTENSION_GUIDED.includes(identifier) ? EXTENSION_PAGE_PATH : '';
