import { randomUUID } from 'node:crypto';

import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

import { REQUEST_ID_HEADER } from '../constants/app.constants';

/**
 * Assigns (or preserves) a correlation id for every request.
 *
 * When the API sits behind a gateway that already stamps `x-request-id`, that
 * value is kept so a single id follows the call across services; otherwise a
 * UUID is minted. The id is echoed back on the response header and included in
 * every log line and error body, which is what makes production debugging
 * ("find me this user's failed request") tractable.
 */
@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const incoming = req.headers[REQUEST_ID_HEADER];
    const requestId = typeof incoming === 'string' && incoming.length > 0 ? incoming : randomUUID();

    req.headers[REQUEST_ID_HEADER] = requestId;
    res.setHeader(REQUEST_ID_HEADER, requestId);
    next();
  }
}
