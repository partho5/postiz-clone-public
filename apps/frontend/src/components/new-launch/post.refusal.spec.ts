/**
 * @jest-environment ./libraries/helpers/src/utils/jsdom.no.canvas.environment.cjs
 */
// TSP-16: the composer's refusal: the server's sentence as it is and, at the daily limit, a move to the next free
// day at the same time of the workspace's day. Run from the repo root:
//   npx jest -c libraries/nestjs-libraries/jest.config.cjs --roots '<rootDir>/apps/frontend/src' \
//     --transform '{"^.+\\.tsx?$":["ts-jest",{"isolatedModules":true,"tsconfig":{"jsx":"react-jsx","esModuleInterop":true}}]}' \
//     post.refusal
import { createElement } from 'react';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { fireEvent, render, screen } from '@testing-library/react';

dayjs.extend(utc);
dayjs.extend(timezone);

jest.mock(
  '@gitroom/react/translation/get.transation.service.client',
  () => ({
    // The English fallback with its {{values}} filled.
    useT:
      () => (_key: string, fallback: string, values?: Record<string, string>) =>
        fallback.replace(/\{\{(\w+)\}\}/g, (_m, name) => values?.[name] ?? ''),
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/react/form/button',
  () => ({
    // A plain button standing in for the design-system one.
    Button: (props: any) =>
      require('react').createElement(
        'button',
        { onClick: props.onClick, 'data-testid': props['data-testid'] },
        props.children
      ),
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/layout/set.timezone',
  () => ({
    // The person's time zone.
    getTimezone: () => 'Asia/Dhaka',
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/brand/profile/use.current.brand',
  () => ({
    // The workspace counts its days in UTC.
    useCurrentBrand: () => ({ data: { timezone: 'UTC' } }),
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/billing.format',
  () => jest.requireActual('../billing/billing.format'),
  { virtual: true }
);

import { PostRefusalNotice } from './post.refusal';

const date = dayjs.utc('2026-12-08T22:30:00Z');

// Mounts the notice and records the date it moves to.
const mount = (refusal: {
  code: string;
  message: string;
  nextFreeDay?: string;
}) => {
  const moved: dayjs.Dayjs[] = [];
  render(
    createElement(PostRefusalNotice, {
      refusal,
      date,
      onMove: (next: dayjs.Dayjs) => moved.push(next),
    })
  );
  return moved;
};

describe('PostRefusalNotice', () => {
  it('shows the server sentence and moves to the next free day at the same time', () => {
    const moved = mount({
      code: 'DAILY_POST_LIMIT',
      message: 'The server says why.',
      nextFreeDay: '2026-12-10',
    });

    expect(screen.getByTestId('post-refusal-message').textContent).toBe(
      'The server says why.'
    );
    fireEvent.click(screen.getByTestId('post-refusal-move'));

    expect(moved[0].toISOString()).toBe('2026-12-10T22:30:00.000Z');
  });

  it('offers no day when the server names none', () => {
    mount({ code: 'NO_POSTING', message: 'The server says why.' });

    expect(screen.queryByTestId('post-refusal-move')).toBeNull();
    expect(screen.getByTestId('post-refusal-plans')).toBeTruthy();
  });
});
