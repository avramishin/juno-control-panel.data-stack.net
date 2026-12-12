import "reflect-metadata";
import "dotenv/config";
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { WsAdapter } from "@nestjs/platform-ws";
import { resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { AppModule } from "./app.module";
import { loadEncryptionKeyParam } from "./param-store";
import { readDataEncryptionKey } from "./common/data-encryption-key";
import { logError } from "./common/logging";

@Catch()
class HttpErrorFilter implements ExceptionFilter {
  /** Returns safe HTTP failures without recording upstream or SQL payloads. */
  catch(error: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<{ status(code: number): { json(payload: unknown): void } }>();
    if (error instanceof HttpException) {
      const body = error.getResponse();
      response.status(error.getStatus()).json(typeof body === "string" ? { message: body } : body);
      return;
    }
    Logger.error({ event: "http.request_failed" }, "HTTP");
    response.status(500).json({ message: "INTERNAL_SERVER_ERROR" });
  }
}

/** Loads secrets, migrates MySQL and starts the same-origin application. */
async function bootstrap(): Promise<void> {
  const logger = new Logger("Bootstrap");
  let stage = "configuration";
  let app: NestExpressApplication | undefined;
  try {
    const production = process.env.NODE_ENV === "production";
    if (production && !process.env.SSM_PARAMETER_PATH?.trim() &&
        !(process.env.SERVICE_NAME?.trim() && process.env.SERVICE_ENV?.trim())) {
      throw new Error("SSM configuration is required in production");
    }
    const proxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
    if (!Number.isInteger(proxyHops) || proxyHops < 0) {
      throw new Error("TRUST_PROXY_HOPS must be a non-negative integer");
    }
    if (production) {
      delete process.env.DATA_ENCRYPTION_KEY;
    }

    stage = "ssm";
    await loadEncryptionKeyParam();
    stage = "encryption_key";
    readDataEncryptionKey();

    stage = "nest_initialization";
    app = await NestFactory.create<NestExpressApplication>(AppModule, { abortOnError: false });
    stage = "http_configuration";
    configureHttp(app, proxyHops);

    stage = "http_listen";
    await app.listen(Number(process.env.PORT ?? 3000), process.env.BIND_HOST ?? "127.0.0.1");
  } catch (error) {
    logError(logger, "application.startup_failed", { stage }, error);
    process.exitCode = 1;
    if (app) {
      try {
        await app.close();
      } catch (closeError) {
        logError(logger, "application.startup_cleanup_failed", {}, closeError);
      }
    }
  }
}

/** Installs the HTTP and WebSocket application policies before listening. */
function configureHttp(app: NestExpressApplication, proxyHops: number): void {
  app.disable("x-powered-by");
  app.set("trust proxy", proxyHops);
  app.useWebSocketAdapter(new WsAdapter(app));
  app.useGlobalPipes(new ValidationPipe({
    transform: true, whitelist: true, forbidNonWhitelisted: true, stopAtFirstError: true,
    validationError: { target: false, value: false },
  }));
  app.useGlobalFilters(new HttpErrorFilter());
  app.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.url?.startsWith("/admin") || req.url?.startsWith("/dashboard") || !req.url?.includes(".")) {
      res.setHeader("Cache-Control", "no-store");
    }
    next();
  });
  app.useStaticAssets(resolve(__dirname, "../public"), { index: false, redirect: false });
  app.enableShutdownHooks();
}

void bootstrap();
