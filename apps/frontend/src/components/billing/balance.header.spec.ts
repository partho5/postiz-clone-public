/**
 * @jest-environment ./libraries/helpers/src/utils/jsdom.no.canvas.environment.cjs
 */
// TSP-16: the app header's counts: "N videos left" from C3 and, on a posting plan only, "x of y posts today"
// from C9. Every number is the server's. Run from the repo root:
//   npx jest -c libraries/nestjs-libraries/jest.config.cjs --roots '<rootDir>/apps/frontend/src' \
//     --transform '{"^.+\\.tsx?$":["ts-jest",{"isolatedModules":true,"tsconfig":{"jsx":"react-jsx","esModuleInterop":true}}]}' \
//     balance.header
import { createElement } from 'react';
import { SWRConfig } from 'swr';
import { render, screen, waitFor } from '@testing-library/react';

let answers: (path: string) => Response;

// One fetch for every render, as the real hook gives.
const fetchData = async (path: string) => answers(path);
// The English fallback with its {{values}} filled, as the real translation does.
const t = (_key: string, fallback: string, values?: Record<string, unknown>) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_m, name) =>
    String(values?.[name] ?? '')
  );

jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  // Answers each path from `answers`.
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
  '@gitroom/frontend/components/layout/workspace.navigation',
  () => ({
    // A plain anchor keeping the href and test id.
    WorkspaceLink: (props: any) =>
      require('react').createElement(
        'a',
        { href: props.href, 'data-testid': props['data-testid'] },
        props.children
      ),
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/videos/use.video.balance',
  () => jest.requireActual('./videos/use.video.balance'),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/use.posts.today',
  () => jest.requireActual('./use.posts.today'),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/site/pricing/use.pricing',
  () => jest.requireActual('../site/pricing/use.pricing'),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/billing.format',
  () => jest.requireActual('./billing.format'),
  { virtual: true }
);

import { BalanceHeader } from './balance.header';

// The answer the backend gives, in the shape of the `Response` parts the hooks read.
const reply = (status: number, body?: unknown) =>
  ({
    status,
    ok: status >= 200 && status < 300,
    // Reads the body the test gave.
    json: async () => body,
  } as unknown as Response);

// The three answers the header reads.
const serve = (plan: string, whole: number, used: number, limit: number) => {
  answers = (path) => {
    if (path === '/videos/balance') {
      return reply(200, { plan, whole });
    }
    if (path === '/posts/today') {
      return reply(200, { used, limit, resetsAt: '' });
    }
    return reply(200, {
      plans: [
        { key: 'PLAN_0', kind: 'free' },
        { key: 'PLAN_2', kind: 'post' },
        { key: 'PLAN_5', kind: 'edit' },
      ],
    });
  };
};

// A fresh SWR cache for every mount.
const mount = () =>
  render(
    createElement(
      SWRConfig,
      { value: { provider: () => new Map(), dedupingInterval: 0 } },
      createElement(BalanceHeader)
    )
  );

describe('BalanceHeader', () => {
  it('shows the videos left, linking to billing', async () => {
    serve('PLAN_5', 11, 1, 5);
    mount();

    const left = await screen.findByTestId('header-videos-left');
    expect(left.textContent).toBe('11 videos left');
    expect(left.getAttribute('href')).toBe('/billing');
  });

  it('adds today posts on a posting plan', async () => {
    serve('PLAN_2', 0, 1, 2);
    mount();

    const posts = await screen.findByTestId('header-posts-today');
    expect(posts.textContent).toBe('1 of 2 posts today');
  });

  it.each(['PLAN_0', 'PLAN_5'])('shows no posts line on %s', async (plan) => {
    serve(plan, 1, 0, plan === 'PLAN_0' ? 0 : 5);
    mount();

    await screen.findByTestId('header-videos-left');
    await waitFor(() =>
      expect(screen.queryByTestId('header-posts-today')).toBeNull()
    );
  });

  it('shows nothing when the server gives no balance', async () => {
    answers = () => reply(500);
    const { container } = mount();

    await waitFor(() => expect(container.textContent).toBe(''));
  });
});
