// update-attempt-feedback.dto.ts
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, MaxLength } from 'class-validator';

export const ATTEMPT_FEEDBACK_MAX_LENGTH = 2000;

export class UpdateAttemptFeedbackDto {
  @ApiProperty({
    description:
      'Written feedback for the Student. Leading/trailing whitespace is trimmed; ' +
      'an empty string clears the feedback.',
    example: 'Good work. Review question 3: the loop runs n + 1 times.',
    maxLength: ATTEMPT_FEEDBACK_MAX_LENGTH,
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(ATTEMPT_FEEDBACK_MAX_LENGTH)
  feedback: string;
}
