/**
 * @jest-environment ./libraries/helpers/src/utils/jsdom.no.canvas.environment.cjs
 */
// TSP-16: the platform count of the connect screen and billing page: "x of y platforms", the server's sentence at
// the limit, and after a move to a smaller plan the list to choose which accounts stay on. Run from the repo root:
//   npx jest -c libraries/nestjs-libraries/jest.config.cjs --roots '<rootDir>/apps/frontend/src' \
//     --transform '{"^.+\\.tsx?$":["ts-jest",{"isolatedModules":true,"tsconfig":{"jsx":"react-jsx","esModuleInterop":true}}]}' \
//     platform.status
import { createElement } from 'react';
import { SWRConfig } from 'swr';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const calls: Array<{ path: string; headers?: any; body?: any }> = [];
let answers: (path: string) => Response;

// One fetch for every render, as the real hook gives.
const fetchData = async (
  path: string,
  init?: { headers?: Record<string, string>; body?: string }
) => {
  calls.push({
    path,
    headers: init?.headers,
    body: init?.body ? JSON.parse(init.body) : undefined,
  });
  return answers(path);
};
// The English fallback with its {{values}} filled, as the real translation does.
const t = (_key: string, fallback: string, values?: Record<string, unknown>) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_m, name) =>
    String(values?.[name] ?? '')
  );

jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  // A fetch that records each call and answers it from `answers`.
  useFetch: () => fetchData,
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
  '@gitroom/frontend/components/billing/platforms/use.platforms',
  () => jest.requireActual('./use.platforms'),
  { virtual: true }
);

import { PlatformStatus } from './platform.status';

// The answer the backend gives, in the shape of the `Response` parts the screen reads.
const reply = (status: number, body?: unknown) =>
  ({
    status,
    ok: status >= 200 && status < 300,
    // Reads the body the test gave.
    json: async () => body,
  } as unknown as Response);

// One channel of a brand.
const channel = (id: string, disabled: boolean) => ({
  id,
  name: id,
  identifier: 'x',
  disabled,
  workspaceId: `brand-of-${id}`,
  workspaceName: 'Brand',
});

// A fresh SWR cache for every mount.
const mount = () =>
  render(
    createElement(
      SWRConfig,
      { value: { provider: () => new Map(), dedupingInterval: 0 } },
      createElement(PlatformStatus)
    )
  );

describe('PlatformStatus', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it('shows the count, with no sentence and no list while there is room', async () => {
    answers = () =>
      reply(200, {
        used: 3,
        limit: 5,
        message: null,
        channels: [channel('a', false), channel('b', true)],
      });
    mount();

    const used = await screen.findByTestId('platforms-used');
    expect(used.textContent).toBe('3 of 5 platforms');
    expect(screen.queryByTestId('platforms-message')).toBeNull();
    expect(screen.queryByTestId('platforms-choice')).toBeNull();
  });

  it('shows the server sentence at the limit', async () => {
    answers = () =>
      reply(200, {
        used: 5,
        limit: 5,
        message: 'The server says why.',
        channels: [],
      });
    mount();

    const message = await screen.findByTestId('platforms-message');
    expect(message.textContent).toBe('The server says why.');
  });

  it('shows nothing on a plan without a limit', async () => {
    answers = () =>
      reply(200, { used: 12, limit: null, message: null, channels: [] });
    const { container } = mount();

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(container.textContent).toBe('');
  });

  it('turns a channel off in its own workspace when there are more than the plan connects', async () => {
    answers = (path) =>
      path === '/integrations/platforms'
        ? reply(200, {
            used: 1,
            limit: 1,
            message: null,
            channels: [channel('a', false), channel('b', true)],
          })
        : reply(200);
    mount();

    fireEvent.click(await screen.findByTestId('platform-toggle-a'));

    await waitFor(() =>
      expect(calls).toContainEqual({
        path: '/integrations/disable',
        headers: { 'x-workspace-id': 'brand-of-a' },
        body: { id: 'a' },
      })
    );
  });

  it('shows the server sentence when turning one on is refused', async () => {
    answers = (path) =>
      path === '/integrations/platforms'
        ? reply(200, {
            used: 1,
            limit: 1,
            message: null,
            channels: [channel('a', false), channel('b', true)],
          })
        : reply(402, { message: 'Turn one off first.' });
    mount();

    fireEvent.click(await screen.findByTestId('platform-toggle-b'));

    const refusal = await screen.findByTestId('platforms-refusal');
    expect(refusal.textContent).toBe('Turn one off first.');
  });
});
