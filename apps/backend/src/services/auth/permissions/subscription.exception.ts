import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
} from '@nestjs/common';
import {
  FeatureRefusal,
  SubscriptionException,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';

// Answers a request whose plan lacks a feature as `{ statusCode, code, feature, requiredPlan, message, url }`; the
// message is the sentence the pricing file words for the feature.
@Catch(SubscriptionException)
export class SubscriptionExceptionFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const status = exception.getStatus();
    const refusal = exception.getResponse() as FeatureRefusal;

    response.status(status).json({
      statusCode: status,
      ...refusal,
      url: process.env.FRONTEND_URL + '/billing',
    });
  }
}
