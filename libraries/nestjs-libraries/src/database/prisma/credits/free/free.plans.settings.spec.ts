// Free video plans (set TSF): the settings read from the environment, with defaults and warnings, never a crash.
import { FreePlansSettings } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.settings';

describe('free video plans: FreePlansSettings', () => {
  it('uses the defaults for an empty environment, and guest plans stay closed', () => {
    const settings = new FreePlansSettings({});

    expect(settings.signedOut).toBe(3);
    expect(settings.total).toBe(10);
    expect(settings.dailyCap).toBe(300);
    expect(settings.revisions).toBe(3);
    expect(settings.testDeviceIds.size).toBe(0);
    expect(settings.guestAvailable).toBe(false);
  });

  it('reads the numbers from the environment', () => {
    const settings = new FreePlansSettings({
      FREE_PLANS_SIGNED_OUT: '5',
      FREE_PLANS_TOTAL: '20',
      FREE_PLANS_DAILY_CAP: '0',
      FREE_PLAN_REVISIONS: ' 1 ',
    });

    expect(settings.signedOut).toBe(5);
    expect(settings.total).toBe(20);
    expect(settings.dailyCap).toBe(0);
    expect(settings.revisions).toBe(1);
  });

  it('falls back to the default for an invalid number instead of crashing', () => {
    const settings = new FreePlansSettings({
      FREE_PLANS_SIGNED_OUT: 'three',
      FREE_PLANS_TOTAL: '-4',
      FREE_PLANS_DAILY_CAP: '1.5',
      FREE_PLAN_REVISIONS: '99999999999',
    });

    expect(settings.signedOut).toBe(3);
    expect(settings.total).toBe(10);
    expect(settings.dailyCap).toBe(300);
    expect(settings.revisions).toBe(3);
  });

  it('reads the test device ids as a trimmed, lower-case comma list', () => {
    const settings = new FreePlansSettings({
      FREE_PLANS_TEST_DEVICE_IDS: ' AAA-1 , bbb-2,,',
    });

    expect(settings.isTestDevice('aaa-1')).toBe(true);
    expect(settings.isTestDevice('BBB-2')).toBe(true);
    expect(settings.isTestDevice('ccc-3')).toBe(false);
  });

  it('opens guest plans only with both a project number and a JSON key', () => {
    const key = JSON.stringify({ type: 'service_account' });

    expect(new FreePlansSettings({ PLAY_INTEGRITY_PROJECT_NUMBER: '123456' }).guestAvailable).toBe(false);
    expect(new FreePlansSettings({ PLAY_INTEGRITY_SA_KEY: key }).guestAvailable).toBe(false);
    const open = new FreePlansSettings({
      PLAY_INTEGRITY_PROJECT_NUMBER: '123456',
      PLAY_INTEGRITY_SA_KEY: key,
    });
    expect(open.guestAvailable).toBe(true);
    expect(open.integrityProjectNumber).toBe('123456');
    expect(open.integritySaKey).toBe(key);
  });

  it('ignores a project number that is not digits and a key that is not a JSON object', () => {
    const settings = new FreePlansSettings({
      PLAY_INTEGRITY_PROJECT_NUMBER: 'my-project',
      PLAY_INTEGRITY_SA_KEY: 'not json',
    });

    expect(settings.integrityProjectNumber).toBeNull();
    expect(settings.integritySaKey).toBeNull();
    expect(settings.guestAvailable).toBe(false);
    expect(new FreePlansSettings({ PLAY_INTEGRITY_SA_KEY: '[1]' }).integritySaKey).toBeNull();
  });
});
