import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Sse,
  Headers,
  UnauthorizedException,
  type MessageEvent,
  BadRequestException,
  UseGuards,
} from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import {
  createOrderSchema,
  idempotencyKeySchema,
  postgresBigintIdSchema,
  type CreateOrderDto,
} from './dto/create-order.dto.js';
import type { OrderResponseDto } from './dto/order-response.dto.js';
import { toCheckoutHttpException } from './checkout-http-error.mapper.js';
import { OrdersService } from './services/orders.service.js';
import {
  updateOrderStatusSchema,
  type UpdateOrderStatusDto,
} from './dto/update-order-status.dto.js';
import { OrderEventsService } from './realtime/order-events.service.js';
import {
  concat,
  defer,
  from,
  map,
  mergeMap,
  startWith,
  type Observable,
} from 'rxjs';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AccessTokenClaims } from '../auth/types/auth.types.js';
import { createLayerLogger } from '../../observability/logger.js';

const SSE_RETRY_MS = 1_500;
const logger = createLayerLogger('orders.controller');

@Controller('orders')
@UseGuards(AccessTokenGuard)
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly orderEventsService: OrderEventsService,
  ) {}

  @Post()
  async create(
    @CurrentUser()
    user: AccessTokenClaims,
    @Headers('idempotency-key')
    idempotencyKeyHeader: string | undefined,
    @Body(new ZodValidationPipe(createOrderSchema))
    body: CreateOrderDto,
  ): Promise<OrderResponseDto> {
    logger.info({ itemCount: body.items.length }, 'handling create order');

    const result = idempotencyKeySchema.safeParse(idempotencyKeyHeader);

    if (!result.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        issues: [
          {
            path: 'Idempotency-Key',
            message: 'A non-empty Idempotency-Key header is required',
          },
        ],
      });
    }

    try {
      return await this.ordersService.create({
        customerId: user.sub,
        ...body,
        idempotencyKey: result.data,
      });
    } catch (error: unknown) {
      throw toCheckoutHttpException(error);
    }
  }

  @Patch(':id/status')
  @HttpCode(HttpStatus.NO_CONTENT)
  async updateStatus(
    @Body(new ZodValidationPipe(updateOrderStatusSchema))
    body: UpdateOrderStatusDto,
    @Param('id', new ZodValidationPipe(postgresBigintIdSchema))
    id: string,
  ): Promise<void> {
    const result = await this.ordersService.updateStatus(id, body.status);

    if (!result) {
      throw new NotFoundException(`Order ${id} was not found`);
    }
  }

  @Get(':id')
  async findById(
    @CurrentUser()
    user: AccessTokenClaims,
    @Param('id', new ZodValidationPipe(postgresBigintIdSchema))
    id: string,
    @Headers('x-simulate-error')
    simulateError: string | undefined,
  ): Promise<OrderResponseDto> {
    logger.info({ orderId: id }, 'handling get order');

    const order = await this.ordersService.findById(id);

    if (simulateError === '500') {
      logger.error({ orderId: id }, 'simulated internal error on order lookup');
      throw new InternalServerErrorException(
        'Simulated 500 error for observability demo',
      );
    }

    if (!order) {
      throw new NotFoundException(`Order ${id} was not found`);
    }

    if (order.customer_id !== user.sub) {
      throw new ForbiddenException(
        'The order does not belong to this customer',
      );
    }

    return order;
  }

  @Sse(':id/events')
  async events(
    @Param('id', new ZodValidationPipe(postgresBigintIdSchema))
    id: string,
    @Headers('x-user-id') userIdHeader: string | undefined,
    @Headers('last-event-id')
    lastEventIdHeader: string | undefined,
  ): Promise<Observable<MessageEvent>> {
    const userIdResult = postgresBigintIdSchema.safeParse(userIdHeader);
    if (!userIdResult.success) {
      throw new UnauthorizedException('A valid x-user-id header is required');
    }

    const ownsOrder = await this.ordersService.isOwnedByCustomer(
      id,
      userIdResult.data,
    );
    if (!ownsOrder) {
      throw new ForbiddenException(
        'The order does not belong to this customer',
      );
    }

    const parsedLastEventId = Number(lastEventIdHeader ?? '0');
    const lastEventId =
      Number.isSafeInteger(parsedLastEventId) && parsedLastEventId >= 0
        ? parsedLastEventId
        : 0;

    const replay$ = defer(() =>
      from(this.orderEventsService.eventsAfter(id, lastEventId)),
    ).pipe(mergeMap((events) => from(events)));

    const events$ = concat(replay$, this.orderEventsService.eventsFor(id));

    return events$.pipe(
      map((event): MessageEvent => ({
        id: String(event.id),
        type: 'order.status',
        data: event,
      })),
      startWith<MessageEvent>({ comment: 'connected', retry: SSE_RETRY_MS }),
    );
  }
}
