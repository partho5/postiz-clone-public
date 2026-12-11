// The old pricing and documentation addresses: both lead to the public website, for a visitor with no session.
import { test, expect } from '../support/test.fixture';

for (const [path, target] of [
  ['/pricing', 'https://nanybot.com/nany-social/#prices'],
  ['/documentation', 'https://nanybot.com/docs/nany-social/how-videos-are-counted'],
]) {
  test(`${path} redirects to the public website`, async ({ request }) => {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    expect(response.headers()['location']).toBe(target);
  });
}
