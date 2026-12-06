// Activity tracker (api.activity-tracker): the guard of the log-per-person routes of /admin/tracker (TSD-09): people,
// the log of one person and one stored payload answer 403 to anyone who is not a super admin, and pass the query on
// to TrackerPeopleService for a super admin. Lives with the tracker specs: the jest config reads specs from
// libraries/nestjs-libraries/src only (the other AdminTrackerController specs are here too).
import { HttpException } from '@nestjs/common';
import { User } from '@prisma/client';
import { AdminTrackerController } from '@gitroom/backend/api/routes/admin.tracker.controller';

function build() {
  const people = {
    people: jest.fn(async () => ({ people: [], nextCursor: null })),
    log: jest.fn(async () => ({ lines: [] })),
    data: jest.fn(async () => ({ payload: {} })),
  };
  const controller = new AdminTrackerController({} as never, {} as never, people as never);
  return { controller, people };
}

describe('api.activity-tracker: the log-per-person routes (TSD-09)', () => {
  const notAdmin = { isSuperAdmin: false } as User;
  const admin = { isSuperAdmin: true } as User;

  it.each([
    ['people', (c: AdminTrackerController) => c.people(notAdmin, 'q')],
    ['personLog', (c: AdminTrackerController) => c.personLog(notAdmin, 'user-1')],
    ['personData', (c: AdminTrackerController) => c.personData(notAdmin, 'user-1', 'edit-1', '1')],
  ])('answers 403 from %s to a user who is not a super admin', async (_name, call) => {
    const { controller, people } = build();
    const refused = call(controller);
    await expect(refused).rejects.toBeInstanceOf(HttpException);
    await expect(refused).rejects.toMatchObject({ status: 403 });
    expect(people.people).not.toHaveBeenCalled();
    expect(people.log).not.toHaveBeenCalled();
    expect(people.data).not.toHaveBeenCalled();
  });

  it('answers 403 to a request with no user at all', async () => {
    const { controller } = build();
    await expect(controller.people(undefined as unknown as User)).rejects.toMatchObject({ status: 403 });
  });

  it('passes the query on to the people service for a super admin', async () => {
    const { controller, people } = build();
    expect(await controller.people(admin, 'one@', 'cur', '20', 'errors')).toEqual({ people: [], nextCursor: null });
    expect(people.people).toHaveBeenCalledWith({ q: 'one@', cursor: 'cur', limit: '20', sort: 'errors' });

    await controller.personLog(admin, 'device-9', 'a', 'b', 'cur', '100');
    expect(people.log).toHaveBeenCalledWith('device-9', { from: 'a', to: 'b', cursor: 'cur', limit: '100' });

    await controller.personData(admin, 'user-1', 'edit-1', '3', 'plan', 't1', 'cap-1');
    expect(people.data).toHaveBeenCalledWith('user-1', {
      edit: 'edit-1',
      seq: '3',
      stage: 'plan',
      task: 't1',
      caption: 'cap-1',
    });
  });
});
