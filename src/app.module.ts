import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { validateEnvironment } from './config/env.validation.js';
import { HealthModule } from './health/health.module.js';
import { DatabaseModule } from './infrastructure/database/database.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { AccessTokenGuard } from './modules/auth/guards/access-token.guard.js';
import { CollaborationModule } from './modules/collaboration/collaboration.module.js';
import { CourseBlockModule } from './modules/course-blocks/course-block.module.js';
import { CourseModule } from './modules/courses/course.module.js';
import { DiscussionModule } from './modules/discussion/discussion.module.js';
import { EnrollmentModule } from './modules/enrollments/enrollment.module.js';
import { NotificationModule } from './modules/notification/notification.module.js';
import { PagesModule } from './modules/pages/pages.module.js';
import { ProgressModule } from './modules/progress/progress.module.js';
import { QuizModule } from './modules/quiz/quiz.module.js';
import { ReferencesModule } from './modules/references/references.module.js';
import { SearchModule } from './modules/search/search.module.js';
import { UsersModule } from './modules/users/user.module.js';
import { WorkspacesModule } from './modules/workspaces/workspaces.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnvironment,
      envFilePath: '.env',
    }),
    DatabaseModule,
    HealthModule,
    CourseBlockModule,
    CourseModule,
    AuthModule,
    UsersModule,
    CollaborationModule,
    WorkspacesModule,
    PagesModule,
    DiscussionModule,
    ReferencesModule,
    SearchModule,
    EnrollmentModule,
    ProgressModule,
    QuizModule,
    NotificationModule,
    AuditModule,
    AdminModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: AccessTokenGuard,
    },
  ],
})
export class AppModule {}
