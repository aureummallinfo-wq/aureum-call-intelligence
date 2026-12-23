import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ArrayNotEmpty, IsArray, IsString, MaxLength, MinLength } from 'class-validator';

import { CurrentUser, Roles } from '../auth/auth.guard';
import { AccessTokenPayload } from '../auth/jwt.service';
import { ApiKeysService } from './apikeys.service';

class CreateApiKeyDto {
  @IsString() @MinLength(2) @MaxLength(100) name: string;
  @IsArray() @ArrayNotEmpty() @IsString({ each: true }) scopes: string[];
}

@Controller('api-keys')
@Roles('owner', 'admin')
export class ApiKeysController {
  constructor(private readonly apiKeys: ApiKeysService) {}

  @Post()
  async create(@CurrentUser() user: AccessTokenPayload, @Body() body: CreateApiKeyDto) {
    return this.apiKeys.create(user.tenantId, user.sub, body.name, body.scopes);
  }

  @Get()
  async list(@CurrentUser() user: AccessTokenPayload) {
    return this.apiKeys.list(user.tenantId);
  }

  @Delete(':id')
  async revoke(@CurrentUser() user: AccessTokenPayload, @Param('id') id: string) {
    return this.apiKeys.revoke(user.tenantId, id);
  }
}
