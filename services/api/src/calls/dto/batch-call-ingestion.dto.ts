import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  Validate,
  ValidateNested,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

export enum CallDirection {
  Incoming = 'incoming',
  Outgoing = 'outgoing',
}

export enum CallResult {
  Connected = 'connected',
  Missed = 'missed',
  Rejected = 'rejected',
  Unanswered = 'unanswered',
}

export enum RemoteNumberState {
  Present = 'present',
  Withheld = 'withheld',
  Unknown = 'unknown',
  NonE164 = 'non_e164',
}

export enum SimEvidenceSource {
  PhoneAccount = 'phone_account',
  Subscription = 'subscription',
  UserSelected = 'user_selected',
  Unknown = 'unknown',
}

export enum EvidenceConfidence {
  High = 'high',
  Medium = 'medium',
  Low = 'low',
  Unknown = 'unknown',
}

export class SimEvidenceDto {
  @IsEnum(SimEvidenceSource)
  source: SimEvidenceSource;

  @IsEnum(EvidenceConfidence)
  confidence: EvidenceConfidence;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(7)
  slotIndex?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  displayLabel?: string;
}

@ValidatorConstraint({ name: 'remoteNumberConsistency', async: false })
class RemoteNumberConsistency implements ValidatorConstraintInterface {
  validate(value: unknown, arguments_: ValidationArguments): boolean {
    const event = arguments_.object as CallEventDto;
    if (event.remoteNumberState === RemoteNumberState.Present) {
      return typeof value === 'string' && /^\+[1-9]\d{6,14}$/.test(value);
    }
    return value === undefined;
  }

  defaultMessage(arguments_: ValidationArguments): string {
    const event = arguments_.object as CallEventDto;
    return event.remoteNumberState === RemoteNumberState.Present
      ? 'remoteNumberE164 must be a valid E.164 number when remoteNumberState is present'
      : 'remoteNumberE164 must be omitted when remoteNumberState is not present';
  }
}

export class CallEventDto {
  @IsUUID('4')
  eventId: string;

  @IsString()
  @MinLength(1)
  @MaxLength(180)
  sourceCallId: string;

  @IsDateString({ strict: true })
  occurredAt: string;

  @IsOptional()
  @IsDateString({ strict: true })
  endedAt?: string;

  @IsInt()
  @Min(0)
  @Max(86_400)
  durationSeconds: number;

  @IsEnum(CallDirection)
  direction: CallDirection;

  @IsEnum(CallResult)
  result: CallResult;

  @IsEnum(RemoteNumberState)
  remoteNumberState: RemoteNumberState;

  @Validate(RemoteNumberConsistency)
  remoteNumberE164?: string;

  @IsOptional()
  @IsString()
  @MaxLength(180)
  phoneAccountRef?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => SimEvidenceDto)
  simEvidence?: SimEvidenceDto;

  @IsOptional()
  @IsBoolean()
  hasRecording?: boolean;
}

export class BatchCallIngestionDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CallEventDto)
  events: CallEventDto[];
}
