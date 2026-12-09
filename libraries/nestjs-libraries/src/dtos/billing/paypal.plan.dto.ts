// PayPal subscriptions: the request bodies of the plan routes.
import { IsString, MinLength } from 'class-validator';

// The plan an owner subscribes to, previews a move to, or moves to.
export class PlanKeyDto {
  @IsString()
  @MinLength(1)
  planKey: string;
}

// The PayPal subscription an owner returns from approving.
export class PlanConfirmDto {
  @IsString()
  @MinLength(1)
  subscriptionId: string;
}

// The PayPal order of an upgrade an owner returns from approving.
export class PlanChangeConfirmDto {
  @IsString()
  @MinLength(1)
  orderId: string;
}
