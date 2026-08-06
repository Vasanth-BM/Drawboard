import { OmitType, PartialType } from '@nestjs/swagger';

import { CreateUserDto } from './create-user.dto';

/**
 * Mutable subset of a user profile.
 *
 * `isAnonymous` is excluded: promoting an anonymous identity to a registered
 * one is an authentication concern, not a profile edit, and allowing it here
 * would let a client flip the flag with a plain PATCH.
 */
export class UpdateUserDto extends PartialType(OmitType(CreateUserDto, ['isAnonymous'] as const)) {}
