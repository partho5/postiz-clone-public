// AI cost ledger (TCL-04): the numbers of the super admin's AI costs page, over a stand-in repository.
import {
  AiCostReportService,
  spread,
  videosOf,
} from '@gitroom/nestjs-libraries/database/prisma/ai-costs/ai.cost.report.service';

const group = (
  key: { captionId?: string; editId?: string },
  area: string,
  cost: number,
  calls = 1
) => ({
  captionId: key.captionId ?? null,
  editId: key.editId ?? null,
  area,
  organizationId: 'org-1',
  _sum: { costMicroUsd: cost },
  _count: { _all: calls },
  _min: { createdAt: new Date('2026-12-10T10:00:00Z') },
});

const repository = (overrides: Record<string, any> = {}) => ({
  totals: jest.fn().mockResolvedValue({
    _sum: { costMicroUsd: 9_000_000, inputTokens: 1000, outputTokens: 200 },
    _count: { _all: 7 },
  }),
  byStepAndModel: jest.fn().mockResolvedValue([
    { area: 'video_edit', step: 'broll', model: 'claude-haiku-5-5', _sum: { costMicroUsd: 5_000_000, inputTokens: 800, outputTokens: 100 }, _count: { _all: 4 } },
    { area: 'captions', step: 'post_text', model: 'claude-haiku-5-5', _sum: { costMicroUsd: 3_000_000, inputTokens: 150, outputTokens: 80 }, _count: { _all: 2 } },
    { area: 'other', step: 'image', model: 'chatgpt-image-latest', _sum: { costMicroUsd: 1_000_000, inputTokens: 50, outputTokens: 20 }, _count: { _all: 1 } },
  ]),
  byArea: jest.fn().mockResolvedValue([
    { area: 'video_edit', _sum: { costMicroUsd: 5_000_000, inputTokens: 800, outputTokens: 100 }, _count: { _all: 4 } },
    { area: 'captions', _sum: { costMicroUsd: 3_000_000, inputTokens: 150, outputTokens: 80 }, _count: { _all: 2 } },
    { area: 'other', _sum: { costMicroUsd: 1_000_000, inputTokens: 50, outputTokens: 20 }, _count: { _all: 1 } },
  ]),
  // video A: a caption job and its edit (5 + 2 dollars); video B: an edit with no caption job (1 dollar)
  byCaption: jest.fn().mockResolvedValue([
    group({ captionId: 'cap-a' }, 'video_edit', 5_000_000, 3),
    group({ captionId: 'cap-a' }, 'captions', 2_000_000, 2),
  ]),
  byEditWithoutCaption: jest.fn().mockResolvedValue([
    group({ editId: 'edit-b' }, 'video_edit', 1_000_000, 1),
  ]),
  byUser: jest.fn().mockResolvedValue([
    { userId: 'user-1', organizationId: 'org-1', _sum: { costMicroUsd: 9_000_000 }, _count: { _all: 7 } },
  ]),
  byUserNotTiedToVideo: jest.fn().mockResolvedValue([
    { userId: 'user-1', organizationId: 'org-1', _sum: { costMicroUsd: 1_000_000 } },
  ]),
  videoKeysByUser: jest.fn().mockResolvedValue([
    { userId: 'user-1', organizationId: 'org-1', captionId: 'cap-a', editId: null },
    { userId: 'user-1', organizationId: 'org-1', captionId: 'cap-a', editId: 'edit-a' },
    { userId: 'user-1', organizationId: 'org-1', captionId: null, editId: 'edit-b' },
  ]),
  countWhere: jest.fn().mockResolvedValue(1),
  editsOfCaptions: jest.fn().mockResolvedValue([{ id: 'edit-a', aiCaptionId: 'cap-a' }]),
  users: jest.fn().mockResolvedValue([{ id: 'user-1', name: 'Ana', email: 'ana@example.com' }]),
  organizations: jest.fn().mockResolvedValue([{ id: 'org-1', name: 'Bakery' }]),
  edit: jest.fn().mockResolvedValue(null),
  videoRows: jest.fn().mockResolvedValue([]),
  ...overrides,
});

const FILTER = { from: new Date('2026-12-01T00:00:00Z'), to: new Date('2026-12-13T23:59:59Z') };

describe('AI cost ledger (TCL-04): the AI costs report', () => {
  it('takes the average, the median and the highest', () => {
    expect(spread([])).toEqual({ averageMicroUsd: 0, medianMicroUsd: 0, highestMicroUsd: 0 });
    expect(spread([1, 9, 2])).toEqual({ averageMicroUsd: 4, medianMicroUsd: 2, highestMicroUsd: 9 });
    expect(spread([1, 3, 5, 7]).medianMicroUsd).toBe(4);
  });

  it('joins a caption job and its edit into one video', () => {
    const videos = videosOf([
      { key: 'cap-a', captionId: 'cap-a', editId: null, area: 'video_edit', organizationId: 'org-1', costMicroUsd: 5, calls: 3, createdAt: null },
      { key: 'cap-a', captionId: 'cap-a', editId: null, area: 'captions', organizationId: 'org-1', costMicroUsd: 2, calls: 2, createdAt: null },
    ]);
    expect(videos).toHaveLength(1);
    expect(videos[0]).toMatchObject({ editingMicroUsd: 5, captionsMicroUsd: 2, totalMicroUsd: 7, calls: 5 });
  });

  it('answers the complete cost per video, the totals, the users and the money not tied to a video', async () => {
    const repo = repository();
    const report = await new AiCostReportService(repo as any).report(FILTER);

    expect(report.perVideo).toMatchObject({
      videos: 2,
      averageMicroUsd: 4_000_000,
      medianMicroUsd: 4_000_000,
      highestMicroUsd: 7_000_000,
      editingMicroUsd: 6_000_000,
      captionsMicroUsd: 2_000_000,
    });
    expect(report.totals).toMatchObject({ costMicroUsd: 9_000_000, videoMicroUsd: 8_000_000, notTiedMicroUsd: 1_000_000 });
    expect(report.videos[0]).toMatchObject({ captionId: 'cap-a', editId: 'edit-a', organizationName: 'Bakery', totalMicroUsd: 7_000_000 });
    expect(report.videoSteps.map((s) => s.area)).toEqual(['video_edit', 'captions']);
    expect(report.notTied).toEqual([expect.objectContaining({ area: 'other', costMicroUsd: 1_000_000 })]);
    expect(report.users[0]).toMatchObject({
      name: 'Ana',
      email: 'ana@example.com',
      organizationName: 'Bakery',
      videos: 2,
      perVideoMicroUsd: 4_000_000,
      notTiedMicroUsd: 1_000_000,
    });
    expect(report.unpricedRows).toBe(1);
    // the video rows are only the editing and caption areas
    expect(repo.byCaption.mock.calls[0][0].area).toEqual({ in: ['video_edit', 'captions'] });
  });

  it('narrows every number to the chosen user', async () => {
    const repo = repository();
    await new AiCostReportService(repo as any).report({ ...FILTER, userId: 'user-1' });

    for (const call of [repo.totals, repo.byStepAndModel, repo.byCaption, repo.byUser]) {
      expect(call.mock.calls[0][0].userId).toBe('user-1');
    }
  });

  it('gives one video by its edit id with its caption job together', async () => {
    const repo = repository({
      edit: jest.fn().mockResolvedValue({ id: 'edit-a', aiCaptionId: 'cap-a' }),
      videoRows: jest.fn().mockResolvedValue([
        { area: 'captions', step: 'transcribe', model: 'm', _sum: { costMicroUsd: 10, inputTokens: 0, outputTokens: 0 }, _count: { _all: 1 } },
        { area: 'video_edit', step: 'broll', model: 'm', _sum: { costMicroUsd: 30, inputTokens: 5, outputTokens: 1 }, _count: { _all: 2 } },
      ]),
    });
    const video = await new AiCostReportService(repo as any).video('edit-a');

    expect(repo.videoRows).toHaveBeenCalledWith({ captionId: 'cap-a', editIds: ['edit-a'] });
    expect(video.totalMicroUsd).toBe(40);
    expect(video.rows[0].step).toBe('broll');
  });
});
