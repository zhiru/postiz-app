import { IsDefined, IsNotEmpty, IsString, ValidateIf } from 'class-validator';

export class IntegrationProfileDto {
  @IsString()
  @IsDefined()
  @IsNotEmpty()
  profileId: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  organizationId?: string;
}

export type TransferDestination = {
  id: string;
  name: string;
  profiles: { id: string; name: string }[];
};
