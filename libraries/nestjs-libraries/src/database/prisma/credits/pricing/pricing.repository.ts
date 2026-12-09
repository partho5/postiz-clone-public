// Pricing config: the action registry the sync writes.
import { Injectable } from '@nestjs/common';
import { CreditUnit, Prisma } from '@prisma/client';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

export interface SyncedAction {
  key: string;
  cost: number;
  unit: CreditUnit;
  description: string;
}

@Injectable()
export class PricingRepository {
  constructor(
    private readonly _creditAction: PrismaRepository<'creditAction'>
  ) {}

  // Every registered action.
  listActions() {
    return this._creditAction.model.creditAction.findMany();
  }

  // One registered action, or null.
  getAction(key: string) {
    return this._creditAction.model.creditAction.findUnique({
      where: { key },
    });
  }

  // Registers an action at version 1; false when it already exists.
  async createAction(action: SyncedAction) {
    try {
      await this._creditAction.model.creditAction.create({
        data: {
          key: action.key,
          cost: action.cost,
          unit: action.unit,
          description: action.description,
        },
      });
      return true;
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        return false;
      }
      throw err;
    }
  }

  // Replaces an action's price and bumps its version by one, only if it is still at
  // `version`; returns the new version, or null when it moved.
  async repriceAction(action: SyncedAction, version: number) {
    const { count } = await this._creditAction.model.creditAction.updateMany({
      where: { key: action.key, version },
      data: {
        cost: action.cost,
        unit: action.unit,
        description: action.description,
        version: { increment: 1 },
      },
    });
    return count ? version + 1 : null;
  }

  // Changes an action's description only.
  describeAction(key: string, description: string) {
    return this._creditAction.model.creditAction.updateMany({
      where: { key },
      data: { description },
    });
  }

  // Unregisters actions.
  removeActions(keys: string[]) {
    return this._creditAction.model.creditAction.deleteMany({
      where: { key: { in: keys } },
    });
  }
}
