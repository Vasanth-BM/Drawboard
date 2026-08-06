import { applyDecorators, HttpStatus, Type } from '@nestjs/common';
import {
  ApiExtraModels,
  ApiInternalServerErrorResponse,
  ApiResponse,
  ApiTooManyRequestsResponse,
  getSchemaPath,
} from '@nestjs/swagger';

import { ErrorResponseDto } from '../../shared/dto/error-response.dto';

/**
 * Documents the global response envelope for a handler.
 *
 * Because `TransformInterceptor` wraps every payload in `{ success, data }`,
 * the raw DTO on its own would document a lie. This decorator keeps Swagger
 * honest without repeating the envelope schema in 20 controllers.
 */
export const ApiEnvelopeResponse = <TModel extends Type<unknown>>(
  model: TModel,
  options: { status?: HttpStatus; description?: string; isArray?: boolean } = {},
) => {
  const { status = HttpStatus.OK, description, isArray = false } = options;

  return applyDecorators(
    ApiExtraModels(model),
    ApiResponse({
      status,
      description,
      schema: {
        type: 'object',
        required: ['success', 'data', 'timestamp'],
        properties: {
          success: { type: 'boolean', example: true },
          data: isArray
            ? { type: 'array', items: { $ref: getSchemaPath(model) } }
            : { $ref: getSchemaPath(model) },
          timestamp: { type: 'string', format: 'date-time' },
        },
      },
    }),
  );
};

/** Attaches the error responses every endpoint can produce. */
export const ApiStandardErrors = () =>
  applyDecorators(
    ApiTooManyRequestsResponse({ description: 'Rate limit exceeded', type: ErrorResponseDto }),
    ApiInternalServerErrorResponse({ description: 'Unexpected server error', type: ErrorResponseDto }),
  );
