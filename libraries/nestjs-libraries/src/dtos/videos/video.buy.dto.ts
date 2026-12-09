// The request bodies of buying videos: how many to price or buy, and which order to finish.
import { IsInt, IsString, MinLength } from 'class-validator';

// The number of videos to quote or buy; the range is checked against the pricing file by the service.
export class VideoCountDto {
  @IsInt()
  count: number;
}

// The PayPal order of bought videos an owner returns from approving.
export class VideoOrderDto {
  @IsString()
  @MinLength(1)
  orderId: string;
}
