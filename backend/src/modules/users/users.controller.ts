import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';

import {
  ApiEnvelopeResponse,
  ApiStandardErrors,
} from '../../common/decorators/api-standard-responses.decorator';
import { ErrorResponseDto } from '../../shared/dto/error-response.dto';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UserEntity } from './entities/user.entity';
import { UsersService } from './users.service';

@ApiTags('users')
@ApiStandardErrors()
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a user',
    description:
      'Creates an identity. Omit every field to mint an anonymous participant with a generated name and presence colour.',
  })
  @ApiEnvelopeResponse(UserEntity, { status: HttpStatus.CREATED, description: 'User created' })
  async create(@Body() dto: CreateUserDto): Promise<UserEntity> {
    return UserEntity.fromModel(await this.usersService.create(dto));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Fetch a public user profile' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiEnvelopeResponse(UserEntity, { description: 'The user' })
  @ApiNotFoundResponse({ description: 'User does not exist', type: ErrorResponseDto })
  async findOne(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string): Promise<UserEntity> {
    return UserEntity.fromModel(await this.usersService.findById(id));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a user profile (display name / colour)' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiEnvelopeResponse(UserEntity, { description: 'Updated user' })
  @ApiNotFoundResponse({ description: 'User does not exist', type: ErrorResponseDto })
  async update(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateUserDto,
  ): Promise<UserEntity> {
    return UserEntity.fromModel(await this.usersService.update(id, dto));
  }
}
