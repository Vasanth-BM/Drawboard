import { ApiProperty } from '@nestjs/swagger';

import { UserEntity } from '../../users/entities/user.entity';

export class AuthResponseEntity {
  @ApiProperty({ description: 'Signed identity token. Send as `Authorization: Bearer <token>` or in the socket handshake `auth.token`.' })
  accessToken!: string;

  @ApiProperty({ example: 604_800, description: 'Token lifetime in seconds' })
  expiresIn!: number;

  @ApiProperty({ type: () => UserEntity })
  user!: UserEntity;
}
