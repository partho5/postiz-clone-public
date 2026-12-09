/**
 * @jest-environment ./libraries/helpers/src/utils/jsdom.no.canvas.environment.cjs
 */
// Website pricing and documentation pages (TSP-15): both render from GET /pricing (C11) only. No amount, count,
// limit or plan name is written in the two components; no Basic or Standard number is on the pricing page (R2);
// the word "credit" is nowhere; a plan lacking a benefit leaves the row blank. Run from the repo root:
//   npx jest -c libraries/nestjs-libraries/jest.config.cjs --roots '<rootDir>/apps/frontend/src' \
//     --transform '{"^.+\\.tsx?$":["ts-jest",{"isolatedModules":true,"tsconfig":{"jsx":"react-jsx","esModuleInterop":true}}]}' \
//     pricing.pages
import { readFileSync } from 'fs';
import { join } from 'path';
import { createElement } from 'react';
import { SWRConfig } from 'swr';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

// What the pages ask the backend, answered per test by `answer`.
const calls: string[] = [];
let answer: () => Response;

// One fetch for every render, as the real hook gives.
const fetchData = async (path: string) => {
  calls.push(path);
  return answer();
};
const t = (_key: string, fallback: string) => fallback;

jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  // A fetch that records each call and answers it from `answer`.
  useFetch: () => fetchData,
}));
jest.mock(
  '@gitroom/react/translation/get.transation.service.client',
  () => ({
    // Answers the English fallback of every key.
    useT: () => t,
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/site/pricing/use.pricing',
  () => jest.requireActual('./use.pricing'),
  { virtual: true }
);

import { alignRows, planHref, PricingPage } from './pricing.page';
import { DocumentationPage } from './documentation.page';
import type { PricingPlanView, PricingView } from './use.pricing';

const DIR = __dirname;
// The source of one component without its comments, so the rules read the code and not its notes.
const source = (name: string) =>
  readFileSync(join(DIR, name), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

// A plan as the server states it; the numbers here are the test's own.
const plan = (
  key: string,
  kind: PricingPlanView['kind'],
  name: string,
  big: string,
  unit: string,
  priceText: string,
  benefits: string[],
  extra: Partial<PricingPlanView> = {}
): PricingPlanView => ({
  key,
  name,
  kind,
  priceCents: 0,
  platforms: null,
  postsPerDay: 0,
  videos: 0,
  benefits,
  big,
  unit,
  priceText,
  ...extra,
});

const EDIT_LINES = ['All of AI editing', 'Posting included', 'Calendar and results'];
const VIEW: PricingView & { levels: Record<string, number> } = {
  currency: 'USD',
  levels: { basic: 777, standard: 888, heavy: 999 },
  plans: [
    plan('PLAN_0', 'free', 'Plan zero', 'Lots', 'recording', 'zero a month', ['Recording', 'Free edits']),
    plan('POST_A', 'post', 'Plan one post', '11', 'platforms', 'ten a month', ['One post', 'Recording', 'Calendar and results']),
    plan('POST_B', 'post', 'Plan two posts', 'Everything', 'platforms', 'twenty a month', ['Two posts', 'Recording', 'Calendar and results', 'Team']),
    plan('EDIT_A', 'edit', 'Edit small', '7', 'videos a month', 'thirty a month', EDIT_LINES),
    plan('EDIT_B', 'edit', 'Edit middle', '13', 'videos a month', 'forty a month', EDIT_LINES, { recommended: true }),
    plan('EDIT_C', 'edit', 'Edit large', '77', 'videos a month', 'fifty a month', EDIT_LINES),
  ],
  teamsNote: 'Need more? Write to us.',
  singleVideoText: 'Just one video? twelve.',
  docs: {
    levelsText: 'Level sentence from the server.',
    lengthText: 'Length sentence from the server.',
    carryOverText: 'Carry-over sentence from the server.',
    singleValidText: 'Single sentence from the server.',
    freeToolsText: 'Free tools sentence from the server.',
    freeEditsText: 'Free edits sentence from the server.',
  },
};

// Opens a page with a fresh SWR cache so no test sees another's data.
const open = (component: typeof PricingPage | typeof DocumentationPage) =>
  render(
    createElement(
      SWRConfig,
      { value: { provider: () => new Map(), dedupingInterval: 0 } },
      createElement(component)
    )
  );

const respond = (body: unknown, status = 200) => () =>
  new Response(JSON.stringify(body), { status });

beforeEach(() => {
  calls.length = 0;
  answer = respond(VIEW);
});

describe('the two components hold no price, count or limit', () => {
  const FILES = ['pricing.page.tsx', 'documentation.page.tsx', 'use.pricing.ts', 'public.nav.tsx'];

  it.each(FILES)('%s has no hard-coded amount', (file) => {
    expect(source(file)).not.toMatch(/\$\s?\d/);
    expect(source(file)).not.toMatch(/\d\s?\$/);
    expect(source(file)).not.toMatch(/USD|EUR|€|£/);
  });

  it.each(['pricing.page.tsx', 'documentation.page.tsx'])(
    '%s has no number inside any sentence of its own',
    (file) => {
      // Every fallback sentence of t('key', 'sentence') is free of digits.
      const sentences = [...source(file).matchAll(/t\(\s*'[a-z_]+',\s*'([^']*)'/g)].map((m) => m[1]);
      expect(sentences.length).toBeGreaterThan(3);
      for (const sentence of sentences) {
        expect(sentence).not.toMatch(/\d/);
      }
    }
  );

  it.each(FILES)('%s never says credit', (file) => {
    expect(source(file)).not.toMatch(/credit/i);
  });

  it('the pricing page names no Basic or Standard level and reads no level count', () => {
    expect(source('pricing.page.tsx')).not.toMatch(/basic|standard|levels/i);
  });

  it('there is no countdown, scarcity or timer in either page', () => {
    for (const file of ['pricing.page.tsx', 'documentation.page.tsx']) {
      expect(source(file)).not.toMatch(/setInterval|setTimeout|countdown|limited|hurry|only \w+ left|red/i);
    }
  });

  it('neither page names a language or a country', () => {
    for (const file of ['pricing.page.tsx', 'documentation.page.tsx']) {
      expect(source(file)).not.toMatch(/\b(English|Bangla|Bengali|Hindi|Arabic|Spanish|French|German)\b/i);
    }
  });
});

describe('alignRows', () => {
  it('lists every line once, in the order the plans put them', () => {
    const rows = alignRows([
      plan('A', 'post', 'a', '', '', '', ['x', 'y']),
      plan('B', 'post', 'b', '', '', '', ['w', 'x', 'y', 'z']),
    ]);
    expect(rows).toEqual(['w', 'x', 'y', 'z']);
  });

  it('is empty for no plan', () => {
    expect(alignRows([])).toEqual([]);
  });
});

describe('planHref', () => {
  it('sends the free plan to sign-up and a paid plan to billing on that plan', () => {
    expect(planHref(VIEW.plans[0])).toBe('/auth');
    expect(planHref(VIEW.plans[4])).toBe('/billing?tier=EDIT_B');
  });
});

describe('the pricing page', () => {
  it('asks the server for the pricing file and nothing else', async () => {
    open(PricingPage);
    await screen.findByTestId('pricing-plan-EDIT_A');
    expect(calls).toEqual(['/pricing']);
  });

  it('shows the edit plans first, with the server\'s names, big numbers, units and prices', async () => {
    open(PricingPage);
    for (const p of VIEW.plans.filter((x) => x.kind === 'edit')) {
      const card = await screen.findByTestId(`pricing-plan-${p.key}`);
      expect(within(card).getByTestId(`pricing-plan-${p.key}-name`).textContent).toBe(p.name);
      expect(within(card).getByTestId(`pricing-plan-${p.key}-big`).textContent).toBe(p.big);
      expect(within(card).getByTestId(`pricing-plan-${p.key}-price`).textContent).toBe(p.priceText);
      expect(card.textContent).toContain(p.unit);
    }
    expect(screen.queryByTestId('pricing-plan-PLAN_0')).toBeNull();
    expect(screen.getByTestId('pricing-tab-edit').getAttribute('aria-selected')).toBe('true');
  });

  it('marks only the recommended card', async () => {
    open(PricingPage);
    await screen.findByTestId('pricing-plan-EDIT_A');
    expect(screen.getByTestId('pricing-plan-EDIT_B').getAttribute('data-recommended')).toBe('true');
    expect(screen.getByTestId('pricing-plan-EDIT_B-recommended')).toBeTruthy();
    expect(screen.getByTestId('pricing-plan-EDIT_A').getAttribute('data-recommended')).toBe('false');
    expect(screen.queryByTestId('pricing-plan-EDIT_A-recommended')).toBeNull();
  });

  it('puts the Teams note inside the last edit card, once', async () => {
    open(PricingPage);
    const last = await screen.findByTestId('pricing-plan-EDIT_C');
    expect(within(last).getByTestId('pricing-teams-note').textContent).toBe(VIEW.teamsNote);
    expect(screen.getAllByTestId('pricing-teams-note')).toHaveLength(1);
  });

  it('ends with the cancel line and the server\'s single-video sentence', async () => {
    open(PricingPage);
    await screen.findByTestId('pricing-plan-EDIT_A');
    expect(screen.getByTestId('pricing-footer').textContent).toBe(
      `Cancel any time. ${VIEW.singleVideoText}`
    );
  });

  it('shows no Basic or Standard number', async () => {
    open(PricingPage);
    await screen.findByTestId('pricing-plan-EDIT_A');
    const text = document.body.textContent || '';
    for (const level of [VIEW.levels.basic, VIEW.levels.standard]) {
      expect(text).not.toContain(String(level));
    }
    expect(text).not.toMatch(/basic|standard/i);
  });

  it('switches to the posting plans, the free plan first', async () => {
    open(PricingPage);
    await screen.findByTestId('pricing-plan-EDIT_A');
    fireEvent.click(screen.getByTestId('pricing-tab-post'));
    const grid = await screen.findByTestId('pricing-grid-post');
    const keys = within(grid)
      .getAllByTestId(/^pricing-plan-[A-Z_]+$/)
      .map((el) => el.getAttribute('data-testid'));
    expect(keys).toEqual(['pricing-plan-PLAN_0', 'pricing-plan-POST_A', 'pricing-plan-POST_B']);
    expect(screen.queryByTestId('pricing-plan-EDIT_A')).toBeNull();
    expect(screen.queryByTestId('pricing-teams-note')).toBeNull();
    expect(screen.getByTestId('pricing-plan-PLAN_0-start').getAttribute('href')).toBe('/auth');
    expect(screen.getByTestId('pricing-plan-POST_A-start').getAttribute('href')).toBe('/billing?tier=POST_A');
  });

  it('leaves a row blank, with no hyphen, where a plan lacks the benefit', async () => {
    open(PricingPage);
    await screen.findByTestId('pricing-plan-EDIT_A');
    fireEvent.click(screen.getByTestId('pricing-tab-post'));
    const free = await screen.findByTestId('pricing-plan-PLAN_0');
    const rows = Array.from(free.querySelectorAll('li'));
    const blank = rows.filter((row) => row.getAttribute('data-has') === 'false');
    expect(rows.length).toBe(alignRows(VIEW.plans.filter((p) => p.kind !== 'edit')).length);
    expect(blank.length).toBeGreaterThan(0);
    for (const row of blank) {
      expect(row.className).toContain('invisible');
      expect(row.getAttribute('aria-hidden')).toBe('true');
    }
    expect(free.textContent).not.toMatch(/[-–—]/);
  });

  it('says so, plainly, when the server cannot be reached', async () => {
    answer = respond({}, 500);
    open(PricingPage);
    await waitFor(() => expect(screen.getByTestId('pricing-error')).toBeTruthy());
    expect(screen.queryByTestId('pricing-grid-edit')).toBeNull();
  });
});

describe('the documentation page', () => {
  it('asks the server for the pricing file and nothing else', async () => {
    open(DocumentationPage);
    await screen.findByTestId('docs-levels-text');
    expect(calls).toEqual(['/pricing']);
  });

  it('shows each number-bearing sentence exactly as the server states it', async () => {
    open(DocumentationPage);
    await screen.findByTestId('docs-levels-text');
    const text = (id: string) => screen.getByTestId(id).textContent;
    expect(text('docs-levels-text')).toBe(VIEW.docs.levelsText);
    expect(text('docs-length-text')).toBe(VIEW.docs.lengthText);
    expect(text('docs-carry-over-text')).toBe(VIEW.docs.carryOverText);
    expect(text('docs-single-text')).toBe(VIEW.docs.singleValidText);
    expect(text('docs-free-tools-text')).toBe(VIEW.docs.freeToolsText);
    expect(text('docs-free-edits-text')).toBe(VIEW.docs.freeEditsText);
  });

  it('covers cancelling, failed edits and price changes, and never mentions a tolerance', async () => {
    open(DocumentationPage);
    await screen.findByTestId('docs-levels-text');
    for (const id of ['docs-levels', 'docs-length', 'docs-keeping', 'docs-failed', 'docs-cancel', 'docs-prices', 'docs-free']) {
      expect(screen.getByTestId(id)).toBeTruthy();
    }
    expect(document.body.textContent).not.toMatch(/toleran|credit/i);
  });

  it('attributes the country database (CC BY 4.0)', async () => {
    open(DocumentationPage);
    await screen.findByTestId('docs-levels-text');
    const line = screen.getByTestId('docs-geo-attribution');
    expect(line.querySelector('a[href="https://db-ip.com"]')).toBeTruthy();
    expect(line.querySelector('a[href="https://creativecommons.org/licenses/by/4.0/"]')).toBeTruthy();
  });

  it('says so, plainly, when the server cannot be reached', async () => {
    answer = respond({}, 500);
    open(DocumentationPage);
    await waitFor(() => expect(screen.getByTestId('docs-error')).toBeTruthy());
  });
});
