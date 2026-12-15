/**
 * @jest-environment ./libraries/helpers/src/utils/jsdom.no.canvas.environment.cjs
 */
// TSP-16 / TSU-02: "Video usage details" (C4): each line with its whole count, date, recording name and length; the
// next page by the server's cursor. Run from the repo root:
//   npx jest -c libraries/nestjs-libraries/jest.config.cjs --roots '<rootDir>/apps/frontend/src' \
//     --transform '{"^.+\\.tsx?$":["ts-jest",{"isolatedModules":true,"tsconfig":{"jsx":"react-jsx","esModuleInterop":true}}]}' \
//     video.history
import { createElement } from 'react';
import { SWRConfig } from 'swr';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';

const calls: string[] = [];
let answers: (path: string) => Response;

// One fetch for every render, as the real hook gives.
const fetchData = async (path: string) => {
  calls.push(path);
  return answers(path);
};
const t = (_key: string, fallback: string) => fallback;

jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  // A fetch that records each call and answers it from `answers`.
  useFetch: () => fetchData,
}));
jest.mock(
  '@gitroom/react/form/button',
  () => ({
    // A plain button standing in for the design-system one.
    Button: (props: any) =>
      require('react').createElement(
        'button',
        {
          onClick: props.onClick,
          disabled: props.disabled,
          'data-testid': props['data-testid'],
        },
        props.children
      ),
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/react/translation/get.transation.service.client',
  () => ({
    // Answers the English fallback of every key.
    useT: () => t,
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/layout/loading',
  () => ({
    // The loading mark.
    LoadingComponent: () =>
      require('react').createElement('div', { 'data-testid': 'loading' }),
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/layout/workspace.navigation',
  () => ({
    // A plain link standing in for the workspace one.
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
  '@gitroom/frontend/components/site/pricing/use.pricing',
  () => jest.requireActual('../../site/pricing/use.pricing'),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/videos/use.video.history',
  () => jest.requireActual('./use.video.history'),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/billing.format',
  () => jest.requireActual('../billing.format'),
  { virtual: true }
);

import { VideoHistory } from './video.history';

// The answer the backend gives, in the shape of the `Response` parts the screen reads.
const reply = (status: number, body?: unknown) =>
  ({
    status,
    ok: status >= 200 && status < 300,
    // Reads the body the test gave.
    json: async () => body,
  } as unknown as Response);

const FIRST = {
  items: [
    {
      at: '2026-12-08T10:02:00Z',
      kind: 'used',
      videos: 0.7,
      count: 1,
      editId: 'edit-1',
      level: 'basic',
      title: '3 mistakes new coaches make',
      length: '2:10',
      pending: false,
    },
    {
      at: '2026-12-07T09:00:00Z',
      kind: 'given_back',
      videos: 0.7,
      count: 1,
      title: 'A retake',
      length: '1:00',
      pending: false,
    },
    {
      at: '2026-12-06T09:00:00Z',
      kind: 'bought',
      videos: 3,
      count: 3,
      priceCents: 2586,
    },
  ],
  nextCursor: 'cursor-2',
};
const SECOND = {
  items: [
    { at: '2026-11-30T09:00:00Z', kind: 'expired', videos: 1.4, count: 1 },
    // Too small to count: never shown
    { at: '2026-11-29T09:00:00Z', kind: 'expired', videos: 0.3, count: 0 },
  ],
  nextCursor: null,
};

// A backend with these pages.
const server = (path: string) => {
  if (path === '/pricing') {
    return reply(200, { currency: 'USD' });
  }
  if (path === '/videos/history') {
    return reply(200, FIRST);
  }
  if (path === '/videos/history?cursor=cursor-2') {
    return reply(200, SECOND);
  }
  return reply(404);
};

// Mounts the history with a fresh SWR cache so no test sees another's data.
const open = () =>
  render(
    createElement(
      SWRConfig,
      {
        value: {
          // A new, empty cache per mount.
          provider: () => new Map(),
          dedupingInterval: 0,
        },
      },
      createElement(VideoHistory)
    )
  );

beforeEach(() => {
  calls.length = 0;
  answers = server;
});

describe('where my videos went', () => {
  it('lists every line with its whole count, name and length, and the price of a purchase', async () => {
    open();

    const rows = await screen.findAllByTestId('video-history-row');
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByTestId('video-history-title').textContent).toBe(
      'Used · 3 mistakes new coaches make'
    );
    expect(
      within(rows[0]).getByTestId('video-history-videos').textContent
    ).toBe('−1');
    expect(
      within(rows[0]).getByTestId('video-history-meta').textContent
    ).toContain('2:10');
    expect(within(rows[1]).getByTestId('video-history-title').textContent).toBe(
      'Given back · A retake'
    );
    expect(
      within(rows[1]).getByTestId('video-history-videos').textContent
    ).toBe('+1');
    await waitFor(() =>
      expect(
        within(rows[2]).getByTestId('video-history-meta').textContent
      ).toContain('$25.86')
    );
    expect(
      within(rows[2]).getByTestId('video-history-videos').textContent
    ).toBe('+3');
  });

  it("loads the next page with the server's cursor, and offers no more after the last", async () => {
    open();
    fireEvent.click(await screen.findByTestId('video-history-more'));

    await waitFor(() =>
      expect(screen.getAllByTestId('video-history-row')).toHaveLength(4)
    );
    expect(calls).toContain('/videos/history?cursor=cursor-2');
    expect(
      screen.getAllByTestId('video-history-row')[3].getAttribute('data-kind')
    ).toBe('expired');
    expect(screen.queryByTestId('video-history-more')).toBeNull();
  });

  it('shows whole videos only, and hides a row of 0 videos', async () => {
    open();
    fireEvent.click(await screen.findByTestId('video-history-more'));
    await waitFor(() =>
      expect(screen.getAllByTestId('video-history-row')).toHaveLength(4)
    );

    const amounts = screen
      .getAllByTestId('video-history-videos')
      .map((node) => node.textContent);
    expect(amounts).toEqual(['−1', '+1', '+3', '−1']);
    amounts.forEach((amount) => expect(amount).not.toMatch(/[.,]\d/));
  });

  it('says so when nothing has been used, and when the history cannot be loaded', async () => {
    answers = (path) =>
      path === '/videos/history'
        ? reply(200, { items: [], nextCursor: null })
        : reply(200, { currency: 'USD' });
    const view = open();
    await screen.findByTestId('video-history-empty');
    view.unmount();

    answers = (path) =>
      path === '/videos/history' ? reply(500) : reply(200, { currency: 'USD' });
    open();
    await screen.findByTestId('video-history-error');
  });

  it('writes no word credit', async () => {
    const view = open();
    await screen.findAllByTestId('video-history-row');

    expect(view.container.textContent).not.toMatch(/credit/i);
  });
});
