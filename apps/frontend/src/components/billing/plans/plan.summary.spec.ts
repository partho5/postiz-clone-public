/**
 * @jest-environment ./libraries/helpers/src/utils/jsdom.no.canvas.environment.cjs
 */
// TSP-16: the plan summary of the billing page: the plan, "N videos left", the groups with their dates, the next
// charge, a scheduled move, and Cancel in two steps. Run from the repo root:
//   npx jest -c libraries/nestjs-libraries/jest.config.cjs --roots '<rootDir>/apps/frontend/src' \
//     --transform '{"^.+\\.tsx?$":["ts-jest",{"isolatedModules":true,"tsconfig":{"jsx":"react-jsx","esModuleInterop":true}}]}' \
//     plan.summary
import { createElement } from 'react';
import { SWRConfig } from 'swr';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const calls: Array<{ path: string; method: string }> = [];
let answers: (path: string, method: string) => Response | Promise<Response>;

// One fetch for every render, as the real hook gives.
const fetchData = async (path: string, init?: { method?: string }) => {
  const method = init?.method ?? 'GET';
  calls.push({ path, method });
  return answers(path, method);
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

import { PlanSummary } from './plan.summary';

// The answer the backend gives, in the shape of the `Response` parts the screen reads.
const reply = (status: number, body?: unknown) =>
  ({
    status,
    ok: status >= 200 && status < 300,
    // Reads the body the test gave.
    json: async () => body,
  } as unknown as Response);

const BALANCE = {
  whole: 11,
  exact: 11.3,
  plan: 'PLAN_5',
  planName: 'Twice a week',
  postTier: 3,
  groups: [
    { whole: 4, until: '2027-01-31', kind: 'carry_over' },
    { whole: 7, until: '2027-02-28', kind: 'this_month' },
  ],
  trialLeft: 0,
  extraUnitPriceCents: 862,
  nextCharge: { cents: 6900, at: '2027-01-03' },
  cancelAtPeriodEnd: false,
};
const TIERS = [
  {
    key: 'PLAN_1',
    name: 'Starter',
    priceCents: 900,
    currency: 'USD',
    videos: 0,
    features: [],
  },
  {
    key: 'PLAN_5',
    name: 'Twice a week',
    priceCents: 6900,
    currency: 'USD',
    videos: 8,
    features: [],
  },
];
const ACTIVE = {
  accountId: 'a1',
  provider: 'paypal',
  planKey: 'PLAN_5',
  status: 'ACTIVE',
  currentPeriodEnd: '2027-01-03T00:00:00Z',
  cancelAtPeriodEnd: false,
  pendingPlanKey: null,
};
const CANCEL = {
  runsUntil: '2027-01-03',
  sentence:
    'Your plan runs until 3 Jan. Every video you have stays usable until its date.',
};

// A backend with this balance and subscription.
const server =
  (state: { balance?: object; current?: object | null; cancel?: Response }) =>
  (path: string, method: string) => {
    if (path === '/videos/balance') {
      return reply(200, state.balance ?? BALANCE);
    }
    if (path === '/billing/plans' && method === 'GET') {
      return reply(200, {
        tiers: TIERS,
        current: state.current === undefined ? ACTIVE : state.current,
      });
    }
    if (path === '/billing/plans/cancel') {
      return state.cancel ?? reply(200, CANCEL);
    }
    return reply(404);
  };

// Mounts the summary with a fresh SWR cache so no test sees another's data.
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
      createElement(PlanSummary)
    )
  );

beforeEach(() => {
  calls.length = 0;
  answers = server({});
});

describe('the plan summary', () => {
  it('shows the plan, the videos left, each group with its date and the next charge, all from the server', async () => {
    open();

    expect((await screen.findByTestId('plan-summary-plan')).textContent).toBe(
      'Twice a week'
    );
    expect(screen.getByTestId('plan-summary-left').textContent).toBe(
      '11 videos left'
    );
    expect(
      screen.getByTestId('plan-summary-group-carry_over').textContent
    ).toMatch(/^Carried over: 4 until /);
    expect(
      screen.getByTestId('plan-summary-group-this_month').textContent
    ).toMatch(/^This month's videos: 7 until /);
    expect(screen.getByTestId('plan-summary-next-charge').textContent).toMatch(
      /^Next charge \$69\.00 on /
    );
  });

  it('shows free edits, which never expire, without a date', async () => {
    answers = server({
      balance: { ...BALANCE, groups: [{ whole: 3, until: null, kind: 'trial' }] },
      current: null,
    });
    open();

    expect(
      (await screen.findByTestId('plan-summary-group-trial')).textContent
    ).toBe('Free edits: 3, no end date');
  });

  it('says "1 video left" for one, and lists no group or charge the server did not send', async () => {
    answers = server({
      balance: { ...BALANCE, whole: 1, groups: [], nextCharge: null },
      current: null,
    });
    open();

    expect((await screen.findByTestId('plan-summary-left')).textContent).toBe(
      '1 video left'
    );
    expect(screen.queryByTestId('plan-summary-groups')).toBeNull();
    expect(screen.queryByTestId('plan-summary-next-charge')).toBeNull();
    expect(screen.queryByTestId('plan-cancel')).toBeNull();
  });

  it('shows a scheduled downgrade with the plan it goes to', async () => {
    answers = server({ current: { ...ACTIVE, pendingPlanKey: 'PLAN_1' } });
    open();

    expect(
      (await screen.findByTestId('plan-summary-moving')).textContent
    ).toMatch(/^From .* you move to Starter\.$/);
  });

  it('links to the history', async () => {
    open();

    expect(
      (await screen.findByTestId('plan-summary-history')).getAttribute('href')
    ).toBe('/billing/history');
  });
});

describe('cancelling the plan', () => {
  const cancels = () => calls.filter((c) => c.path === '/billing/plans/cancel');

  it('asks nothing of the server on the first step, shows the sentence, and cancels on Confirm', async () => {
    open();

    fireEvent.click(await screen.findByTestId('plan-cancel'));

    expect(
      (await screen.findByTestId('plan-cancel-sentence')).textContent
    ).toMatch(
      /^Your plan runs until .*Every video you have stays usable until its date\.$/
    );
    expect(cancels()).toHaveLength(0);
    fireEvent.click(screen.getByTestId('plan-cancel-confirm'));

    expect(
      (await screen.findByTestId('plan-summary-cancelled')).textContent
    ).toBe(CANCEL.sentence);
    expect(cancels()).toHaveLength(1);
    expect(screen.queryByTestId('plan-cancel')).toBeNull();
  });

  it('keeps the plan when the owner backs out', async () => {
    open();
    fireEvent.click(await screen.findByTestId('plan-cancel'));

    fireEvent.click(await screen.findByTestId('plan-cancel-keep'));

    expect(screen.queryByTestId('plan-cancel-step')).toBeNull();
    expect(screen.getByTestId('plan-cancel')).toBeTruthy();
    expect(cancels()).toHaveLength(0);
  });

  it("shows the server's refusal as it is, and stays on the second step", async () => {
    answers = server({
      cancel: reply(403, {
        code: 'NOT_ACCOUNT_OWNER',
        message: 'Only the account owner can manage the plan',
      }),
    });
    open();
    fireEvent.click(await screen.findByTestId('plan-cancel'));

    fireEvent.click(await screen.findByTestId('plan-cancel-confirm'));

    expect(
      (await screen.findByTestId('plan-summary-message')).textContent
    ).toBe('Only the account owner can manage the plan');
    await waitFor(() =>
      expect(screen.getByTestId('plan-cancel-step')).toBeTruthy()
    );
  });

  it('writes no word credit', async () => {
    const view = open();
    fireEvent.click(await screen.findByTestId('plan-cancel'));

    expect(view.container.textContent).not.toMatch(/credit/i);
  });
});
