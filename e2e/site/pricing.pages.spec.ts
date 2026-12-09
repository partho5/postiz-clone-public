// Pricing and documentation pages: /pricing and /documentation answer a visitor with no session, and show the
// plans, names and sentences the server's GET /pricing states (no text of the page is looked up by wording).
import { test, expect } from '../support/test.fixture';

test('/pricing shows every edit plan of the server with its big number and price', async ({
  page,
  request,
  backendUrl,
}) => {
  const view = await (await request.get(`${backendUrl}/pricing`)).json();
  const response = await page.goto('/pricing');
  expect(response?.status()).toBe(200);
  expect(new URL(page.url()).pathname).toBe('/pricing');
  for (const plan of view.plans.filter((p: any) => p.kind === 'edit')) {
    const card = page.getByTestId(`pricing-plan-${plan.key}`);
    await expect(card).toBeVisible();
    await expect(card.getByTestId(`pricing-plan-${plan.key}-name`)).toHaveText(plan.name);
    await expect(card.getByTestId(`pricing-plan-${plan.key}-big`)).toHaveText(plan.big);
    await expect(card.getByTestId(`pricing-plan-${plan.key}-price`)).toHaveText(plan.priceText);
  }
  await expect(page.getByTestId('pricing-teams-note')).toHaveText(view.teamsNote);
  await expect(page.getByTestId('pricing-footer')).toContainText(view.singleVideoText);
});

test('/pricing posting tab lists the free plan and the post plans', async ({ page, request, backendUrl }) => {
  const view = await (await request.get(`${backendUrl}/pricing`)).json();
  await page.goto('/pricing');
  await page.getByTestId('pricing-tab-post').click();
  for (const plan of view.plans.filter((p: any) => p.kind !== 'edit')) {
    await expect(page.getByTestId(`pricing-plan-${plan.key}`)).toBeVisible();
  }
  await expect(page.getByTestId('pricing-grid-edit')).toHaveCount(0);
});

test('/documentation shows the number sentences of the server', async ({ page, request, backendUrl }) => {
  const view = await (await request.get(`${backendUrl}/pricing`)).json();
  const response = await page.goto('/documentation');
  expect(response?.status()).toBe(200);
  expect(new URL(page.url()).pathname).toBe('/documentation');
  await expect(page.getByTestId('docs-levels-text')).toHaveText(view.docs.levelsText);
  await expect(page.getByTestId('docs-length-text')).toHaveText(view.docs.lengthText);
  await expect(page.getByTestId('docs-carry-over-text')).toHaveText(view.docs.carryOverText);
  await expect(page.getByTestId('docs-free-edits-text')).toHaveText(view.docs.freeEditsText);
});
