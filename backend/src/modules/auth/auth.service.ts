import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import type { User } from '@prisma/client';
import type { Logger } from 'winston';

import { AppConfigService } from '../../config/app-config.service';
import { UsersService } from '../users/users.service';
import type { AnonymousAuthDto } from './dto/anonymous-auth.dto';

export interface IdentityTokenPayload {
  /** Subject — the user id. */
  sub: string;
  name: string;
  color: string;
  anon: boolean;
  iat?: number;
  exp?: number;
}

export interface IssuedToken {
  accessToken: string;
  expiresIn: number;
  user: User;
}

/**
 * Identity tokens.
 *
 * This is deliberately *not* a login system — the product has no passwords and
 * no accounts. What it provides is a **tamper-proof identity**: without it, a
 * client could claim any `userId` it liked on `join-room` and draw, undo or
 * erase as somebody else. A signed token means the server can attribute strokes
 * to an identity it verified rather than one the client asserted.
 *
 * Tokens are optional by design: a client with none still gets a fresh
 * anonymous identity, so the product works on first visit with zero friction,
 * and clients that do hold one get integrity on top.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
    private readonly config: AppConfigService,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  /** Mints (or re-issues) an anonymous identity token. */
  async authenticateAnonymous(dto: AnonymousAuthDto): Promise<IssuedToken> {
    const user = await this.usersService.resolveIdentity({
      userId: dto.userId,
      displayName: dto.displayName,
      color: dto.color,
    });

    return this.issueToken(user);
  }

  issueToken(user: User): IssuedToken {
    const payload: IdentityTokenPayload = {
      sub: user.id,
      name: user.displayName,
      color: user.color,
      anon: user.isAnonymous,
    };

    const accessToken = this.jwtService.sign(payload);
    const decoded = this.jwtService.decode(accessToken) as IdentityTokenPayload | null;
    const expiresIn =
      decoded?.exp && decoded.iat ? decoded.exp - decoded.iat : this.defaultExpirySeconds();

    return { accessToken, expiresIn, user };
  }

  /** Verifies a token and returns its claims. Throws on tamper or expiry. */
  verifyToken(token: string): IdentityTokenPayload {
    try {
      return this.jwtService.verify<IdentityTokenPayload>(token);
    } catch (error) {
      this.logger.debug('token verification failed', {
        context: 'AuthService',
        error: error instanceof Error ? error.message : String(error),
      });
      throw new UnauthorizedException({
        code: 'INVALID_TOKEN',
        message: 'The identity token is invalid or has expired',
      });
    }
  }

  /**
   * Verifies without throwing.
   *
   * Used on paths where a token is a bonus rather than a requirement — a
   * missing or stale token must degrade to "anonymous", not to an error page.
   */
  tryVerifyToken(token: string | undefined | null): IdentityTokenPayload | null {
    if (!token) return null;
    try {
      return this.jwtService.verify<IdentityTokenPayload>(token);
    } catch {
      return null;
    }
  }

  /** Resolves the live user behind a verified token. */
  async resolveUser(payload: IdentityTokenPayload): Promise<User> {
    const user = await this.usersService.findByIdOrNull(payload.sub);
    if (!user) {
      throw new UnauthorizedException({
        code: 'IDENTITY_REVOKED',
        message: 'The identity behind this token no longer exists',
      });
    }
    return user;
  }

  /** Extracts a bearer token from an `Authorization` header value. */
  static extractBearer(header: string | undefined): string | null {
    if (!header) return null;
    const [scheme, token] = header.split(' ');
    return scheme?.toLowerCase() === 'bearer' && token ? token : null;
  }

  private defaultExpirySeconds(): number {
    const value = this.config.auth.jwtExpiresIn;
    const match = /^(\d+)([smhd])$/.exec(value);
    if (!match) return 7 * 24 * 60 * 60;

    const amount = Number(match[1]);
    const multiplier = { s: 1, m: 60, h: 3600, d: 86_400 }[match[2] as 's' | 'm' | 'h' | 'd'];
    return amount * multiplier;
  }
}
