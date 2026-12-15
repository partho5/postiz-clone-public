import localFont from 'next/font/local';

// Plus Jakarta Sans, served from these files (SIL OFL 1.1, PlusJakartaSans-OFL.txt), not fetched from Google Fonts at build time:
// a build that could not reach Google failed. The files are the Latin variable fonts Google served for the same request, so the
// look is unchanged. A missing file stops the build with "Font file not found", naming the file.
// next/font/local takes only written-out literals (no helper building the list), so each call spells its files out.

// Weights 500-600, normal and italic: what the (app), (extension) and (provider) layouts asked Google for.
export const jakartaSans = localFont({
  src: [
    { path: './PlusJakartaSans-latin.woff2', weight: '500 600', style: 'normal' },
    { path: './PlusJakartaSans-Italic-latin.woff2', weight: '500 600', style: 'italic' },
  ],
  display: 'swap',
});

// Weights 500-700, normal and italic: what the dashboard shell (new-layout) asked Google for.
export const jakartaSansBold = localFont({
  src: [
    { path: './PlusJakartaSans-latin.woff2', weight: '500 700', style: 'normal' },
    { path: './PlusJakartaSans-Italic-latin.woff2', weight: '500 700', style: 'italic' },
  ],
  display: 'swap',
});
