import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, MaxLength } from 'class-validator';

export class ForgotPasswordDto {
  @ApiProperty({ description: 'Email of the account to recover', example: 'student@example.com' })
  @IsEmail()
  @MaxLength(254)
  email!: string;
}
