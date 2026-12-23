import { Body, Controller, Delete, Post } from '@nestjs/common';
import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { CurrentUser } from '../auth/auth.guard';
import { AccessTokenPayload } from '../auth/jwt.service';
import { NotificationsService } from './notifications.service';

class DeviceDto { @IsUUID() deviceId: string; }
class RegisterTokenDto extends DeviceDto {
  @IsString() @MinLength(1) @MaxLength(2048) fcmToken: string;
}
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Post('register')
  register(@CurrentUser() user: AccessTokenPayload, @Body() body: RegisterTokenDto) {
    return this.notifications.registerToken(user.tenantId, user.sub, body.deviceId, body.fcmToken);
  }

  @Delete('unregister')
  unregister(@CurrentUser() user: AccessTokenPayload, @Body() body: DeviceDto) {
    return this.notifications.unregisterToken(user.tenantId, user.sub, body.deviceId);
  }
}
