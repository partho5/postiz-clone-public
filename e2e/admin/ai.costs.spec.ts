// AI cost ledger (TCL-04): the super admin's AI costs tab opens and shows its cards and the rows of a test edit,
// checked by test id only.
import { randomUUID } from 'crypto';
import { test, expect } from '../support/test.fixture';
import { signUp } from '../support/tenants.fixture';
import { logIn } from '../support/session.fixture';

test('the AI costs tab shows the cards and the cost of a test video', async ({
  page,
  request,
  db,
  backendUrl,
}) => {
  const admin = await signUp(request, db, backendUrl, 'aicost');
  await db.user.update({
    where: { id: admin.person.id },
    data: { isSuperAdmin: true },
  });
  // one test video: a caption job and its edit, with one call each
  const captionId = randomUUID();
  const editId = randomUUID();
  const row = {
    model: 'claude-haiku-5-5',
    provider: 'anthropic',
    organizationId: admin.workspace.id,
    userId: admin.person.id,
    captionId,
    inputTokens: 1000,
    outputTokens: 200,
    estimated: false,
    ok: true,
    latencyMs: 100,
    priced: true,
  };
  await db.aiCost.createMany({
    data: [
      { ...row, area: 'video_edit', step: 'broll', editId, costMicroUsd: 200_000 },
      { ...row, area: 'captions', step: 'post_text', call: 'x', costMicroUsd: 50_000 },
    ],
  });

  try {
    await logIn(page, admin.person);
    await page.goto(`/w/${admin.workspace.id}/super-admin/ai-costs`);

    await expect(page.getByTestId('ai-costs-page')).toBeVisible();
    for (const card of ['per-video', 'videos', 'total', 'not-tied']) {
      await expect(page.getByTestId(`ai-costs-card-${card}`)).toBeVisible();
    }
    await expect(page.getByTestId('ai-costs-table-steps')).toBeVisible();
    // the test video is a row; opening it shows its calls, the caption job and the edit together
    await page.getByTestId('ai-costs-user-pick').first().click();
    await expect(page.getByTestId('ai-costs-scope-chip')).toBeVisible();
    await expect(page.getByTestId('ai-costs-video-row')).toHaveCount(1);
    await page.getByTestId('ai-costs-video-row').first().click();
    await expect(page.getByTestId('ai-costs-video-step-row')).toHaveCount(2);
    await page.getByTestId('ai-costs-scope-chip').click();
    await expect(page.getByTestId('ai-costs-scope-chip')).toHaveCount(0);
  } finally {
    await db.aiCost.deleteMany({ where: { captionId } });
  }
});
