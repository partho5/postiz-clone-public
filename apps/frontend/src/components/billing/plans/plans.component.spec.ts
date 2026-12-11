/**
 * @jest-environment ./libraries/helpers/src/utils/jsdom.no.canvas.environment.cjs
 */
// api.entitlements (E4), the plans page the mobile app's upgrade link opens (/billing?tier=<KEY>): the card the
// link names is highlighted and scrolled to, each card lists its app features, and once the plan is confirmed
// the page says the person may go back to the app (with a button on Android). Run from the repo root:
//   npx jest -c libraries/nestjs-libraries/jest.config.cjs --roots '<rootDir>/apps/frontend/src' \
//     --transform '{"^.+\\.tsx?$":["ts-jest",{"isolatedModules":true,"tsconfig":{"jsx":"react-jsx","esModuleInterop":true}}]}' \
//     plans.component
import { createElement } from 'react';
import { SWRConfig } from 'swr';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';

// What the screen asks the backend, answered per test by `answers` (a promise lets a test hold an answer back).
const calls: Array<{ path: string; method: string; body?: any }> = [];
let answers: (path: string, method: string) => Response | Promise<Response>;
// The address the page was opened on.
let search = new URLSearchParams('');
// Where the screen sent the browser (PayPal's approval, the app), and where it sent the router.
const left: string[] = [];
const replaced: string[] = [];
// The cards scrolled into view, in order.
const scrolled: Element[] = [];

// One fetch for every render, as the real hook gives.
const fetchData = async (
  path: string,
  init?: { method?: string; body?: string }
) => {
  const method = init?.method ?? 'GET';
  calls.push({
    path,
    method,
    body: init?.body ? JSON.parse(init.body) : undefined,
  });
  return answers(path, method);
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
  '@gitroom/react/toaster/toaster',
  () => ({
    // The toaster the screen shows its messages through.
    useToaster: () => ({ show: () => {} }),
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
      require('react').createElement('div', null, 'loading'),
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/layout/workspace.navigation',
  () => ({
    // A router that records where the screen sends the person; the same object every render, as the real one.
    useWorkspaceRouter: () => router,
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/layout/use.idempotency.key',
  () => ({
    // A fixed idempotency key; renewing it does nothing.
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
  '@gitroom/frontend/components/billing/billing.format',
  () => jest.requireActual('../billing.format'),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/order.trip',
  () => jest.requireActual('../order.trip'),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/videos/use.video.balance',
  () => jest.requireActual('../videos/use.video.balance'),
  { virtual: true }
);

import { PlansComponent } from './plans.component';

const DONE = 'Done. You can go back to the app.';
const BACK = 'Back to the app';
const INTENT =
  'intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=com.jovoc.facecampresentationrecorder;end';
const MARKER = 'billing:upgrade';

// The server's preview of an upgrade (C6).
const UP = {
  direction: 'up',
  payNowCents: 14100,
  videosNow: 22,
  nextChargeCents: 21000,
  nextChargeAt: '2027-01-03',
  sentence:
    'Pay $141 now and get 22 more videos today. From 3 Jan, $210 a month.',
};
const DOWN = {
  direction: 'down',
  payNowCents: 0,
  videosNow: 0,
  nextChargeCents: 900,
  nextChargeAt: '2027-01-03',
  sentence:
    'From 3 Jan you move to Starter, $9 a month. Every video you have stays.',
};

const BASE_FEATURES = [
  'pen',
  'board',
  'website_slide',
  'youtube_slide',
  'auto_publish',
];
const MID_FEATURES = [...BASE_FEATURES, 'calendar', 'ai_post_text'];
const TOP_FEATURES = [...MID_FEATURES, 'bg_replace', 'bg_custom'];

const tiers = [
  {
    key: 'PLAN_1',
    name: 'Starter',
    priceCents: 900,
    currency: 'USD',
    videos: 4,
    features: MID_FEATURES,
  },
  {
    key: 'PLAN_2',
    name: 'Pro',
    priceCents: 2900,
    currency: 'USD',
    videos: 8,
    features: TOP_FEATURES,
  },
  {
    key: 'PLAN_5',
    name: 'Agency',
    priceCents: 7900,
    currency: 'USD',
    videos: 15,
    features: TOP_FEATURES,
  },
];

// The answer the backend gives, in the shape of the `Response` parts the screen reads (jsdom has none).
const reply = (status: number, body?: unknown) =>
  ({
    status,
    ok: status >= 200 && status < 300,
    // Reads the body the test gave.
    json: async () => body,
  } as unknown as Response);

const subscription = (status: string, extra: object = {}) => ({
  accountId: 'a1',
  provider: 'paypal',
  planKey: 'PLAN_2',
  status,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  pendingPlanKey: null,
  ...extra,
});

// A backend with the given tiers; the confirm, subscribe and change answers are the test's.
const server =
  (state: {
    tiers?: object[];
    current?: object | null;
    confirm?: Response | Promise<Response>;
    subscribe?: Response;
    preview?: Response;
    change?: Response;
  }) =>
  (path: string, method: string) => {
    if (path === '/billing/plans' && method === 'GET') {
      return reply(200, {
        tiers: state.tiers ?? tiers,
        current: state.current ?? null,
      });
    }
    if (path === '/billing/plans/change/preview') {
      return state.preview ?? reply(200, UP);
    }
    if (path === '/billing/plans/change') {
      return (
        state.change ??
        reply(200, { approveUrl: 'https://paypal.test/pay', preview: UP })
      );
    }
    if (path === '/billing/plans/confirm') {
      return state.confirm ?? reply(200, subscription('ACTIVE'));
    }
    if (path === '/billing/plans/subscribe') {
      return (
        state.subscribe ??
        reply(200, {
          approveUrl: 'https://paypal.test/approve',
          subscriptionId: 'I-1',
        })
      );
    }
    return reply(404);
  };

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
      createElement(PlansComponent)
    )
  );
};

// The card of a tier, found by its name.
const card = (name: string) =>
  screen.getByText(name).parentElement as HTMLElement;

// The text of the lines in a card's feature list.
const listed = (name: string) =>
  within(card(name))
    .queryAllByRole('listitem')
    .map((item) => item.textContent);

beforeEach(() => {
  calls.length = 0;
  left.length = 0;
  replaced.length = 0;
  scrolled.length = 0;
  answers = server({});
  window.sessionStorage.clear();
  // jsdom has no layout, so no scrolling; this records which card was brought into view.
  (window.HTMLElement.prototype as any).scrollIntoView = function (
    this: Element
  ) {
    scrolled.push(this);
  };
  // Records where the screen sends the browser instead of navigating.
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      ...window.location,
      assign: (url: string) => left.push(url),
    },
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('the card the link names', () => {
  it('is highlighted and brought into view, and no other card is', async () => {
    open('tier=PLAN_2');

    await screen.findByText('Pro');

    expect(card('Pro').className).toContain('ring-btnPrimary');
    expect(card('Starter').className).not.toContain('ring-btnPrimary');
    expect(card('Agency').className).not.toContain('ring-btnPrimary');
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0]).toBe(card('Pro'));
  });

  it('is found whatever the letter case of the tier in the address', async () => {
    open('tier=plan_5');

    await screen.findByText('Agency');

    expect(card('Agency').className).toContain('ring-btnPrimary');
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0]).toBe(card('Agency'));
  });

  it('is none, and nothing scrolls, when the address names no tier or an unknown one', async () => {
    for (const query of ['', 'tier=', 'tier=platinum', 'tier=PLAN_0']) {
      const view = open(query);
      await screen.findByText('Pro');

      for (const name of ['Starter', 'Pro', 'Agency']) {
        expect(card(name).className).not.toContain('ring-btnPrimary');
      }
      expect(scrolled).toEqual([]);
      view.unmount();
    }
  });
});

describe('the two kinds of plan', () => {
  // A backend with one posting plan beside the video plans.
  const mixed = () =>
    server({ tiers: [{ ...tiers[0], videos: 0 }, tiers[1], tiers[2]] });

  it('shows one kind at a time, the video plans first, and the other on its tab', async () => {
    answers = mixed();
    open('');
    await screen.findByText('Pro');

    expect(screen.queryByTestId('plan-card-PLAN_1')).toBeNull();
    fireEvent.click(screen.getByTestId('plans-tab-posting'));
    expect(screen.getByTestId('plan-card-PLAN_1')).toBeTruthy();
    expect(screen.queryByTestId('plan-card-PLAN_2')).toBeNull();
  });

  it('opens on the kind of the plan the link names', async () => {
    answers = mixed();
    open('tier=PLAN_1');
    await screen.findByText('Starter');

    expect(screen.queryByTestId('plan-card-PLAN_2')).toBeNull();
  });

  it('says which plan a scheduled move goes to when it is on the other tab', async () => {
    answers = server({
      tiers: [{ ...tiers[0], videos: 0 }, tiers[1], tiers[2]],
      current: subscription('ACTIVE', { pendingPlanKey: 'PLAN_1' }),
    });
    open('');
    await screen.findByText('Pro');

    expect(screen.getByTestId('plans-moving-elsewhere')).toBeTruthy();
    fireEvent.click(screen.getByTestId('plans-tab-posting'));
    expect(screen.queryByTestId('plans-moving-elsewhere')).toBeNull();
  });

  it('does not jump to the linked card again after a tab change', async () => {
    answers = mixed();
    open('tier=PLAN_2');
    await screen.findByText('Pro');

    fireEvent.click(screen.getByTestId('plans-tab-posting'));
    fireEvent.click(screen.getByTestId('plans-tab-video'));
    expect(scrolled).toHaveLength(1);
  });

  it('has no tabs when every plan is of one kind', async () => {
    open('');
    await screen.findByText('Pro');

    expect(screen.queryByRole('tablist')).toBeNull();
  });
});

describe('the features on a card', () => {
  it('lists the features of the tier by name, in the order the server gives them', async () => {
    open('');
    await screen.findByText('Pro');

    expect(listed('Starter')).toEqual([
      'Pen',
      'Drawing board',
      'Website slides',
      'YouTube slides',
      'Auto publish',
      'Calendar',
      'Post text written for you',
    ]);
    expect(listed('Pro')).toEqual([
      ...listed('Starter'),
      'Background replace',
      'Custom backgrounds',
    ]);
  });

  it('keeps a paid feature off the cards below the plan that unlocks it', async () => {
    open('');
    await screen.findByText('Pro');

    expect(
      within(card('Starter')).queryByText('Background replace')
    ).toBeNull();
    expect(within(card('Pro')).getByText('Background replace')).toBeTruthy();
    expect(within(card('Agency')).getByText('Background replace')).toBeTruthy();
  });

  it('skips a feature the page has no name for, and shows no list for a tier with none', async () => {
    answers = server({
      tiers: [
        { ...tiers[0], features: ['pen', 'a_future_feature'] },
        { ...tiers[1], features: [] },
        { ...tiers[2], features: undefined },
      ],
    });
    open('');
    await screen.findByText('Pro');

    expect(listed('Starter')).toEqual(['Pen']);
    expect(listed('Pro')).toEqual([]);
    expect(listed('Agency')).toEqual([]);
  });
});

describe('the note that the person may go back to the app', () => {
  const confirmCalls = () =>
    calls.filter((c) => c.path === '/billing/plans/confirm');

  it('shows after the plan is confirmed when the address carries ?tier=, and only then', async () => {
    let release!: (response: Response) => void;
    answers = server({
      confirm: new Promise<Response>((resolve) => (release = resolve)),
    });
    open('subscription_id=I-1&tier=PLAN_2');

    await screen.findByText('Pro');
    await waitFor(() => expect(confirmCalls()).toHaveLength(1));
    expect(screen.queryByText(DONE)).toBeNull();

    release(reply(200, subscription('ACTIVE')));

    await screen.findByText(DONE);
    expect(confirmCalls()[0].body).toEqual({ subscriptionId: 'I-1' });
    expect(replaced).toEqual(['/billing']);
  });

  it("shows after the plan is confirmed when the page was left for PayPal from the app's link", async () => {
    window.sessionStorage.setItem(MARKER, String(Date.now() - 60 * 1000));
    open('subscription_id=I-1');

    await screen.findByText(DONE);
    expect(window.sessionStorage.getItem(MARKER)).toBeNull();
  });

  it('does not show for a trip that took longer than half an hour, and forgets it', async () => {
    window.sessionStorage.setItem(MARKER, String(Date.now() - 31 * 60 * 1000));
    open('subscription_id=I-1');

    await waitFor(() => expect(replaced).toEqual(['/billing']));
    expect(screen.queryByText(DONE)).toBeNull();
    expect(window.sessionStorage.getItem(MARKER)).toBeNull();
  });

  it('does not show for an ordinary return from PayPal, with no link and no marker', async () => {
    open('subscription_id=I-1');

    await waitFor(() => expect(replaced).toEqual(['/billing']));
    expect(screen.queryByText(DONE)).toBeNull();
  });

  it('does not show on the page itself, whatever the link or the marker: no confirm has happened', async () => {
    window.sessionStorage.setItem(MARKER, String(Date.now()));
    open('tier=PLAN_2');

    await screen.findByText('Pro');
    expect(screen.queryByText(DONE)).toBeNull();
    expect(confirmCalls()).toHaveLength(0);
  });

  it('does not show when the confirm was refused, whatever the link or the marker', async () => {
    answers = server({
      confirm: reply(403, {
        code: 'NOT_ACCOUNT_OWNER',
        message: 'Only the account owner can manage the plan',
      }),
    });
    window.sessionStorage.setItem(MARKER, String(Date.now()));
    open('subscription_id=I-1&tier=PLAN_2');

    await screen.findByText('Only the account owner can manage the plan');
    await waitFor(() => expect(replaced).toEqual(['/billing']));
    expect(screen.queryByText(DONE)).toBeNull();
  });

  it('does not show when the confirm answered but the plan is not active yet', async () => {
    answers = server({ confirm: reply(200, subscription('APPROVAL_PENDING')) });
    open('subscription_id=I-1&tier=PLAN_2');

    await waitFor(() => expect(replaced).toEqual(['/billing']));
    expect(screen.queryByText(DONE)).toBeNull();
  });

  it('never says pay or buy', async () => {
    open('subscription_id=I-1&tier=PLAN_2');

    const note = (await screen.findByText(DONE)).parentElement!;

    expect(note.textContent).not.toMatch(
      /\b(pay|paid|payment|buy|bought|purchase)/i
    );
  });
});

describe("the record that the person left for PayPal from the app's link", () => {
  it('is written when the person subscribes from a page opened on ?tier=', async () => {
    open('tier=PLAN_2');
    await screen.findByText('Pro');

    fireEvent.click(within(card('Pro')).getByText('Subscribe'));

    await waitFor(() => expect(left).toEqual(['https://paypal.test/approve']));
    expect(
      calls.find((c) => c.path === '/billing/plans/subscribe')!.body
    ).toEqual({ planKey: 'PLAN_2' });
    expect(
      Date.now() - Number(window.sessionStorage.getItem(MARKER))
    ).toBeLessThan(60 * 1000);
  });

  it('is not written when the page was opened without ?tier=', async () => {
    open('');
    await screen.findByText('Pro');

    fireEvent.click(within(card('Pro')).getByText('Subscribe'));

    await waitFor(() => expect(left).toEqual(['https://paypal.test/approve']));
    expect(window.sessionStorage.getItem(MARKER)).toBeNull();
  });

  it('is not written when the subscribe was refused', async () => {
    answers = server({
      subscribe: reply(409, {
        code: 'ALREADY_SUBSCRIBED',
        message: 'Already subscribed',
      }),
    });
    open('tier=PLAN_2');
    await screen.findByText('Pro');

    fireEvent.click(within(card('Pro')).getByText('Subscribe'));

    await screen.findByText('Already subscribed');
    expect(left).toEqual([]);
    expect(window.sessionStorage.getItem(MARKER)).toBeNull();
  });
});

describe('the button back to the app', () => {
  const android =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
  const desktop =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

  it("is on the note on Android, and opens the app's launcher by its package, with no data", async () => {
    jest.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(android);
    open('subscription_id=I-1&tier=PLAN_2');

    fireEvent.click(await screen.findByText(BACK));

    expect(left).toEqual([INTENT]);
    expect(INTENT).toContain('package=com.jovoc.facecampresentationrecorder');
    expect(INTENT).toContain('action=android.intent.action.MAIN');
    expect(INTENT).toContain('category=android.intent.category.LAUNCHER');
    expect(INTENT.startsWith('intent:#Intent;')).toBe(true);
  });

  it('is not shown on other platforms; the note is', async () => {
    jest.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(desktop);
    open('subscription_id=I-1&tier=PLAN_2');

    await screen.findByText(DONE);

    expect(screen.queryByText(BACK)).toBeNull();
  });

  it('is not shown before the plan is confirmed, even on Android', async () => {
    jest.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(android);
    open('tier=PLAN_2');

    await screen.findByText('Pro');

    expect(screen.queryByText(BACK)).toBeNull();
  });
});

describe('changing the plan', () => {
  const active = subscription('ACTIVE', {
    planKey: 'PLAN_1',
    currentPeriodEnd: '2027-01-03T00:00:00Z',
  });
  const previews = () =>
    calls.filter((c) => c.path === '/billing/plans/change/preview');
  const changes = () => calls.filter((c) => c.path === '/billing/plans/change');

  it("shows the server's sentence and amounts first, and sends nobody to PayPal yet", async () => {
    answers = server({ current: active });
    open('');
    await screen.findByText('Pro');

    fireEvent.click(within(card('Pro')).getByText('Switch to this plan'));

    expect(
      (await screen.findByTestId('plan-review-sentence')).textContent
    ).toBe(UP.sentence);
    expect(previews()[0].body).toEqual({ planKey: 'PLAN_2' });
    expect(screen.getByTestId('plan-review-pay-now').textContent).toBe(
      'Pay now $141.00'
    );
    expect(screen.getByTestId('plan-review-videos-now').textContent).toBe(
      'Videos added today: 22'
    );
    expect(screen.getByTestId('plan-review-next-charge').textContent).toContain(
      '$210.00'
    );
    expect(changes()).toHaveLength(0);
    expect(left).toEqual([]);
  });

  it('goes to PayPal on confirm, after remembering that the trip is for a plan', async () => {
    answers = server({ current: active });
    open('');
    await screen.findByText('Pro');
    fireEvent.click(within(card('Pro')).getByText('Switch to this plan'));

    fireEvent.click(await screen.findByTestId('plan-review-confirm'));

    await waitFor(() => expect(left).toEqual(['https://paypal.test/pay']));
    expect(changes()[0].body).toEqual({ planKey: 'PLAN_2' });
    expect(window.sessionStorage.getItem('billing:order')).toBe('plan');
  });

  it('shows a downgrade with no amounts to pay, and confirms it without PayPal when there is nothing to approve', async () => {
    answers = server({
      current: active,
      preview: reply(200, DOWN),
      change: reply(200, { approveUrl: null, preview: DOWN }),
    });
    open('');
    await screen.findByText('Starter');
    fireEvent.click(within(card('Agency')).getByText('Switch to this plan'));

    await screen.findByTestId('plan-review');
    expect(screen.queryByTestId('plan-review-pay-now')).toBeNull();
    expect(screen.queryByTestId('plan-review-videos-now')).toBeNull();
    fireEvent.click(screen.getByTestId('plan-review-confirm'));

    await waitFor(() => expect(screen.queryByTestId('plan-review')).toBeNull());
    expect(left).toEqual([]);
  });

  it('goes back without changing anything', async () => {
    answers = server({ current: active });
    open('');
    await screen.findByText('Pro');
    fireEvent.click(within(card('Pro')).getByText('Switch to this plan'));

    fireEvent.click(await screen.findByTestId('plan-review-back'));

    expect(screen.queryByTestId('plan-review')).toBeNull();
    expect(changes()).toHaveLength(0);
  });

  it("shows the server's refusal as it is", async () => {
    answers = server({
      current: active,
      preview: reply(409, {
        code: 'SAME_PLAN',
        message: 'You are on this plan already.',
      }),
    });
    open('');
    await screen.findByText('Pro');

    fireEvent.click(within(card('Pro')).getByText('Switch to this plan'));

    expect((await screen.findByTestId('plans-message')).textContent).toBe(
      'You are on this plan already.'
    );
  });

  it('opens the preview of the plan the pricing page linked to, for a subscriber', async () => {
    answers = server({ current: active });
    open('tier=PLAN_2');

    expect(
      (await screen.findByTestId('plan-review-sentence')).textContent
    ).toBe(UP.sentence);
    expect(previews()).toHaveLength(1);
  });

  it('does not open a preview for the plan the subscriber is on', async () => {
    answers = server({ current: active });
    open('tier=PLAN_1');
    await screen.findByText('Pro');
    expect(previews()).toHaveLength(0);
  });

  it('shows a scheduled move on the plan it goes to, and lets the owner stay', async () => {
    answers = server({
      current: subscription('ACTIVE', {
        planKey: 'PLAN_2',
        pendingPlanKey: 'PLAN_1',
        currentPeriodEnd: '2027-01-03T00:00:00Z',
      }),
    });
    open('');
    await screen.findByText('Starter');

    expect(
      within(card('Starter')).getByTestId('plan-moving-PLAN_1')
    ).toBeTruthy();
    expect(
      within(card('Starter')).queryByTestId('plan-change-PLAN_1')
    ).toBeNull();
    fireEvent.click(within(card('Pro')).getByTestId('plan-stay-PLAN_2'));
    await screen.findByTestId('plan-review');
    expect(previews()[0].body).toEqual({ planKey: 'PLAN_2' });
  });

  it('keeps the word credit out of every screen text', async () => {
    answers = server({ current: subscription('EXPIRED') });
    const view = open('');
    await screen.findByText('Pro');

    expect(view.container.textContent).not.toMatch(/credit/i);
  });
});
