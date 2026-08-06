import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** Swagger model for the uniform error envelope produced by `AllExceptionsFilter`. */
export class ErrorResponseDto {
  @ApiProperty({ example: false })
  success!: false;

  @ApiProperty({ example: 404 })
  statusCode!: number;

  @ApiProperty({ example: 'ROOM_NOT_FOUND', description: 'Stable machine-readable error code' })
  code!: string;

  @ApiProperty({ example: 'Room "AB12CD" does not exist or has expired' })
  message!: string;

  @ApiPropertyOptional({ description: 'Field-level or contextual error detail' })
  details?: unknown;

  @ApiProperty({ example: '/api/v1/rooms/AB12CD' })
  path!: string;

  @ApiProperty({ example: 'GET' })
  method!: string;

  @ApiPropertyOptional({ example: '4f0a2e1c-1f1a-4c4a-9a3e-4b3f2f6f8a11' })
  requestId?: string;

  @ApiProperty({ example: '2026-08-06T10:15:30.000Z' })
  timestamp!: string;
}
