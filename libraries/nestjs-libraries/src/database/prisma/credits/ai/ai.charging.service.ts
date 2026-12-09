// AI charging: every user-initiated AI request reserves credits before anything is generated,
// commits what it used, and gives the rest back.
import { HttpException, Injectable } from '@nestjs/common';
import { CreditLedger, Prisma } from '@prisma/client';
import { isPlainObject } from 'lodash';
import {
  CreditsRepository,
  IdempotencyConflictError,
  InsufficientCreditsError,
} from '@gitroom/nestjs-libraries/database/prisma/credits/credits.repository';
import {
  CreditsService,
  InsufficientCreditsException,
} from '@gitroom/nestjs-libraries/database/prisma/credits/credits.service';
import { AccountsService } from '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.service';
import { editBlocks } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/edit.blocks';

// What is charged: only an AI edit. AI text is free (gated by the plan's features), and AI pictures, AI videos and
// clipping are off until the pricing file switches them on.
export type AiKind = 'edit';

// The levels of an AI video edit (ai.video-editing); each is its own action, ai.edit.<level>.
export const AI_EDIT_LEVELS = ['basic', 'standard', 'heavy'] as const;
export type AiEditLevel = (typeof AI_EDIT_LEVELS)[number];

// The idempotency key of the credits held for an AI edit: its id, so the job holds them once.
export const editCreditsKey = (editId: string) => `ai:edit:${editId}`;

// The key of the charge an edit is paid by: its own, or the committed one of the run it repeats (R15).
export const editChargeKey = (edit: { id: string; creditKey: string | null }) =>
  edit.creditKey ?? editCreditsKey(edit.id);

export interface AiChargeRequest {
  organizationId: string;
  userId?: string;
  kind: AiKind;
  // edit: seconds of the recording, charged per started 3 minutes (with the tolerance of the pricing file)
  quantity?: number;
  // edit: the level, which names the action
  editLevel?: AiEditLevel;
  idempotencyKey: string;
  metadata?: Prisma.InputJsonValue;
}

export interface AiEstimate {
  actionKey: string;
  unitCost: number;
  units: number;
  amount: number;
}

// What an AI edit costs a workspace at one level (contract C2): credits for the whole edit, the same in videos
// (1 video = the credits of an Advanced edit block), and whether the workspace can pay it now.
export interface AiEditLevelQuote {
  credits: number;
  videos: number;
  enough: boolean;
}

// The answer of GET /public/v1/ai-edits/quote (contract C2).
export interface AiEditQuote {
  seconds: number;
  blocks: number;
  balance: { whole: number; trialLeft: number };
  levels: Record<AiEditLevel, AiEditLevelQuote>;
}

@Injectable()
export class AiChargingService {
  constructor(
    private _creditsService: CreditsService,
    private _creditsRepository: CreditsRepository,
    private _accountsService: AccountsService
  ) {}

  // Reserves the credits, runs the generation, then commits what it used (actualUnits of the
  // result, the whole reservation when it says nothing) or releases everything when it throws.
  async charge<T>(
    request: AiChargeRequest,
    run: () => Promise<T>,
    actualUnits?: (result: T) => number | undefined
  ): Promise<T> {
    await this.reserve(request);
    let result: T;
    try {
      result = await run();
    } catch (err) {
      // The real failure is what the caller must see; a reservation that could not be
      // released stays visible as reserved and is released by the reconciliation job
      await this.finish(
        request.idempotencyKey,
        { ok: false },
        request.organizationId
      ).catch((releaseErr) =>
        console.error(
          'ai charging: release failed',
          request.idempotencyKey,
          releaseErr
        )
      );
      throw err;
    }
    await this.finish(
      request.idempotencyKey,
      { ok: true, actualUnits: actualUnits?.(result) },
      request.organizationId
    );
    return result;
  }

  // Holds the credits of a request whose generation finishes elsewhere (a workflow); refused with
  // 402 when they are not there. Safe to repeat with one key.
  async reserve(request: AiChargeRequest): Promise<CreditLedger> {
    const account = await this.account(request.organizationId);
    const { actionKey, units } = this.priced(request);
    const quote = await this._creditsService.quote(
      actionKey,
      units,
      account.planKey
    );
    try {
      const { ledger } = await this._creditsRepository.reserve({
        accountId: account.id,
        organizationId: request.organizationId,
        userId: request.userId,
        actionKey,
        actionVersion: quote.actionVersion,
        quantity: units,
        unitCost: quote.unitCost,
        idempotencyKey: request.idempotencyKey,
        metadata: {
          kind: request.kind,
          ...(request.editLevel ? { editLevel: request.editLevel } : {}),
          ...(isPlainObject(request.metadata)
            ? (request.metadata as object)
            : {}),
        },
        // a retry of a request whose earlier attempt was released holds the credits again
        reopenReleased: true,
      });
      return ledger;
    } catch (err) {
      throw this.toHttp(err);
    }
  }

  // Ends a reserved request: commits it (actualUnits of the action, at the price it was reserved
  // at, never more than reserved) or releases it. Repeating it changes nothing. A backend caller
  // passes the workspace id; only the orchestrator may finish by key alone.
  async finish(
    idempotencyKey: string,
    outcome: { ok: true; actualUnits?: number } | { ok: false },
    organizationId?: string
  ): Promise<void> {
    if (!outcome.ok) {
      await this._creditsService.release(idempotencyKey, organizationId);
      return;
    }

    let actual: number | undefined;
    if (outcome.actualUnits !== undefined) {
      if (!Number.isFinite(outcome.actualUnits)) {
        throw new HttpException(`Invalid units ${outcome.actualUnits}`, 400);
      }
      const accountId =
        organizationId === undefined
          ? undefined
          : await this._accountsService.getAccountIdForOrganization(
              organizationId
            );
      const ledger = await this._creditsRepository.ledgerByKey(
        idempotencyKey,
        accountId
      );
      if (ledger) {
        actual = Math.min(
          ledger.reserved,
          Math.ceil(Math.max(0, outcome.actualUnits)) * ledger.unitCost
        );
      }
    }
    await this._creditsService.commit(idempotencyKey, actual, organizationId);
  }

  // What a request would cost this workspace's account now.
  async estimate(
    organizationId: string,
    request: Omit<AiChargeRequest, 'organizationId' | 'idempotencyKey'>
  ): Promise<AiEstimate> {
    const account = await this.account(organizationId);
    const { actionKey, units } = this.priced(request);
    const quote = await this._creditsService.quote(
      actionKey,
      units,
      account.planKey
    );
    return {
      actionKey,
      unitCost: quote.unitCost,
      units,
      amount: quote.amount,
    };
  }

  // What an AI edit of a recording this many seconds long costs this workspace at every level, and what it can spend
  // now: free AI edits (TRIAL buckets) count whole videos of the Advanced level, the unit of every count (R2).
  async editQuote(organizationId: string, seconds: number): Promise<AiEditQuote> {
    const [estimates, balance, trial] = await Promise.all([
      Promise.all(
        AI_EDIT_LEVELS.map((level) =>
          this.estimate(organizationId, {
            kind: 'edit',
            editLevel: level,
            quantity: seconds,
          })
        )
      ),
      this._creditsService.balance(organizationId),
      this._creditsService.trialBalance(organizationId),
    ]);
    const video = estimates[AI_EDIT_LEVELS.indexOf('heavy')].unitCost;
    return {
      seconds,
      blocks: estimates[0].units,
      balance: {
        whole: Math.floor(balance.available / video),
        trialLeft: Math.floor(trial / video),
      },
      levels: Object.fromEntries(
        AI_EDIT_LEVELS.map((level, index) => [
          level,
          {
            credits: estimates[index].amount,
            videos: estimates[index].amount / video,
            enough: balance.available >= estimates[index].amount,
          },
        ])
      ) as Record<AiEditLevel, AiEditLevelQuote>,
    };
  }

  // Whether the charge held under this key is committed: an AI edit that ran to the end was paid for.
  async isCommitted(organizationId: string, idempotencyKey: string) {
    const accountId = await this._accountsService.getAccountIdForOrganization(
      organizationId
    );
    const ledger = await this._creditsRepository.ledgerByKey(
      idempotencyKey,
      accountId
    );
    return ledger?.status === 'COMMITTED';
  }

  // The action a request is charged under and how many units of it.
  private priced(
    request: Pick<AiChargeRequest, 'kind' | 'quantity' | 'editLevel'>
  ) {
    switch (request.kind) {
      case 'edit':
        return {
          actionKey: `ai.edit.${this.editLevel(request.editLevel)}`,
          units: editBlocks(this.wholeUnits(request.quantity ?? 1)),
        };
      default:
        throw new HttpException(`Unknown AI kind ${request.kind}`, 400);
    }
  }

  // A count of units: an integer of at least one.
  private wholeUnits(quantity: number) {
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new HttpException(`Invalid quantity ${quantity}`, 400);
    }
    return quantity;
  }

  // The level of an AI edit, one of AI_EDIT_LEVELS.
  private editLevel(level?: string) {
    if (!AI_EDIT_LEVELS.includes(level as AiEditLevel)) {
      throw new HttpException(`Invalid edit level ${level}`, 400);
    }
    return level as AiEditLevel;
  }

  // The account of a workspace, with its plan.
  private async account(organizationId: string) {
    const accountId = await this._accountsService.getAccountIdForOrganization(
      organizationId
    );
    return (await this._accountsService.getAccountById(accountId))!;
  }

  // The HTTP answer for what the engine's reserve throws: 402 with the credits, 409 for a key held elsewhere.
  private toHttp(err: unknown) {
    if (err instanceof InsufficientCreditsError) {
      return new InsufficientCreditsException(err.required, err.available);
    }
    if (err instanceof IdempotencyConflictError) {
      return new HttpException(err.message, 409);
    }
    return err;
  }
}
