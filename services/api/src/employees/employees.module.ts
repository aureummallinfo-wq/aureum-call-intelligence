import { Module } from '@nestjs/common';

import { PhoneProtectionService } from '../security/phone-protection.service';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';

@Module({
  controllers: [EmployeesController],
  providers: [EmployeesService, PhoneProtectionService],
  exports: [EmployeesService],
})
export class EmployeesModule {}
