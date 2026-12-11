// Extension pages: the browser extension's home page and privacy policy answer 200 with no session
// (the Chrome Web Store reviewer has none), and the home page links to the policy and shows a video.
import { test, expect } from '../support/test.fixture';
import { PRODUCT_CONTACT_EMAIL } from '../../libraries/helpers/src/brand/brand.identity';

const HOME = '/extension/social-connector';
const POLICY = `${HOME}/privacy-policy`;

for (const path of [HOME, POLICY]) {
  test(`${path} answers a visitor with no session`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    expect(new URL(page.url()).pathname).toBe(path);
    await expect(
      page.locator(`a[href="mailto:${PRODUCT_CONTACT_EMAIL}"]`)
    ).toBeVisible();
  });
}

test('the home page shows the video and links to the policy', async ({
  page,
}) => {
  await page.goto(HOME);
  await expect(page.getByTestId('extension-video')).toBeVisible();
  await expect(page.getByTestId('extension-policy-link')).toHaveAttribute(
    'href',
    POLICY
  );
});

test('the menu links to the extension privacy policy and no site-wide one', async ({
  page,
}) => {
  await page.goto(HOME);
  await expect(page.getByTestId('extension-nav-privacy')).toHaveAttribute(
    'href',
    POLICY
  );
  await expect(page.locator('a[href="/privacy"]')).toHaveCount(0);
});
