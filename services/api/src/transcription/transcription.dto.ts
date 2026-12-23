import { Type } from 'class-transformer';
import { Equals, IsBoolean, IsDateString, IsIn, IsInt, IsString, IsUUID, Length, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { JOB_STATUSES, LANGUAGES, Language, JobStatus } from './transcription-policy';

export class TranscriptionSettingsDto {
  @ValidateIf((_, value) => value !== undefined) @IsIn(LANGUAGES) language?: Language;
  @ValidateIf((_, value) => value !== undefined) @IsBoolean() enabled?: boolean;
  @ValidateIf((_, value) => value !== undefined) @IsBoolean() automaticEnabled?: boolean;
  @ValidateIf((_, value) => value !== undefined) @IsBoolean() acknowledgeAutomaticPilot?: boolean;
  @ValidateIf((_, value) => value !== undefined) @IsBoolean() consentConfirmed?: boolean;
  @ValidateIf((_, value) => value !== undefined) @IsInt() @Min(0) @Max(86399) thresholdSeconds?: number;
  @ValidateIf((_, value) => value !== undefined) @IsInt() @Min(0) @Max(31536000) monthlyLimitSeconds?: number;
  @ValidateIf((_, value) => value !== undefined) @IsString() @Length(16, 512, { message: 'API key length is invalid' }) apiKey?: string;
}

export class ProviderAcknowledgementDto {
  @Equals(true, { message: 'Explicit provider-request acknowledgement is required' }) acknowledgeProviderRequest: boolean;
}

export class RevisionQueryDto {
  @ValidateIf((_, value) => value !== undefined) @IsUUID() jobId?: string;
}

export const MAX_CORRECTION_LENGTH = 20000;
export const MAX_CORRECTION_VERSIONS = 100;

export class TranscriptCorrectionDto {
  @IsUUID() jobId: string;
  @IsUUID() requestId: string;
  @IsInt() @Min(0) @Max(MAX_CORRECTION_VERSIONS - 1) expectedVersion: number;
  @IsString() @Length(1, MAX_CORRECTION_LENGTH, { message: 'Correction text must contain 1–20,000 characters' }) text: string;
  @Equals(true, { message: 'Explicit manual correction acknowledgement is required' }) acknowledgeCorrection: boolean;
}

export class CorrectionHistoryQueryDto {
  @IsUUID() jobId: string;
  @ValidateIf((_, value) => value !== undefined) @Type(() => Number) @IsInt() @Min(1) @Max(20) limit?: number;
  @ValidateIf((_, value) => value !== undefined) @Type(() => Number) @IsInt() @Min(0) @Max(MAX_CORRECTION_VERSIONS) offset?: number;
}

export class CorrectionJobQueryDto {
  @IsUUID() jobId: string;
}

export class TranscriptExportQueryDto extends RevisionQueryDto {
  @ValidateIf((_, value) => value !== undefined) @IsUUID() correctionId?: string;
  @ValidateIf((_, value) => value !== undefined) @IsIn(['original']) source?: 'original';
}

export class TranscriptionListDto {
  @ValidateIf((_, value) => value !== undefined) @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @ValidateIf((_, value) => value !== undefined) @Type(() => Number) @IsInt() @Min(0) @Max(100000) offset?: number;
  @ValidateIf((_, value) => value !== undefined) @IsIn(JOB_STATUSES) status?: JobStatus;
  @ValidateIf((_, value) => value !== undefined) @IsIn(LANGUAGES) language?: Language;
  @ValidateIf((_, value) => value !== undefined) @Type(() => Number) @IsInt() @Min(0) @Max(86400) minDurationSeconds?: number;
  @ValidateIf((_, value) => value !== undefined) @Type(() => Number) @IsInt() @Min(0) @Max(86400) maxDurationSeconds?: number;
  @ValidateIf((_, value) => value !== undefined) @IsString() @MaxLength(200) search?: string;
  @ValidateIf((_, value) => value !== undefined) @IsDateString({ strict: true }) from?: string;
  @ValidateIf((_, value) => value !== undefined) @IsDateString({ strict: true }) to?: string;
  @ValidateIf((_, value) => value !== undefined) @IsUUID() employeeId?: string;
  @ValidateIf((_, value) => value !== undefined) @IsUUID() teamId?: string;
}
