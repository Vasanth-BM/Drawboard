import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';

import {
  ApiEnvelopeResponse,
  ApiStandardErrors,
} from '../../common/decorators/api-standard-responses.decorator';
import { CurrentUser, type AuthenticatedIdentity } from '../../common/decorators/current-user.decorator';
import { ErrorResponseDto } from '../../shared/dto/error-response.dto';
import { UserEntity } from '../users/entities/user.entity';
import { AuthService } from './auth.service';
import { AnonymousAuthDto } from './dto/anonymous-auth.dto';
import { AuthResponseEntity } from './entities/auth-response.entity';
import { JwtAuthGuard } from './guards/jwt-auth.guard';

@ApiTags('auth')
@ApiStandardErrors()
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('anonymous')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Obtain an anonymous identity token',
    description:
      'Creates (or re-issues a token for) an anonymous identity. Send the returned `accessToken` as a bearer header on REST calls and as `auth.token` in the Socket.IO handshake so the server can verify who is drawing.',
  })
  @ApiEnvelopeResponse(AuthResponseEntity, { description: 'Identity token issued' })
  async anonymous(@Body() dto: AnonymousAuthDto): Promise<AuthResponseEntity> {
    const { accessToken, expiresIn, user } = await this.authService.authenticateAnonymous(dto);
    return { accessToken, expiresIn, user: UserEntity.fromModel(user) };
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Exchange a valid token for a fresh one',
    description: 'Extends a session without changing identity. Rejected once the current token has expired.',
  })
  @ApiEnvelopeResponse(AuthResponseEntity, { description: 'New token issued' })
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired token', type: ErrorResponseDto })
  async refresh(@CurrentUser() identity: AuthenticatedIdentity): Promise<AuthResponseEntity> {
    const user = await this.authService.resolveUser({
      sub: identity.userId,
      name: identity.displayName,
      color: identity.color,
      anon: true,
    });

    const { accessToken, expiresIn } = this.authService.issueToken(user);
    return { accessToken, expiresIn, user: UserEntity.fromModel(user) };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Resolve the identity behind the current token' })
  @ApiEnvelopeResponse(UserEntity, { description: 'The authenticated identity' })
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired token', type: ErrorResponseDto })
  async me(@CurrentUser() identity: AuthenticatedIdentity): Promise<UserEntity> {
    const user = await this.authService.resolveUser({
      sub: identity.userId,
      name: identity.displayName,
      color: identity.color,
      anon: true,
    });

    return UserEntity.fromModel(user);
  }
}
