import { Module } from '@nestjs/common';

import { PhoneProtectionService } from '../security/phone-protection.service';
import { ContactsController } from './contacts.controller';
import { ContactsService } from './contacts.service';

@Module({
  controllers: [ContactsController],
  providers: [ContactsService, PhoneProtectionService],
  exports: [ContactsService],
})
export class ContactsModule {}
