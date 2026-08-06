import { SetMetadata } from '@nestjs/common';

export const NO_TRANSFORM_KEY = 'no_response_transform';

/**
 * Opts a handler out of the global response envelope.
 *
 * Used by `/health`, whose payload is consumed by orchestrators (Docker,
 * Kubernetes, load balancers) that expect Terminus' native shape and would not
 * understand `{ success, data }`.
 */
export const NoTransform = (): MethodDecorator & ClassDecorator =>
  SetMetadata(NO_TRANSFORM_KEY, true);
