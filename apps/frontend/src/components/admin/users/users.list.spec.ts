/**
 * @jest-environment ./libraries/helpers/src/utils/jsdom.no.canvas.environment.cjs
 */
// Users tab (TSD-10): the search box and the order build the people query, an anonymous device row shows its device id
// with the tag, errors and failed AI edits are red, a row opens the person's log, the ID copies, and "Load more" reads
// the next page. Run from the repo root:
//   npx jest -c libraries/nestjs-libraries/jest.config.cjs --roots '<rootDir>/apps/frontend/src' \
//     --transform '{"^.+\\.tsx?$":["ts-jest",{"isolatedModules":true,"tsconfig":{"jsx":"react-jsx","esModuleInterop":true}}]}' \
//     users.list
import { createElement } from 'react';
import { SWRConfig } from 'swr';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

// What the screen asks the backend, answered per test by `answers`.
const calls: string[] = [];
let answers: (path: string) => Response;
// What was copied to the clipboard.
const copied: string[] = [];

jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  // A fetch that records each call and answers it from `answers`.
  useFetch: () => async (path: string) => {
    calls.push(path);
    return answers(path);
  },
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
    // A plain link with the address it was given.
    WorkspaceLink: ({ href, children, ...props }: any) =>
      require('react').createElement('a', { href, ...props }, children),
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

import { UsersList } from './users.list';

// The answer the backend gives, in the shape of the `Response` parts the screen reads.
const reply = (status: number, body?: unknown) =>
  ({
    status,
    ok: status >= 200 && status < 300,
    // Reads the body the test gave.
    json: async () => body,
  }) as unknown as Response;

const counts = (over: Record<string, number> = {}) => ({
  activities: 10,
  errors: 0,
  recordings: 1,
  captions: 2,
  aiEdits: 3,
  failedAiEdits: 0,
  posts: 1,
  ...over,
});

const USER = {
  id: 'user-1111',
  kind: 'user',
  email: 'ann@example.com',
  devices: [
    { deviceId: 'dev-aaaa', model: 'Pixel 8', manufacturer: 'Google', appVersion: '2.4.0', lastSeenAt: '2026-12-06T08:00:00.000Z' },
  ],
  firstSeenAt: '2026-11-01T08:00:00.000Z',
  lastSeenAt: '2026-12-06T08:00:00.000Z',
  counts: counts({ errors: 2, failedAiEdits: 1 }),
};
const DEVICE = {
  id: '9f3a0c1d2e3f40516273',
  kind: 'device',
  email: null,
  devices: [
    { deviceId: '9f3a0c1d2e3f40516273', model: 'SM-A515F', manufacturer: 'samsung', appVersion: '2.3.1', lastSeenAt: '2026-12-05T08:00:00.000Z' },
  ],
  firstSeenAt: '2026-12-05T07:00:00.000Z',
  lastSeenAt: '2026-12-05T08:00:00.000Z',
  counts: counts({ captions: 0, aiEdits: 0, posts: 0 }),
};

// Opens the Users tab with a fresh SWR cache so no test sees another's data.
const open = () =>
  render(
    createElement(
      SWRConfig,
      { value: { provider: () => new Map(), dedupingInterval: 0 } },
      createElement(UsersList)
    )
  );

const peopleCalls = () => calls.filter((path) => path.startsWith('/admin/tracker/people?'));

beforeEach(() => {
  calls.length = 0;
  copied.length = 0;
  answers = (path) =>
    path.startsWith('/admin/tracker/people?')
      ? reply(200, { people: [USER, DEVICE], nextCursor: null })
      : reply(404);
});

describe('the people query', () => {
  it('opens ordered by last seen with no search', async () => {
    open();
    await screen.findAllByTestId('users-row');
    expect(peopleCalls()).toEqual(['/admin/tracker/people?sort=last_seen']);
  });

  it('sends the search trimmed once typing pauses', async () => {
    open();
    await screen.findAllByTestId('users-row');
    fireEvent.change(screen.getByTestId('users-search'), { target: { value: '  ann@example.com ' } });
    await waitFor(() =>
      expect(peopleCalls()).toContain('/admin/tracker/people?q=ann%40example.com&sort=last_seen')
    );
  });

  it('sends the chosen order', async () => {
    open();
    await screen.findAllByTestId('users-row');
    fireEvent.change(screen.getByTestId('users-sort'), { target: { value: 'errors' } });
    await waitFor(() => expect(peopleCalls()).toContain('/admin/tracker/people?sort=errors'));
    fireEvent.change(screen.getByTestId('users-sort'), { target: { value: 'edits' } });
    await waitFor(() => expect(peopleCalls()).toContain('/admin/tracker/people?sort=edits'));
  });
});

describe('a row', () => {
  it('shows an anonymous device by its device id with the tag, and a user without it', async () => {
    open();
    const rows = await screen.findAllByTestId('users-row');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByTestId('users-row-id').textContent).toBe('user-1111');
    expect(within(rows[0]).queryByTestId('users-device-tag')).toBeNull();
    expect(rows[0].textContent).toContain('ann@example.com');
    expect(within(rows[1]).getByTestId('users-row-id').textContent).toBe('9f3a0c1d2e3f40516273');
    expect(within(rows[1]).getByTestId('users-device-tag')).toBeTruthy();
  });

  it('opens the log of its person', async () => {
    open();
    const rows = await screen.findAllByTestId('users-row');
    expect(rows[0].getAttribute('href')).toBe('/super-admin/users/user-1111');
    expect(rows[1].getAttribute('href')).toBe('/super-admin/users/9f3a0c1d2e3f40516273');
  });

  it('shows its devices with the model and app version', async () => {
    open();
    const rows = await screen.findAllByTestId('users-row');
    expect(rows[0].textContent).toContain('Google Pixel 8 · 2.4.0');
    expect(rows[1].textContent).toContain('samsung SM-A515F · 2.3.1');
  });

  it('shows errors and failed AI edits in red only when there are some', async () => {
    open();
    const rows = await screen.findAllByTestId('users-row');
    expect(rows[0].querySelectorAll('.text-red-400')).toHaveLength(2);
    expect(rows[1].querySelectorAll('.text-red-400')).toHaveLength(0);
  });

  it('copies the ID with its button', async () => {
    open();
    const rows = await screen.findAllByTestId('users-row');
    fireEvent.click(within(rows[1]).getByTestId('users-copy-id'));
    expect(copied).toEqual(['9f3a0c1d2e3f40516273']);
  });
});

describe('the pages', () => {
  it('reads the next page with the cursor and adds its people under the first', async () => {
    answers = (path) =>
      path.includes('cursor=c2')
        ? reply(200, { people: [DEVICE], nextCursor: null })
        : reply(200, { people: [USER], nextCursor: 'c2' });
    open();
    await screen.findAllByTestId('users-row');
    fireEvent.click(screen.getByTestId('users-load-more'));
    await waitFor(() => expect(screen.getAllByTestId('users-row')).toHaveLength(2));
    expect(peopleCalls()).toContain('/admin/tracker/people?sort=last_seen&cursor=c2');
    expect(screen.queryByTestId('users-load-more')).toBeNull();
  });

  it('says nobody matches a search that finds no one', async () => {
    answers = () => reply(200, { people: [], nextCursor: null });
    open();
    fireEvent.change(screen.getByTestId('users-search'), { target: { value: 'nobody' } });
    await waitFor(() => expect(peopleCalls()).toContain('/admin/tracker/people?q=nobody&sort=last_seen'));
    expect(await screen.findByTestId('users-empty')).toBeTruthy();
  });
});
