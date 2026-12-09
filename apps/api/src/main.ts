import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Catch, ExceptionFilter, ArgumentsHost, HttpException, Logger } from '@nestjs/common';
import { Request, Response } from 'express';
import { AppModule } from './app.module';
import { prisma } from '@aiwta/database';
import { redactSensitiveText } from '@aiwta/contracts';

@Catch()
class SafeApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<Request>();
    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    const responseBody = exception instanceof HttpException ? exception.getResponse() : undefined;
    const body =
      typeof responseBody === 'object' && responseBody !== null
        ? (responseBody as { code?: string; message?: string | string[] })
        : undefined;
    const safeValidation =
      status === 400 && Array.isArray(body?.message)
        ? `Validation error: ${body.message.slice(0, 3).join('; ')}`
        : undefined;
    const message = redactSensitiveText(
      safeValidation ||
        (status >= 500
          ? 'An unexpected error occurred.'
          : Array.isArray(body?.message)
            ? body.message.join(' ')
            : body?.message ||
              (exception instanceof Error ? exception.message : 'Request failed.')),
    );
    if (status >= 500)
      Logger.error(
        `API request failed: ${request.method} ${request.path} ${exception instanceof Error ? redactSensitiveText(exception.stack || exception.message) : 'Unknown error.'}`,
        undefined,
        'SafeApiExceptionFilter',
      );
    response.status(status).json({
      error: {
        code:
          body?.code ||
          (status === 404 ? 'NOT_FOUND' : status === 400 ? 'BAD_REQUEST' : 'INTERNAL_ERROR'),
        message,
        requestId: request.header('x-request-id') || undefined,
      },
    });
  }
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { cors: false });
  app.setGlobalPrefix('api/v1');
  app.enableCors({
    origin: /^https:\/\/[a-z0-9-]+-.*\.e2b\.app$|^http:\/\/(localhost|127\.0\.0\.1):3000$/,
    credentials: false,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  app.useGlobalFilters(new SafeApiExceptionFilter());
  const port = Number(process.env.API_PORT || 4000);
  try {
    await prisma.$connect();
  } catch (error) {
    Logger.error(
      'PostgreSQL is not reachable. Start Docker Compose infrastructure, then retry.',
      undefined,
      'Bootstrap',
    );
    process.exit(1);
  }
  await app.listen(port, '127.0.0.1');
  Logger.log(`Local API listening on http://127.0.0.1:${port}/api/v1`, 'Bootstrap');
}

void bootstrap();
