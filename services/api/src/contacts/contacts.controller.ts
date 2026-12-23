import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { IsArray, IsOptional, IsString, MinLength } from 'class-validator';

import { ContactsService } from './contacts.service';

class CreateContactBody {
  @IsString() @MinLength(1)
  displayName!: string;

  @IsString() @MinLength(3)
  phoneE164!: string;

  @IsOptional() @IsString()
  company?: string;

  @IsOptional() @IsArray()
  tags?: string[];

  @IsOptional() @IsString()
  notes?: string;
}

class UpdateContactBody {
  @IsOptional() @IsString() @MinLength(1)
  displayName?: string;

  @IsOptional() @IsString()
  company?: string;

  @IsOptional() @IsArray()
  tags?: string[];

  @IsOptional() @IsString()
  notes?: string;
}

@Controller('contacts')
export class ContactsController {
  constructor(private readonly contacts: ContactsService) {}

  @Get()
  list(
    @Headers('x-tenant-id') tenantId: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.contacts.findAll(
      tenantId,
      search,
      Math.min(Number(limit) || 50, 200),
      Number(offset) || 0,
    );
  }

  @Get(':id')
  detail(@Headers('x-tenant-id') tenantId: string, @Param('id') id: string) {
    return this.contacts.findById(tenantId, id);
  }

  @Post()
  create(@Headers('x-tenant-id') tenantId: string, @Body() body: CreateContactBody) {
    return this.contacts.create(tenantId, body);
  }

  @Patch(':id')
  update(@Headers('x-tenant-id') tenantId: string, @Param('id') id: string, @Body() body: UpdateContactBody) {
    return this.contacts.update(tenantId, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Headers('x-tenant-id') tenantId: string, @Param('id') id: string) {
    await this.contacts.delete(tenantId, id);
  }
}
