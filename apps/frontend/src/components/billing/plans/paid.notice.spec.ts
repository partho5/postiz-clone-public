/**
 * @jest-environment ./libraries/helpers/src/utils/jsdom.no.canvas.environment.cjs
 */
// The box the person sees first after paying: the plan (or the videos) is said done in the first line, what
// they got comes next, the next charge is last and small. Run from the repo root:
//   npx jest -c libraries/nestjs-libraries/jest.config.cjs --roots '<rootDir>/apps/frontend/src' \
//     --transform '{"^.+\\.tsx?$":["ts-jest",{"isolatedModules":true,"tsconfig":{"jsx":"react-jsx","esModuleInterop":true}}]}' \
//     paid.notice
import { createElement } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

const pushed: string[] = [];
let plans: any;
let balance: any;

// The English fallback with its {{values}} filled, as the real translation does.
const t = (_key: string, fallback: string, values?: Record<string, string>) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_m, name) => values?.[name] ?? '');

jest.mock(
  '@gitroom/react/translation/get.transation.service.client',
  () => ({ useT: () => t }),
  { virtual: true }
);
jest.mock(
  '@gitroom/react/form/button',
  () => ({
    // A plain button standing in for the design-system one.
    Button: (props: any) =>
      require('react').createElement(
        'button',
        { onClick: props.onClick },
        props.children
      ),
  }),
  { virtual: true }
);
const router = { push: (path: string) => pushed.push(path) };
jest.mock(
  '@gitroom/frontend/components/layout/workspace.navigation',
  () => ({ useWorkspaceRouter: () => router }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/billing.format',
  () => jest.requireActual('../billing.format'),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/plans/use.plans',
  () => ({ usePlans: () => ({ data: plans }) }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/videos/use.video.balance',
  () => ({ useVideoBalance: () => ({ data: balance }) }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/plans/plans.component',
  () => ({
    APP_INTENT_URL: 'intent:app',
    FEATURE_LABELS: { pen: 'Pen', calendar: 'Calendar', hidden_one: '' },
  }),
  { virtual: true }
);

import { PaidNoticeBox } from './paid.notice';

const show = (notice: any, onClose = () => {}) =>
  render(createElement(PaidNoticeBox, { notice, onClose }));

beforeEach(() => {
  pushed.length = 0;
  plans = {
    current: { planKey: 'P8', status: 'ACTIVE' },
    tiers: [
      {
        key: 'P8',
        name: 'Twice a week',
        priceCents: 6900,
        currency: 'USD',
        videos: 8,
        features: ['pen', 'calendar', 'hidden_one'],
      },
    ],
  };
  balance = {
    groups: [{ kind: 'this_month', whole: 8, until: '2027-02-12' }],
    nextCharge: { cents: 6900, at: '2027-01-12' },
  };
});

describe('the box after paying', () => {
  it('says the plan is active first, then the videos and features, with the next charge last', () => {
    show({ kind: 'plan', backToApp: false });

    expect(screen.getByTestId('paid-notice-headline').textContent).toBe(
      'Payment received. Your Twice a week plan is now active.'
    );
    const text = screen.getByTestId('paid-notice').textContent ?? '';
    expect(text).toContain('You now have 8 videos to make this month.');
    expect(text).toContain('What you get: Pen, Calendar.');
    expect(text.indexOf('Payment received')).toBe(0);
    expect(text.indexOf('Next charge')).toBeGreaterThan(text.indexOf('What you get'));
    // the next charge is not in the first line
    expect(screen.getByTestId('paid-notice-headline').textContent).not.toContain('Next charge');
  });

  it('shows nothing until the server says the plan is active', () => {
    plans = { ...plans, current: { planKey: 'P8', status: 'APPROVAL_PENDING' } };
    show({ kind: 'plan', backToApp: false });

    expect(screen.queryByTestId('paid-notice')).toBeNull();
  });

  it('takes the person to the calendar', () => {
    show({ kind: 'plan', backToApp: false });
    fireEvent.click(screen.getByText('Go to Calendar'));

    expect(pushed).toEqual(['/launches']);
  });

  it('says the videos were added and until when they last', () => {
    balance = {
      groups: [{ kind: 'extra', whole: 5, until: '2027-03-12' }],
      nextCharge: null,
    };
    show({ kind: 'videos', granted: 5 });

    expect(screen.getByTestId('paid-notice-headline').textContent).toBe(
      'Payment received. 5 videos added to your balance.'
    );
    expect(screen.getByTestId('paid-notice').textContent).toContain(
      'You can use them until'
    );
  });

  it('closes when the person closes it', () => {
    const closed: string[] = [];
    show({ kind: 'plan', backToApp: false }, () => closed.push('x'));
    fireEvent.click(screen.getByText('Close'));

    expect(closed).toEqual(['x']);
  });
});
