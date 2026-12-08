import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';

export class ResetPasswordDto {
  @ApiProperty({ description: 'Token from the reset link in the email' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  token!: string;

  @ApiProperty({
    description: 'New account password',
    minLength: 8,
    maxLength: 72,
    writeOnly: true,
    example: 'a-new-password',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password!: string;
}
