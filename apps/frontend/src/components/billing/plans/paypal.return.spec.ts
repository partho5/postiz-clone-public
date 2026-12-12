/**
 * @jest-environment ./libraries/helpers/src/utils/jsdom.no.canvas.environment.cjs
 */
// TSP-16: PayPal's return to /billing?token=<orderId>: the order of the kind the page left for is confirmed
// first; the other kind is tried only when the server does not know the order. Run from the repo root:
//   npx jest -c libraries/nestjs-libraries/jest.config.cjs --roots '<rootDir>/apps/frontend/src' \
//     --transform '{"^.+\\.tsx?$":["ts-jest",{"isolatedModules":true,"tsconfig":{"jsx":"react-jsx","esModuleInterop":true}}]}' \
//     paypal.return
import { createElement } from 'react';
import { SWRConfig } from 'swr';
import { render, screen, waitFor } from '@testing-library/react';

const calls: Array<{ path: string; body?: any }> = [];
let answers: (path: string) => Response;
let search = new URLSearchParams('');
const replaced: string[] = [];
const left: string[] = [];

// One fetch for every render, as the real hook gives.
const fetchData = async (path: string, init?: { body?: string }) => {
  calls.push({ path, body: init?.body ? JSON.parse(init.body) : undefined });
  return answers(path);
};
// The English fallback with its {{values}} filled, as the real translation does.
const t = (_key: string, fallback: string, values?: Record<string, string>) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_m, name) => values?.[name] ?? '');
const router = { replace: (path: string) => replaced.push(path) };
const idempotency = { key: () => 'key-1', reset: () => {} };

jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  // A fetch that records each call and answers it from `answers`.
  useFetch: () => fetchData,
}));
jest.mock('next/navigation', () => ({
  // The query of the page, the same object every render, as the real one.
  useSearchParams: () => search,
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
    // A router that records where the screen sends the person; the same object every render.
    useWorkspaceRouter: () => router,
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
  '@gitroom/frontend/components/billing/plans/use.plans',
  () => jest.requireActual('./use.plans'),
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
jest.mock(
  '@gitroom/frontend/components/billing/videos/use.video.balance',
  () => jest.requireActual('../videos/use.video.balance'),
  { virtual: true }
);

import { PaypalReturn } from './paypal.return';

// The answer the backend gives, in the shape of the `Response` parts the screen reads.
const reply = (status: number, body?: unknown) =>
  ({
    status,
    ok: status >= 200 && status < 300,
    // Reads the body the test gave.
    json: async () => body,
  } as unknown as Response);

const NOT_OURS = reply(404, {
  code: 'ORDER_NOT_FOUND',
  message: 'This order does not exist',
});

// Opens the page on an address, with a fresh SWR cache so no test sees another's data.
const open = (query: string) => {
  search = new URLSearchParams(query);
  return render(
    createElement(
      SWRConfig,
      {
        value: {
          // A new, empty cache per mount.
          provider: () => new Map(),
          dedupingInterval: 0,
        },
      },
      createElement(PaypalReturn)
    )
  );
};

const paths = () => calls.map((c) => c.path);

beforeEach(() => {
  calls.length = 0;
  replaced.length = 0;
  left.length = 0;
  window.sessionStorage.clear();
  answers = () => reply(404);
  // Records where the screen sends the browser instead of navigating.
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, assign: (url: string) => left.push(url) },
  });
});

describe("PayPal's return", () => {
  it('confirms a video purchase and says how many videos were added', async () => {
    window.sessionStorage.setItem('billing:order', 'videos');
    answers = (path) =>
      path === '/videos/confirm'
        ? reply(200, { granted: 3, balance: {} })
        : reply(404);
    open('token=O-1&PayerID=P');

    expect((await screen.findByTestId('paypal-return')).textContent).toBe(
      'Done. Videos added to your balance: 3'
    );
    expect(calls[0]).toEqual({
      path: '/videos/confirm',
      body: { orderId: 'O-1' },
    });
    expect(paths()).toEqual(['/videos/confirm']);
    await waitFor(() => expect(replaced).toEqual(['/billing']));
  });

  it('leaves a new subscription\'s return alone: its token is not an order', async () => {
    window.sessionStorage.setItem('billing:order', 'plan');
    open('subscription_id=I-1&ba_token=BA-1&token=T-1');

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(paths()).toEqual([]);
    expect(screen.queryByTestId('paypal-return')).toBeNull();
    expect(replaced).toEqual([]);
  });

  it('confirms an upgrade first when the page left for one', async () => {
    window.sessionStorage.setItem('billing:order', 'plan');
    answers = (path) =>
      path === '/billing/plans/change/confirm'
        ? reply(200, { granted: 22, approveUrl: null })
        : reply(404);
    open('token=O-2');

    expect((await screen.findByTestId('paypal-return')).textContent).toBe(
      'Done. Videos added to your balance: 22'
    );
    expect(paths()).toEqual(['/billing/plans/change/confirm']);
  });

  it('tries the other kind when the server does not know the order under the first, and when the page remembered none', async () => {
    answers = (path) =>
      path === '/billing/plans/change/confirm'
        ? reply(200, { granted: 0, approveUrl: null })
        : NOT_OURS;
    open('token=O-3');

    expect((await screen.findByTestId('paypal-return')).textContent).toBe(
      'Done. Your plan is changed.'
    );
    expect(paths()).toEqual([
      '/videos/confirm',
      '/billing/plans/change/confirm',
    ]);
  });

  it('sends the owner to the approval PayPal still wants for the new plan', async () => {
    window.sessionStorage.setItem('billing:order', 'plan');
    answers = () =>
      reply(200, { granted: 22, approveUrl: 'https://paypal.test/approve' });
    open('token=O-4');

    await waitFor(() => expect(left).toEqual(['https://paypal.test/approve']));
  });

  it('shows the server\'s refusal as it is, and does not try the other kind for a refusal that is not "unknown order"', async () => {
    window.sessionStorage.setItem('billing:order', 'videos');
    answers = () =>
      reply(402, {
        code: 'PAYMENT_DECLINED',
        message: 'PayPal did not take the payment.',
      });
    open('token=O-5');

    expect((await screen.findByTestId('paypal-return')).textContent).toBe(
      'PayPal did not take the payment.'
    );
    expect(paths()).toEqual(['/videos/confirm']);
  });

  it('does nothing on a page opened with no token', async () => {
    open('');

    await waitFor(() => expect(calls).toHaveLength(0));
    expect(screen.queryByTestId('paypal-return')).toBeNull();
  });
});
