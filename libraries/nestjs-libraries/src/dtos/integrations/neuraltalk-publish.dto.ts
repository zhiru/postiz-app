import { ArrayMaxSize, ArrayUnique, IsBoolean, IsArray, IsISO8601, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { NeuralTalkDto } from '../posts/providers-settings/neuraltalk.dto';

export class NeuralTalkPublishDto extends NeuralTalkDto {
  @IsOptional()
  @IsBoolean()
  confirmDelivery?: boolean;

  @IsUUID('4')
  requestId: string;

  @IsString()
  @MaxLength(4096)
  content: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  publishAt?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  mediaIds?: string[];
}
