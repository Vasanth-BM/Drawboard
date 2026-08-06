import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';

import type {
  AuthenticatedIdentity,
  RequestWithIdentity,
} from '../../../common/decorators/current-user.decorator';
import { AuthService } from '../auth.service';

/**
 * Attaches a verified identity to the request when a bearer token is present.
 *
 * Never rejects. Endpoints in this application are usable anonymously by
 * design; the guard's job is to upgrade a request from "claims to be X" to
 * "proved it is X" when it can, and to leave it anonymous when it cannot.
 */
@Injectable()
export class OptionalJwtAuthGuard implements CanActivate {
  constructor(protected readonly authService: AuthService) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;

    const request = context.switchToHttp().getRequest<RequestWithIdentity>();
    const token = AuthService.extractBearer(request.headers.authorization);
    const payload = this.authService.tryVerifyToken(token);

    if (payload) {
      request.identity = {
        userId: payload.sub,
        displayName: payload.name,
        color: payload.color,
      } satisfies AuthenticatedIdentity;
    }

    return true;
  }
}

/**
 * Requires a valid bearer token.
 *
 * Applied only to endpoints that act *as* an identity (e.g. `GET /auth/me`),
 * where proceeding anonymously would be meaningless rather than merely limited.
 */
@Injectable()
export class JwtAuthGuard extends OptionalJwtAuthGuard {
  override canActivate(context: ExecutionContext): boolean {
    super.canActivate(context);

    const request = context.switchToHttp().getRequest<RequestWithIdentity>();
    if (!request.identity) {
      throw new UnauthorizedException({
        code: 'AUTHENTICATION_REQUIRED',
        message: 'A valid identity token is required for this endpoint',
      });
    }

    return true;
  }
}
