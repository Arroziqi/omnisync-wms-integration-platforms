import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  RawBodyRequest,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { MarketplaceService } from './marketplace.service';
import { DeauthorizeDto } from './dto/deauthorize.dto';
import { isValidWebhookSignature } from './webhook-signature';

@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly marketplaceService: MarketplaceService) {}

  /**
   * POST /api/v1/webhooks/deauthorization
   * Called when a seller removes the app. Disconnects the store, so it must be
   * signed like any other webhook.
   */
  @Post('deauthorization')
  @HttpCode(HttpStatus.OK)
  async handleDeauthorization(
    @Req() req: RawBodyRequest<Request>,
    @Body() dto: DeauthorizeDto,
    @Headers('x-webhook-signature') signature: string | undefined,
  ) {
    const rawBody = req.rawBody?.toString('utf8') ?? '';
    if (!isValidWebhookSignature(dto.marketplace, rawBody, signature)) {
      throw new UnauthorizedException('Webhook signature validation failed');
    }
    await this.marketplaceService.handleDeauthorization(dto.marketplace, dto.seller_id);
    return { success: true };
  }
}
