import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';

export class ChangePasswordDto {
  @ApiProperty({ example: 'your-current-password', maxLength: 72, writeOnly: true })
  @IsString()
  @IsNotEmpty()
  @MaxLength(72)
  currentPassword!: string;

  @ApiProperty({
    example: 'your-new-password',
    minLength: 8,
    maxLength: 72,
    description: 'Same rules as the registration password.',
    writeOnly: true,
  })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  newPassword!: string;
}
