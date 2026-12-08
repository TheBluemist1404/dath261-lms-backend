-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'FEEDBACK_RECEIVED';

-- AlterTable
ALTER TABLE "quiz_attempts" ADD COLUMN     "feedback" TEXT,
ADD COLUMN     "feedback_at" TIMESTAMP(3);

