import { Global, Module } from '@nestjs/common';
import { JwtModule, type JwtSignOptions } from '@nestjs/jwt';

import { AppConfigService } from '../../config/app-config.service';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard, OptionalJwtAuthGuard } from './guards/jwt-auth.guard';

/**
 * Identity issuing and verification.
 *
 * Global because the WebSocket gateway also needs to verify handshake tokens,
 * and threading `AuthModule` through the transport layer would couple it to an
 * authentication implementation it does not otherwise care about.
 */
@Global()
@Module({
  imports: [
    UsersModule,
    JwtModule.registerAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        secret: config.auth.jwtSecret,
        signOptions: {
          // `jsonwebtoken` types `expiresIn` as a template literal union
          // (`'7d'`, `'30m'`, …). The value is configuration, so its literal
          // form is unknowable at compile time; Joi validates it at boot.
          expiresIn: config.auth.jwtExpiresIn as JwtSignOptions['expiresIn'],
          issuer: 'drawboard',
          algorithm: 'HS256',
        },
        verifyOptions: {
          issuer: 'drawboard',
          // Pin the algorithm: accepting whatever the token declares is how
          // `alg: none` and HS/RS confusion attacks get in.
          algorithms: ['HS256'],
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtAuthGuard, OptionalJwtAuthGuard],
  exports: [AuthService, JwtAuthGuard, OptionalJwtAuthGuard, JwtModule],
})
export class AuthModule {}
