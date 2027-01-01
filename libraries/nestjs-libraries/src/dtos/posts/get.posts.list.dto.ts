import {
  IsOptional,
  IsString,
  IsInt,
  IsISO8601,
  Matches,
  Min,
  Max,
  IsIn,
  IsArray,
} from 'class-validator';
import { Transform } from 'class-transformer';

export type PostListStateFilter = 'all' | 'scheduled' | 'draft' | 'published';

const integer = ({ value }: { value: unknown }) =>
  typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;

const utcInstant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export class GetPostsListDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(21_474_835)
  @Transform(integer)
  page?: number = 0;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  @Transform(integer)
  limit?: number = 20;

  @IsOptional()
  @IsString()
  customer?: string;

  // Half-open instants. The client knows the viewer's calendar time zone.
  @IsOptional()
  @Matches(utcInstant)
  @IsISO8601({ strict: true, strictSeparator: true })
  from?: string;

  @IsOptional()
  @Matches(utcInstant)
  @IsISO8601({ strict: true, strictSeparator: true })
  until?: string;

  // Comma-separated channel ids from the calendar's channel filter.
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Transform(({ value }) =>
    value ? String(value).split(',').filter(Boolean) : []
  )
  integrations?: string[];

  @IsOptional()
  @IsIn(['all', 'scheduled', 'draft', 'published'])
  state?: PostListStateFilter = 'all';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';
}
