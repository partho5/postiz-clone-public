import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AuthService } from '@gitroom/backend/services/auth/auth.service';
import { PoliciesGuard } from '@gitroom/backend/services/auth/permissions/permissions.guard';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { UploadModule } from '@gitroom/nestjs-libraries/upload/upload.module';
import { OpenaiService } from '@gitroom/nestjs-libraries/openai/openai.service';
import { ExtractContentService } from '@gitroom/nestjs-libraries/openai/extract.content.service';
import { CodesService } from '@gitroom/nestjs-libraries/services/codes.service';
import { PublicIntegrationsController } from '@gitroom/backend/public-api/routes/v1/public.integrations.controller';
import { PublicContentPlanController } from '@gitroom/backend/public-api/routes/v1/public.content.plan.controller';
import { PublicContentPlanInstantController } from '@gitroom/backend/public-api/routes/v1/public.content.plan.instant.controller';
import { InstantPlanAccess } from '@gitroom/backend/public-api/routes/v1/instant.plan.access';
import { PublicWebLinkController } from '@gitroom/backend/public-api/routes/v1/public.web.link.controller';
import { PublicAuthMiddleware } from '@gitroom/backend/services/auth/public.auth.middleware';
import { SuperAdminGuard } from '@gitroom/backend/services/auth/super.admin.guard';
import { IdempotencyMiddleware } from '@gitroom/backend/services/idempotency/idempotency.middleware';

const authenticatedController = [
  PublicIntegrationsController,
  PublicWebLinkController,
  PublicContentPlanController,
  PublicContentPlanInstantController,
];
@Module({
  imports: [UploadModule],
  controllers: process.env.MCP_ONLY ? [] : [...authenticatedController],
  providers: [
    AuthService,
    OpenaiService,
    ExtractContentService,
    PoliciesGuard,
    PermissionsService,
    CodesService,
    IntegrationManager,
    SuperAdminGuard,
    InstantPlanAccess,
  ],
  get exports() {
    return [...this.imports, ...this.providers];
  },
})
export class PublicApiModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(PublicAuthMiddleware, IdempotencyMiddleware)
      .forRoutes(...authenticatedController);
  }
}

