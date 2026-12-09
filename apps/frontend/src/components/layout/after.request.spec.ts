/**
 * @jest-environment ./libraries/helpers/src/utils/jsdom.no.canvas.environment.cjs
 */
// TSP-16: the app's `afterRequest`: a write the server accepted makes the header's counts ask again; a 402 shows
// the server's `message` as it is, except where the request's own screen shows it; the body stays readable.
// Run from the repo root:
//   npx jest -c libraries/nestjs-libraries/jest.config.cjs --roots '<rootDir>/apps/frontend/src' \
//     --transform '{"^.+\\.tsx?$":["ts-jest",{"isolatedModules":true,"tsconfig":{"jsx":"react-jsx","esModuleInterop":true}}]}' \
//     after.request
import { createElement } from 'react';
import { render } from '@testing-library/react';

// The props the app's fetch wrapper was last given; `afterRequest` is read from them.
let wrapper: { afterRequest: (...args: any[]) => Promise<boolean> };
const refreshes: string[] = [];
const dialogs: unknown[][] = [];

jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  // Keeps the props it is given and renders its children.
  FetchWrapperComponent: (props: any) => {
    wrapper = props;
    return props.children;
  },
}));
jest.mock(
  '@gitroom/frontend/app/(app)/auth/return.url.component',
  () => ({
    // No stored return URL.
    useReturnUrl: () => ({ getAndClear: () => null }),
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/react/helpers/variable.context',
  () => ({
    // A secured deployment.
    useVariables: () => ({ backendUrl: 'http://backend', isSecured: true }),
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/react/helpers/delete.dialog',
  () => ({
    // Records the dialog and answers that the person closed it.
    deleteDialog: async (...args: unknown[]) => {
      dialogs.push(args);
      return false;
    },
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/layout/workspace.navigation',
  () => ({
    // No-op session helpers.
    broadcastAuth: () => {},
    wipeSessionData: async () => {},
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/videos/use.video.balance',
  () => ({
    // Records that the videos left were asked for again.
    mutateVideoBalance: () => refreshes.push('videos'),
  }),
  { virtual: true }
);
jest.mock(
  '@gitroom/frontend/components/billing/use.posts.today',
  () => ({
    // Records that today's posts were asked for again.
    mutatePostsToday: () => refreshes.push('posts'),
  }),
  { virtual: true }
);
jest.mock('i18next', () => ({
  __esModule: true,
  default: {
    // Answers the English fallback of every key.
    t: (_key: string, fallback: string) => fallback,
  },
}));

import LayoutContext from './layout.context';

// A response with the parts `afterRequest` reads; its body can be read once, as a real one.
const fake = (status: number, body: unknown = {}) => {
  let consumed = false;
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: () => null },
    // A readable copy; reading it leaves the original body unread.
    clone: () => ({ json: async () => body }),
    // Reads the body once.
    json: async () => {
      if (consumed) {
        throw new TypeError('body used already');
      }
      consumed = true;
      return body;
    },
  } as unknown as Response;
};

describe('afterRequest', () => {
  beforeEach(() => {
    refreshes.length = 0;
    dialogs.length = 0;
    render(createElement(LayoutContext, null, createElement('div')));
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'a %s the server accepted makes both counts ask again',
    async (method) => {
      const proceed = await wrapper.afterRequest(
        '/posts',
        { method },
        fake(200)
      );

      expect(proceed).toBe(true);
      expect(refreshes).toEqual(['videos', 'posts']);
    }
  );

  it('a read or a failed write asks for nothing', async () => {
    await wrapper.afterRequest('/posts', {}, fake(200));
    await wrapper.afterRequest('/posts', { method: 'POST' }, fake(500));

    expect(refreshes).toEqual([]);
  });

  it('a 402 shows the server message as it is and leaves the body to the caller', async () => {
    const body = {
      code: 'FEATURE_NOT_IN_PLAN',
      message: 'The server says why.',
    };
    const response = fake(402, body);

    const proceed = await wrapper.afterRequest(
      '/webhooks',
      { method: 'PUT' },
      response
    );

    expect(proceed).toBe(true);
    expect(dialogs).toEqual([
      ['The server says why.', 'See plans', 'Your plan', 'Close'],
    ]);
    expect(await response.json()).toEqual(body);
  });

  it.each([
    '/posts',
    '/posts/p1/date',
    '/integrations/enable',
    '/integrations/social-connect/x',
    '/integrations/provider/i1/connect',
    '/integrations/public/provider/i1/connect',
    '/brands',
    '/billing/plans/change/confirm',
    '/videos/confirm',
  ])('a 402 of %s opens no dialog: its screen shows it', async (url) => {
    const proceed = await wrapper.afterRequest(
      url,
      { method: 'POST' },
      fake(402, { message: 'The server says why.' })
    );

    expect(proceed).toBe(true);
    expect(dialogs).toEqual([]);
  });
});
