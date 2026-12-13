// The super admin's AI costs page: one row per job. A test video edited twice shows as two runs (one failed, one
// finished), each with its own cost; opening the video shows both runs and the caption job, each with its own
// breakdown. Checked by test id only.
import { randomUUID } from 'crypto';
import { test, expect } from '../support/test.fixture';
import { signUp } from '../support/tenants.fixture';
import { logIn } from '../support/session.fixture';

test('the AI costs page shows each run of a video with its own cost', async ({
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
  const organizationId = admin.workspace.id;
  const userId = admin.person.id;
  const caption = await db.aiCaption.create({
    data: {
      organizationId,
      userId,
      audioUploadId: `e2e-${randomUUID()}`,
      mode: 'post',
      integrationIds: [],
      status: 'READY',
    },
  });
  const edit = (status: string, createdAt: Date, log?: object) => ({
    organizationId,
    userId,
    sessionId: `e2e-${randomUUID()}`,
    level: 'full',
    status,
    aiCaptionId: caption.id,
    proxyUploadIds: [],
    request: {},
    sourceSeconds: 60,
    cost: 1,
    createdAt,
    ...(log ? { log } : {}),
  });
  // the first run failed at its effects step, the user started it again and the second run finished
  const failed = await db.aiVideoEdit.create({ data: edit('FAILED', new Date(Date.now() - 60_000), { failure: { step: 'effects' } }) });
  const finished = await db.aiVideoEdit.create({ data: edit('READY', new Date()) });
  const row = {
    model: 'claude-haiku-5-5',
    provider: 'anthropic',
    organizationId,
    userId,
    captionId: caption.id,
    inputTokens: 1000,
    outputTokens: 200,
    estimated: false,
    ok: true,
    latencyMs: 100,
    priced: true,
  };
  await db.aiCost.createMany({
    data: [
      { ...row, area: 'video_edit', step: 'effects', editId: failed.id, costMicroUsd: 42_000 },
      { ...row, area: 'video_edit', step: 'effects', editId: finished.id, costMicroUsd: 30_000 },
      { ...row, area: 'captions', step: 'post_text', costMicroUsd: 5_000 },
    ],
  });

  try {
    await logIn(page, admin.person);
    await page.goto(`/w/${organizationId}/super-admin/ai-costs`);

    await expect(page.getByTestId('ai-costs-page')).toBeVisible();
    for (const card of ['per-run', 'runs', 'failed', 'per-caption', 'total', 'not-tied', 'deleted']) {
      await expect(page.getByTestId(`ai-costs-card-${card}`)).toBeVisible();
    }
    await expect(page.getByTestId('ai-costs-table-jobs')).toBeVisible();

    // the user's panel lists their two runs, each with its own cost
    await page.goto(`/w/${organizationId}/super-admin/ai-costs?user=${userId}`);
    const panel = page.getByTestId('ai-costs-panel');
    await expect(panel.getByTestId('ai-costs-user-summary')).toBeVisible();
    await expect(panel.getByTestId('ai-costs-job-row')).toHaveCount(2);
    await expect(panel.getByTestId('ai-costs-job-row').first()).toContainText('$0.0300');
    await expect(panel.getByTestId('ai-costs-job-row').nth(1)).toContainText('$0.0420');

    // the video: both runs and the caption job, each its own section, and the total on top
    await panel.getByTestId('ai-costs-job-row').first().click();
    await expect(page.getByTestId('ai-costs-video-total')).toHaveText('$0.0770');
    await expect(page.getByTestId('ai-costs-job-section')).toHaveCount(3);
    await expect(page.getByTestId('ai-costs-job-cost')).toHaveText(['$0.0300', '$0.0420', '$0.0050']);
    await page.getByTestId('ai-costs-panel-back').click();
    await expect(page.getByTestId('ai-costs-user-summary')).toBeVisible();
    await page.getByTestId('ai-costs-panel-close').click();
    await expect(page.getByTestId('ai-costs-panel')).toHaveCount(0);
  } finally {
    await db.aiCost.deleteMany({ where: { captionId: caption.id } });
    await db.aiVideoEdit.deleteMany({ where: { aiCaptionId: caption.id } });
    await db.aiCaption.delete({ where: { id: caption.id } });
  }
});
