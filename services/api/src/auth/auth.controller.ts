import { Body, Controller, ForbiddenException, Get, HttpCode, Post, Query } from '@nestjs/common';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { Throttle } from '@nestjs/throttler';

import { AuthService } from './auth.service';
import { EmailService } from '../email/email.service';
import { CurrentUser, Public } from './auth.guard';
import { AccessTokenPayload } from './jwt.service';
import { TenantsService } from '../tenants/tenants.service';

class LoginDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(4)
  password: string;

  @IsOptional()
  @IsString()
  tenantSlug?: string;
}

class RefreshDto {
  @IsString()
  refreshToken: string;
}

class LogoutDto {
  @IsString()
  refreshToken: string;
}

class ForgotPasswordDto {
  @IsEmail()
  email: string;
}

class ResetPasswordDto {
  @IsString()
  token: string;

  @IsString()
  @MinLength(8)
  newPassword: string;
}

class SignupDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(8)
  password: string;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  displayName: string;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  companyName: string;

  @IsString()
  @MinLength(3)
  @MaxLength(50)
  @Matches(/^[a-z0-9-]+$/, { message: 'Slug must be lowercase alphanumeric with hyphens.' })
  slug: string;
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tenants: TenantsService,
    private readonly email: EmailService,
  ) {}

  @Public()
  @Throttle({ short: { ttl: 60_000, limit: 5 } })
  @Post('signup')
  async signup(@Body() body: SignupDto) {
    // Production starts as an owner-provisioned pilot. Do not create a tenant,
    // issue tokens, or send mail until public onboarding is explicitly enabled.
    if (process.env.NODE_ENV === 'production' && process.env.PUBLIC_SIGNUP_ENABLED !== 'true') {
      throw new ForbiddenException({
        code: 'PUBLIC_SIGNUP_DISABLED',
        message: 'Public signup is disabled. Contact your administrator for access.',
      });
    }
    const result = await this.auth.signup(body.email, body.password, body.displayName, body.companyName, body.slug);
    this.email.sendWelcome(body.email, body.companyName).catch(() => {});
    if (result.verifyToken) {
      this.email.sendEmailVerification(body.email, result.verifyToken).catch(() => {});
    }
    const { verifyToken: _, ...response } = result;
    return response;
  }

  @Public()
  @Throttle({ short: { ttl: 60_000, limit: 3 } })
  @Post('forgot-password')
  @HttpCode(200)
  async forgotPassword(@Body() body: ForgotPasswordDto) {
    const result = await this.auth.requestPasswordReset(body.email) as any;
    if (result.token) {
      this.email.sendPasswordReset(body.email, result.token).catch(() => {});
    }
    return { message: 'If an account exists, a reset email has been sent.' };
  }

  @Public()
  @Throttle({ short: { ttl: 60_000, limit: 5 } })
  @Post('reset-password')
  @HttpCode(200)
  async resetPassword(@Body() body: ResetPasswordDto) {
    await this.auth.resetPassword(body.token, body.newPassword);
    return { message: 'Password has been reset. Please log in.' };
  }

  @Public()
  @Get('verify-email')
  async verifyEmail(@Query('token') token: string) {
    await this.auth.verifyEmail(token);
    return { message: 'Email verified successfully.' };
  }

  @Post('resend-verification')
  @HttpCode(200)
  async resendVerification(@CurrentUser() user: AccessTokenPayload) {
    const { token, email } = await this.auth.resendVerification(user.sub);
    this.email.sendEmailVerification(email, token).catch(() => {});
    return { message: 'Verification email sent.' };
  }

  @Public()
  @Throttle({ short: { ttl: 60_000, limit: 10 } })
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: LoginDto) {
    return this.auth.login(body.email, body.password, body.tenantSlug);
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Body() body: RefreshDto) {
    return this.auth.refresh(body.refreshToken);
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Body() body: LogoutDto) {
    await this.auth.logout(body.refreshToken);
    return { status: 'ok' };
  }
}
