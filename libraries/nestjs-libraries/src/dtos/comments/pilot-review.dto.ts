import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class PilotReviewDto {
  @IsIn(['APPROVAL', 'CHANGE_REQUEST', 'COMMENT', 'REVISE'])
  kind: 'APPROVAL' | 'CHANGE_REQUEST' | 'COMMENT' | 'REVISE';

  @IsString()
  @Length(64, 64)
  version: string;

  @IsInt()
  @Min(0)
  @Max(2147483646)
  sequence: number;

  @IsOptional()
  @IsString()
  @MaxLength(2200)
  comment?: string;

  @IsOptional()
  @IsIn(['CLIENT', 'MANAGER'])
  route?: 'CLIENT' | 'MANAGER';

  @IsOptional()
  @IsString()
  @Length(36, 36)
  policyRevision?: string;

  @IsOptional()
  @IsBoolean()
  confirmSchedule?: boolean;

  @IsOptional()
  @IsBoolean()
  simulate?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(86400)
  position?: number;
}
