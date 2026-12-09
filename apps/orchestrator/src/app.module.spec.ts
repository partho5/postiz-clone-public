// Activity registration: every activity class a workflow calls through proxyActivities<...> is listed in the
// orchestrator's module, so the worker registers it (an unlisted one makes its workflow wait for a worker that
// never answers). Reads the sources only. Run from the repo root:
//   npx jest -c libraries/nestjs-libraries/jest.config.cjs app.module --roots '<rootDir>/apps/orchestrator/src'
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const MODULE = readFileSync(join(__dirname, 'app.module.ts'), 'utf8');
const WORKFLOWS = join(__dirname, 'workflows');

// The names listed between `const activities = [` and its closing bracket.
const listed = (): string[] => {
  const body = MODULE.match(/const activities = \[([\s\S]*?)\];/);
  return (body ? body[1] : '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
};

// The activity classes the workflow files proxy, with the first workflow file that proxies each.
const proxied = (): Array<[string, string]> => {
  const found = new Map<string, string>();
  for (const file of readdirSync(WORKFLOWS)) {
    if (!/\.ts$/.test(file) || /\.spec\.ts$/.test(file)) continue;
    const source = readFileSync(join(WORKFLOWS, file), 'utf8');
    for (const match of source.matchAll(/proxyActivities<\s*(\w+)\s*>/g)) {
      if (!found.has(match[1])) found.set(match[1], file);
    }
  }
  return [...found.entries()];
};

describe('orchestrator activity registration', () => {
  it('reads the list', () => {
    expect(listed().length).toBeGreaterThan(10);
    expect(proxied().length).toBeGreaterThan(10);
  });

  it.each(proxied())('%s (used by %s) is registered', (activity) => {
    expect(listed()).toContain(activity);
  });

  it('registers the autopost activity next to the service it uses', () => {
    expect(listed()).toEqual(expect.arrayContaining(['AutopostActivity', 'AutopostService']));
    expect(MODULE).toContain(
      "import { AutopostActivity } from '@gitroom/orchestrator/activities/autopost.activity';"
    );
  });

  it('lists each activity once', () => {
    const names = listed();
    expect(new Set(names).size).toBe(names.length);
  });
});
