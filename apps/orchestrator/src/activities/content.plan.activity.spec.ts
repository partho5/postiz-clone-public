import { ApplicationFailure } from '@temporalio/activity';
import {
  PlanAiFailed,
  PlanNotConfigured,
} from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.generator';
import { ContentPlanActivity } from './content.plan.activity';

const makeActivity = () => {
  const planService = {
    generateWeek: jest.fn(),
    regenerateDays: jest.fn(),
    regenerateDay: jest.fn(),
    replan: jest.fn(),
    refineInstantIdea: jest.fn(),
    weekFailed: jest.fn(),
    daysFailed: jest.fn(),
    dayFailed: jest.fn(),
    replanFailed: jest.fn(),
    instantFailed: jest.fn(),
  };
  const sessionService = {
    buildProposal: jest.fn(),
    sessionFailed: jest.fn(),
  };
  const setupService = {
    buildProposal: jest.fn(),
    proposalFailed: jest.fn(),
  };
  const activity = new ContentPlanActivity(
    planService as any,
    sessionService as any,
    setupService as any
  );
  return { activity, planService, sessionService, setupService };
};

describe('ContentPlanActivity failure reason propagation', () => {
  it('wraps PlanAiFailed into a non-retryable ApplicationFailure carrying its reason', async () => {
    const { activity, sessionService } = makeActivity();
    sessionService.buildProposal.mockRejectedValueOnce(new PlanAiFailed('nope', 'refused'));

    let caught: unknown;
    try {
      await activity.contentPlanRunJob({ kind: 'session_proposal', id: 's-1' });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApplicationFailure);
    expect(caught).toMatchObject({ type: 'refused', nonRetryable: true });
  });

  it('wraps PlanNotConfigured into a non-retryable ApplicationFailure with type not_configured', async () => {
    const { activity, sessionService } = makeActivity();
    sessionService.buildProposal.mockRejectedValueOnce(new PlanNotConfigured());

    let caught: unknown;
    try {
      await activity.contentPlanRunJob({ kind: 'session_revise', id: 's-2', feedback: 'shorter' });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApplicationFailure);
    expect(caught).toMatchObject({ type: 'not_configured', nonRetryable: true });
  });

  it('forwards validated failure reasons and drops unknown ones in contentPlanJobFailed', async () => {
    const { activity, sessionService } = makeActivity();

    await activity.contentPlanJobFailed({ kind: 'session_proposal', id: 's-1', reason: 'timeout' });
    await activity.contentPlanJobFailed({
      kind: 'session_revise',
      id: 's-2',
      reason: 'unknown_value' as any,
    });

    expect(sessionService.sessionFailed).toHaveBeenNthCalledWith(1, 's-1', 'timeout');
    expect(sessionService.sessionFailed).toHaveBeenNthCalledWith(2, 's-2', undefined);
  });
});
