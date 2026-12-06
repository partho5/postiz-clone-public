/**
 * @jest-environment ./libraries/helpers/src/utils/jsdom.no.canvas.environment.cjs
 */
// The log of one person (TSD-10): the range comes from the address (default the last 7 days), the header links each
// device to its replay, the log is grouped by day newest first, a line opens its data (a deferred payload is fetched on
// open), errors are red, the filter box and the toggles narrow the lines and every change is written to the address.
// Run from the repo root:
//   npx jest -c libraries/nestjs-libraries/jest.config.cjs --roots '<rootDir>/apps/frontend/src' \
//     --transform '{"^.+\\.tsx?$":["ts-jest",{"isolatedModules":true,"tsconfig":{"jsx":"react-jsx","esModuleInterop":true}}]}' \
//     users.person
import { createElement } from 'react';
import { SWRConfig } from 'swr';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { defaultRange, logQuery, rangeTimes } from './users.logic';

// What the screen asks the backend, answered per test by `answers` (a promise lets a test hold an answer back).
const calls: string[] = [];
let answers: (path: string) => Response | Promise<Response>;
// The address the page was opened on, and where the screen moved it.
let search = new URLSearchParams('');
const replaced: string[] = [];
const router = { replace: (path: string) => replaced.push(path) };
// What was copied to the clipboard.
const copied: string[] = [];

jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  // A fetch that records each call and answers it from `answers`.
  useFetch: () => async (path: string) => {
    calls.push(path);
    return answers(path);
  },
}));
jest.mock('next/navigation', () => ({
  // The query of the page, the same object every render, as the real one.
  useSearchParams: () => search,
}));
jest.mock('copy-to-clipboard', () => ({
  __esModule: true,
  // Records the copied text.
  default: (text: string) => copied.push(text),
}));
jest.mock(
  '@gitroom/react/form/button',
  () => ({
    // A plain button standing in for the design-system one, its test id kept.
    Button: ({ secondary, loading, innerClassName, ...props }: any) =>
      require('react').createElement('button', props, props.children),
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/react/translation/get.transation.service.client',
  () => ({
    // Answers the English fallback of every key, its values filled in.
    useT: () => (_key: string, fallback: string, values?: Record<string, unknown>) =>
      fallback.replace(/{{(\w+)}}/g, (_m: string, name: string) => String(values?.[name])),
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
  '@gitroom/frontend/components/layout/loading',
  () => ({
    // The loading mark.
    LoadingComponent: () => require('react').createElement('div', { 'data-testid': 'loading' }),
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/layout/workspace.navigation',
  () => ({
    // A plain link with the address it was given, and a router that records where the screen moves the address.
    WorkspaceLink: ({ href, children, ...props }: any) =>
      require('react').createElement('a', { href, ...props }, children),
    useWorkspaceRouter: () => router,
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/admin/users/users.hooks',
  () => jest.requireActual('./users.hooks'),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/admin/users/users.logic',
  () => jest.requireActual('./users.logic'),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/admin/users/users.parts',
  () => jest.requireActual('./users.parts'),
  { virtual: true }
);

import { UsersPerson } from './users.person';

// The answer the backend gives, in the shape of the `Response` parts the screen reads.
const reply = (status: number, body?: unknown) =>
  ({
    status,
    ok: status >= 200 && status < 300,
    // Reads the body the test gave.
    json: async () => body,
  }) as unknown as Response;

const PERSON = {
  id: 'user-1111',
  kind: 'user',
  email: 'ann@example.com',
  devices: [
    { deviceId: 'dev-aaaa', model: 'Pixel 8', manufacturer: 'Google', appVersion: '2.4.0', lastSeenAt: '2026-12-05T10:00:00.000Z' },
  ],
  firstSeenAt: '2026-11-01T08:00:00.000Z',
  lastSeenAt: '2026-12-05T10:00:00.000Z',
  counts: { activities: 40, errors: 1, recordings: 2, captions: 2, aiEdits: 1, failedAiEdits: 0, posts: 0 },
};

const STAGE_DATA = { stage: 'plan', request: { words: 120, nested: { deep: true } } };
const DEFERRED = { deferred: true, bytes: 300000, sha256: 'h', edit_id: 'edit-1', seq: 4 };

// The log's lines, newest first, as the route sends them (the phone clock six hours east).
const LINES = [
  { at: '2026-12-05T10:00:00.000Z', time: '2026-12-05 16:00:00', who: 'SERVER', video: 'vid-abcdef123456', edit: 'edit-1', error: false, text: 'AI edit plan done', data: STAGE_DATA },
  { at: '2026-12-05T09:00:00.000Z', time: '2026-12-05 15:00:00', who: 'PHONE', video: null, error: false, text: 'clicked record', data: { name: 'click' } },
  { at: '2026-12-04T08:00:00.000Z', time: '2026-12-04 14:00:00', who: 'PHONE', video: null, error: true, text: 'error: IOException', data: null },
  { at: '2026-12-04T07:00:00.000Z', time: '2026-12-04 13:00:00', who: 'SERVER', video: 'vid-abcdef123456', error: false, text: 'trace row 4', data: DEFERRED },
];

const page = (over: Record<string, unknown> = {}) => ({
  person: PERSON,
  from: '2026-11-29T18:00:00.000Z',
  to: '2026-12-06T17:59:59.999Z',
  tz: 360,
  lines: LINES,
  nextCursor: null,
  truncated: false,
  ...over,
});

// Opens the log page of the person on an address, with a fresh SWR cache so no test sees another's data.
const open = (query = '') => {
  search = new URLSearchParams(query);
  return render(
    createElement(
      SWRConfig,
      { value: { provider: () => new Map(), dedupingInterval: 0 } },
      createElement(UsersPerson, { id: 'user-1111' })
    )
  );
};

const logCalls = () => calls.filter((path) => path.startsWith('/admin/tracker/people/user-1111/log?'));
const lineTexts = () => screen.queryAllByTestId('person-line-text').map((el) => el.textContent);
const lineByText = (text: string) =>
  screen.getAllByTestId('person-line').find((el) => el.textContent?.includes(text)) as HTMLElement;

beforeEach(() => {
  calls.length = 0;
  replaced.length = 0;
  copied.length = 0;
  answers = (path) => (path.includes('/log?') ? reply(200, page()) : reply(404));
});

describe('the range', () => {
  it('opens on the last 7 days when the address names none, and writes nothing to it', async () => {
    open();
    await screen.findAllByTestId('person-line');
    const range = defaultRange(new Date());
    expect(logCalls()).toEqual([
      `/admin/tracker/people/user-1111/log?${logQuery(rangeTimes(range.from, range.to))}`,
    ]);
    expect((screen.getByTestId('person-from') as HTMLInputElement).value).toBe(range.from);
    expect((screen.getByTestId('person-to') as HTMLInputElement).value).toBe(range.to);
    expect(replaced).toEqual([]);
  });

  it('reads the range the address keeps', async () => {
    open('from=2026-12-01&to=2026-12-03');
    await screen.findAllByTestId('person-line');
    expect(logCalls()).toEqual([
      `/admin/tracker/people/user-1111/log?${logQuery(rangeTimes('2026-12-01', '2026-12-03'))}`,
    ]);
  });

  it('reads the new range when a day changes, and writes it to the address', async () => {
    open('from=2026-12-01&to=2026-12-03');
    await screen.findAllByTestId('person-line');
    fireEvent.change(screen.getByTestId('person-from'), { target: { value: '2026-12-02' } });
    await waitFor(() =>
      expect(logCalls()).toContain(
        `/admin/tracker/people/user-1111/log?${logQuery(rangeTimes('2026-12-02', '2026-12-03'))}`
      )
    );
    expect(replaced[replaced.length - 1]).toBe('/super-admin/users/user-1111?from=2026-12-02&to=2026-12-03');
  });
});

describe('the header', () => {
  it('shows the ID and links each device to its Activity replay', async () => {
    open();
    expect((await screen.findByTestId('person-id')).textContent).toBe('user-1111');
    const links = screen.getAllByTestId('person-device-link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/super-admin/activity/dev-aaaa']);
    expect(screen.queryByTestId('person-device-tag')).toBeNull();
  });
});

describe('the log', () => {
  it('groups the lines by day, newest day first and newest line first', async () => {
    open();
    const days = await screen.findAllByTestId('person-day');
    expect(days).toHaveLength(2);
    expect(within(days[0]).getAllByTestId('person-line-text').map((el) => el.textContent)).toEqual([
      'AI edit plan done',
      'clicked record',
    ]);
    expect(within(days[1]).getAllByTestId('person-line-text').map((el) => el.textContent)).toEqual([
      'error: IOException',
      'trace row 4',
    ]);
  });

  it('shows the time, the PHONE or SERVER tag and the video short id of a line', async () => {
    open();
    await screen.findAllByTestId('person-line');
    const line = lineByText('AI edit plan done');
    expect(line.textContent).toContain('16:00:00');
    expect(line.getAttribute('data-who')).toBe('SERVER');
    expect(within(line).getByTestId('person-line-video').textContent).toBe('vid-abcd');
  });

  it('shows an error line in red, and no other', async () => {
    open();
    await screen.findAllByTestId('person-line');
    const red = screen
      .getAllByTestId('person-line-text')
      .filter((el) => el.className.includes('text-red-400'))
      .map((el) => el.textContent);
    expect(red).toEqual(['error: IOException']);
  });
});

describe('a line', () => {
  it('opens its data as a tree that folds, and copies it whole', async () => {
    open();
    await screen.findAllByTestId('person-line');
    expect(screen.queryByTestId('person-line-data')).toBeNull();

    fireEvent.click(lineByText('AI edit plan done'));
    const data = screen.getByTestId('person-line-data');
    expect(data.textContent).toContain('"plan"');
    expect(data.textContent).toContain('words');
    // the third level starts closed and opens on a click
    expect(data.textContent).not.toContain('deep');
    const toggles = within(data).getAllByTestId('json-toggle');
    fireEvent.click(toggles[toggles.length - 1]);
    expect(data.textContent).toContain('deep');

    fireEvent.click(within(data).getByTestId('person-json-copy'));
    expect(copied).toEqual([JSON.stringify(STAGE_DATA, null, 2)]);

    fireEvent.click(lineByText('AI edit plan done'));
    expect(screen.queryByTestId('person-line-data')).toBeNull();
  });

  it('fetches a deferred payload when opened, showing it is loading first', async () => {
    let send: (res: Response) => void = () => {};
    answers = (path) =>
      path.includes('/log?')
        ? reply(200, page())
        : path.includes('/data?')
          ? new Promise<Response>((resolve) => (send = resolve))
          : reply(404);
    open();
    await screen.findAllByTestId('person-line');
    expect(calls.filter((path) => path.includes('/data?'))).toEqual([]);

    fireEvent.click(lineByText('trace row 4'));
    expect(await screen.findByTestId('person-line-data-loading')).toBeTruthy();
    expect(calls.filter((path) => path.includes('/data?'))).toEqual([
      '/admin/tracker/people/user-1111/data?edit=edit-1&seq=4',
    ]);

    send(reply(200, { seq: 4, payload: { big: 'yes' } }));
    await waitFor(() => expect(screen.getByTestId('person-line-data').textContent).toContain('"yes"'));
    expect(screen.queryByTestId('person-line-data-loading')).toBeNull();
  });
});

describe('the filter and the toggles', () => {
  it('narrow to phone only, server only and errors only, and write each to the address', async () => {
    open('from=2026-12-01&to=2026-12-06');
    await screen.findAllByTestId('person-line');
    expect(lineTexts()).toHaveLength(4);

    fireEvent.click(screen.getByTestId('person-toggle-phone'));
    expect(lineTexts()).toEqual(['clicked record', 'error: IOException']);
    expect(replaced[replaced.length - 1]).toBe('/super-admin/users/user-1111?from=2026-12-01&to=2026-12-06&phone=1');

    // server only turns phone only off
    fireEvent.click(screen.getByTestId('person-toggle-server'));
    expect(lineTexts()).toEqual(['AI edit plan done', 'trace row 4']);
    expect((screen.getByTestId('person-toggle-phone') as HTMLInputElement).checked).toBe(false);

    fireEvent.click(screen.getByTestId('person-toggle-errors'));
    expect(lineTexts()).toEqual([]);
    expect(screen.getByTestId('person-empty')).toBeTruthy();

    fireEvent.click(screen.getByTestId('person-toggle-server'));
    expect(lineTexts()).toEqual(['error: IOException']);
    expect(replaced[replaced.length - 1]).toBe('/super-admin/users/user-1111?from=2026-12-01&to=2026-12-06&errors=1');
  });

  it('narrows by the text of a line or its edit id once typing pauses, and writes it to the address', async () => {
    open('from=2026-12-01&to=2026-12-06');
    await screen.findAllByTestId('person-line');
    fireEvent.change(screen.getByTestId('person-filter'), { target: { value: 'edit-1' } });
    await waitFor(() => expect(lineTexts()).toEqual(['AI edit plan done']));
    expect(replaced[replaced.length - 1]).toBe('/super-admin/users/user-1111?from=2026-12-01&to=2026-12-06&q=edit-1');
    // the filter narrows what is shown; the log is not read again
    expect(logCalls()).toHaveLength(1);
  });

  it('opens with the filter and toggles the address keeps', async () => {
    open('from=2026-12-01&to=2026-12-06&q=record&phone=1');
    await screen.findAllByTestId('person-day');
    expect(lineTexts()).toEqual(['clicked record']);
    expect((screen.getByTestId('person-filter') as HTMLInputElement).value).toBe('record');
    expect((screen.getByTestId('person-toggle-phone') as HTMLInputElement).checked).toBe(true);
  });
});

describe('the pages', () => {
  it('reads the next page with the cursor and adds its lines', async () => {
    answers = (path) =>
      path.includes('cursor=n2')
        ? reply(200, page({ lines: LINES.slice(2), nextCursor: null }))
        : reply(200, page({ lines: LINES.slice(0, 2), nextCursor: 'n2' }));
    open('from=2026-12-01&to=2026-12-06');
    await screen.findAllByTestId('person-line');
    expect(lineTexts()).toHaveLength(2);
    fireEvent.click(screen.getByTestId('person-load-more'));
    await waitFor(() => expect(lineTexts()).toHaveLength(4));
    expect(logCalls()[logCalls().length - 1]).toContain('cursor=n2');
    expect(screen.queryByTestId('person-load-more')).toBeNull();
  });
});
