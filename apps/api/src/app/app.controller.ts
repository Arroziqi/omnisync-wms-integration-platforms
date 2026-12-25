import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  /** Liveness probe for Docker and Nginx; served without the /api/v1 prefix. */
  @Get('health')
  health() {
    return { status: 'ok' };
  }

  @Get()
  getData() {
    return this.appService.getData();
  }
}
