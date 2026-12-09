/**
 * @jest-environment ./libraries/helpers/src/utils/jsdom.no.canvas.environment.cjs
 */
// TSP-16: buying videos (C5): the picker starts at the step of the kind the server quotes (3 for an extra, 1 for a
// single video), asks the server again on every count, shows its sentence, per-video and total price, and sends
// the owner to PayPal on Pay. Run from the repo root:
//   npx jest -c libraries/nestjs-libraries/jest.config.cjs --roots '<rootDir>/apps/frontend/src' \
//     --transform '{"^.+\\.tsx?$":["ts-jest",{"isolatedModules":true,"tsconfig":{"jsx":"react-jsx","esModuleInterop":true}}]}' \
//     buy.videos
import { createElement } from 'react';
import { SWRConfig } from 'swr';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const calls: Array<{ path: string; method: string; body?: any }> = [];
let answers: (path: string, body?: any) => Response | Promise<Response>;
const left: string[] = [];

// One fetch for every render, as the real hook gives.
const fetchData = async (
  path: string,
  init?: { method?: string; body?: string }
) => {
  const body = init?.body ? JSON.parse(init.body) : undefined;
  calls.push({ path, method: init?.method ?? 'GET', body });
  return answers(path, body);
};
// The English fallback with its {{values}} filled, as the real translation does.
const t = (_key: string, fallback: string, values?: Record<string, string>) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_m, name) => values?.[name] ?? '');
const idempotency = { key: () => 'key-1', reset: () => {} };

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
  '@gitroom/frontend/components/layout/use.idempotency.key',
  () => ({
    // A fixed idempotency key.
    useIdempotencyKey: () => idempotency,
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/site/pricing/use.pricing',
  () => jest.requireActual('../../site/pricing/use.pricing'),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/videos/use.video.quote',
  () => jest.requireActual('./use.video.quote'),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/use.billing.post',
  () => jest.requireActual('../use.billing.post'),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/order.trip',
  () => jest.requireActual('../order.trip'),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/billing.format',
  () => jest.requireActual('../billing.format'),
  { virtual: true }
);

import { BuyVideos } from './buy.videos';

// The answer the backend gives, in the shape of the `Response` parts the screen reads.
const reply = (status: number, body?: unknown) =>
  ({
    status,
    ok: status >= 200 && status < 300,
    // Reads the body the test gave.
    json: async () => body,
  } as unknown as Response);

const PRICING = {
  currency: 'USD',
  video: { extrasStep: 3, singleStep: 1, buyMax: 10 },
};

// A quote the way the server states it, for the count and the kind.
const quoteOf = (kind: 'extra' | 'single', count: number) => {
  const unitPriceCents = kind === 'extra' ? 862 : 1000;
  return {
    kind,
    count,
    unitPriceCents,
    totalCents: unitPriceCents * count,
    validUntil: '2027-02-28',
    sentence:
      kind === 'extra'
        ? 'As per your active plan (Twice a week), you get every extra video for $8.62.'
        : 'One video: $10. Usable for 90 days. Includes posting.',
  };
};

// A backend of this kind; the buy answer is the test's.
const server =
  (kind: 'extra' | 'single', buy?: Response) => (path: string, body?: any) => {
    if (path === '/pricing') {
      return reply(200, PRICING);
    }
    if (path === '/videos/quote') {
      return body.count > PRICING.video.buyMax
        ? reply(400, { code: 'BAD_COUNT', message: 'Choose up to 10 videos.' })
        : reply(200, quoteOf(kind, body.count));
    }
    if (path === '/videos/buy') {
      return (
        buy ??
        reply(200, { orderId: 'o1', approveUrl: 'https://paypal.test/pay' })
      );
    }
    return reply(404);
  };

// Mounts the buy box with a fresh SWR cache so no test sees another's data.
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
      createElement(BuyVideos)
    )
  );

const quotes = () =>
  calls.filter((c) => c.path === '/videos/quote').map((c) => c.body.count);

beforeEach(() => {
  calls.length = 0;
  left.length = 0;
  window.sessionStorage.clear();
  answers = server('extra');
  // Records where the screen sends the browser instead of navigating.
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, assign: (url: string) => left.push(url) },
  });
});

describe('the picker on an edit plan', () => {
  it("starts at 3, shows the server's sentence, per-video and total price, and the last day", async () => {
    open();

    await waitFor(() =>
      expect(screen.getByTestId('buy-videos-sentence').textContent).toMatch(
        /every extra video for \$8\.62/
      )
    );
    expect(screen.getByTestId('buy-videos-count').textContent).toBe('3');
    expect(screen.getByTestId('buy-videos-unit').textContent).toBe(
      '$8.62 a video'
    );
    expect(screen.getByTestId('buy-videos-total').textContent).toBe(
      'Total $25.86'
    );
    expect(screen.getByTestId('buy-videos-valid').textContent).toMatch(
      /^Usable until /
    );
  });

  it('moves by 3 and asks the server again on every count; − stops at 3 and + at the most', async () => {
    open();
    await screen.findByTestId('buy-videos-quote');
    expect(
      (screen.getByTestId('buy-videos-less') as HTMLButtonElement).disabled
    ).toBe(true);

    fireEvent.click(screen.getByTestId('buy-videos-more'));
    await waitFor(() =>
      expect(screen.getByTestId('buy-videos-total').textContent).toBe(
        'Total $51.72'
      )
    );
    expect(screen.getByTestId('buy-videos-count').textContent).toBe('6');
    fireEvent.click(screen.getByTestId('buy-videos-more'));
    await waitFor(() =>
      expect(screen.getByTestId('buy-videos-count').textContent).toBe('9')
    );
    await waitFor(() =>
      expect(screen.getByTestId('buy-videos-total').textContent).toBe(
        'Total $77.58'
      )
    );

    expect(
      (screen.getByTestId('buy-videos-more') as HTMLButtonElement).disabled
    ).toBe(true);
    expect(quotes()).toEqual([3, 6, 9]);
  });
});

describe('the picker with no plan', () => {
  it('starts at 1 and moves by 1, at the single video price', async () => {
    answers = server('single');
    open();

    await waitFor(() =>
      expect(screen.getByTestId('buy-videos-count').textContent).toBe('1')
    );
    await waitFor(() =>
      expect(screen.getByTestId('buy-videos-sentence').textContent).toMatch(
        /^One video: \$10\./
      )
    );
    expect(screen.getByTestId('buy-videos-total').textContent).toBe(
      'Total $10.00'
    );
    fireEvent.click(screen.getByTestId('buy-videos-more'));

    await waitFor(() =>
      expect(screen.getByTestId('buy-videos-count').textContent).toBe('2')
    );
    await waitFor(() =>
      expect(screen.getByTestId('buy-videos-total').textContent).toBe(
        'Total $20.00'
      )
    );
  });
});

describe('paying', () => {
  it('buys the quoted count, remembers the trip is for videos, and sends the owner to PayPal', async () => {
    open();
    await screen.findByTestId('buy-videos-quote');
    fireEvent.click(screen.getByTestId('buy-videos-more'));
    await waitFor(() =>
      expect(screen.getByTestId('buy-videos-total').textContent).toBe(
        'Total $51.72'
      )
    );

    fireEvent.click(screen.getByTestId('buy-videos-pay'));

    await waitFor(() => expect(left).toEqual(['https://paypal.test/pay']));
    expect(calls.find((c) => c.path === '/videos/buy')!.body).toEqual({
      count: 6,
    });
    expect(window.sessionStorage.getItem('billing:order')).toBe('videos');
  });

  it("shows the server's refusal as it is, and goes nowhere", async () => {
    answers = server(
      'extra',
      reply(403, {
        code: 'NOT_ACCOUNT_OWNER',
        message: 'Only the account owner can buy videos',
      })
    );
    open();
    await screen.findByTestId('buy-videos-quote');

    fireEvent.click(screen.getByTestId('buy-videos-pay'));

    expect((await screen.findByTestId('buy-videos-message')).textContent).toBe(
      'Only the account owner can buy videos'
    );
    expect(left).toEqual([]);
    expect(window.sessionStorage.getItem('billing:order')).toBeNull();
  });

  it('writes no word credit', async () => {
    const view = open();
    await screen.findByTestId('buy-videos-quote');

    expect(view.container.textContent).not.toMatch(/credit/i);
  });
});
