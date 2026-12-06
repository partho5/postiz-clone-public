// ai.video-editing (TSD-02): the edits repository never loses an edit from the super admin's view. A set-aside edit
// (a FAILED one tried again, one whose credit hold was refused, one of the other flow) only changes its session, and
// the user's edits are read with no session filter, so it is still returned. Runs on a hand-made Prisma model; needs no
// database.
import { AiVideoEditsRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edits.repository';

// A repository on a stand-in edit model.
const build = (model: Record<string, jest.Mock>) =>
  new AiVideoEditsRepository({ model: { aiVideoEdit: model } } as any, {} as any, {} as any);

describe('ai.video-editing: AiVideoEditsRepository (TSD-02)', () => {
  it('reads the edits of a user with no session filter, so set-aside edits are returned too', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const since = new Date('2026-12-01T00:00:00Z');
    const until = new Date('2026-12-05T00:00:00Z');

    await build({ findMany }).editsOfUser('user-1', since, until);

    const where = findMany.mock.calls[0][0].where;
    expect(where).toEqual({ userId: 'user-1', createdAt: { gte: since, lte: until } });
    expect(where).not.toHaveProperty('sessionId');
    expect(where).not.toHaveProperty('deletedAt');
  });

  it('sets an edit aside by changing only its session, keeping the row', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const deleteMany = jest.fn();

    await build({ updateMany, deleteMany }).setAside('org-1', 'edit-1', 'rec-1:failed:edit-1');

    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'edit-1', organizationId: 'org-1' },
      data: { sessionId: 'rec-1:failed:edit-1' },
    });
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('finds a recording\'s edit by its exact session, so a set-aside edit is never the recording\'s job', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);

    await build({ findFirst }).findBySession('org-1', 'rec-1', 'heavy');

    expect(findFirst).toHaveBeenCalledWith({ where: { organizationId: 'org-1', sessionId: 'rec-1', level: 'heavy' } });
  });
});
