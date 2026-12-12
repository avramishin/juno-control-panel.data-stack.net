import { OnApplicationShutdown } from "@nestjs/common";
import { OnGatewayConnection, OnGatewayDisconnect, WebSocketGateway } from "@nestjs/websockets";
import { createClient, type Client } from "graphql-ws";
import WebSocket from "ws";
import type { IncomingMessage } from "node:http";
import { AdminSessionService } from "../../auth/admin/admin-session.service";
import { isAdminOriginAllowed } from "../../auth/admin/admin-origin";
import { ExchangeError, ExchangeService } from "../exchange.service";
import { exchangeMessages } from "../connection-diagnostics";
import { INSTRUMENTS, TICKERS } from "../documents";

interface Tick { instrument_id: string; ask: number | null; bid: number | null; price_24h_change: number | null; ts: string }
interface Instrument { instrument_id: string; name: string }

@WebSocketGateway({ path: "/admin/ws", maxPayload: 4096 })
export class TickersAdminGateway implements OnGatewayConnection, OnGatewayDisconnect, OnApplicationShutdown {
  private readonly subscribers = new Map<WebSocket, IncomingMessage>();
  private readonly prices = new Map<string, Tick>();
  private readonly names = new Map<string, string>();
  private upstream?: Client;
  private refresh?: NodeJS.Timeout;
  private revision?: number;
  private refreshing = false;
  private streamState = "connecting";
  private streamError?: string;
  private refreshAt = 0;

  /** Shares one exchange connection across authenticated dashboard subscribers. */
  constructor(private readonly sessions: AdminSessionService, private readonly exchange: ExchangeService) {}

  /** Verifies the WebSocket origin and full administrator session. */
  async handleConnection(socket: WebSocket, request: IncomingMessage): Promise<void> {
    try {
      if (!isAdminOriginAllowed(request.headers) || !await this.verify(request)) {
        socket.close(4401, "Administrator session required");
        return;
      }
    } catch {
      socket.close(1011, "Session unavailable");
      return;
    }
    if (socket.readyState !== WebSocket.OPEN) {
      return;
    }
    this.subscribers.set(socket, request);
    this.send(socket, "tickers.status", { state: this.streamState });
    if (this.streamError) {
      this.send(socket, "tickers.error", { message: this.streamError });
    }
    if (this.prices.size > 0) {
      this.send(socket, "tickers.snapshot", this.snapshot());
    }
    this.refresh ??= setInterval(() => { void this.refreshConnection(); }, 5000);
    await this.refreshConnection();
  }

  /** Releases the exchange subscription when the last window closes. */
  handleDisconnect(socket: WebSocket): void {
    this.subscribers.delete(socket);
    if (!this.subscribers.size) {
      this.stop();
    }
  }

  /** Disposes all subscription state during service shutdown. */
  onApplicationShutdown(): void {
    this.stop();
  }

  /** Checks expiry and revocation and restarts the stream when the connection changes. */
  private async refreshConnection(): Promise<void> {
    if (this.refreshing) {
      return;
    }
    this.refreshing = true;
    try {
      await Promise.all([...this.subscribers].map(async ([socket, request]) => {
        if (!await this.verify(request).catch(() => null)) {
          this.subscribers.delete(socket);
          socket.close(4401, "Administrator session expired");
        }
      }));
      if (!this.subscribers.size) {
        this.stop();
        return;
      }
      const row = await this.exchange.connection();
      if (this.upstream && this.revision === row.revision && Date.now() < this.refreshAt) {
        return;
      }
      const changed = this.revision !== row.revision;
      if (changed) {
        void this.upstream?.dispose();
        this.upstream = undefined;
        this.prices.clear();
        this.names.clear();
        this.broadcast("tickers.snapshot", []);
        this.setState("connecting");
      }
      const instruments: Instrument[] = [];
      for (let page = 1; page <= 10; page++) {
        const batch = await this.exchange.request<Instrument[]>(row, "instruments", INSTRUMENTS, { page, limit: 100 });
        instruments.push(...batch);
        if (batch.length < 100) {
          break;
        }
      }
      if (!this.subscribers.size) {
        return;
      }
      const unchanged = this.upstream && !changed && instruments.length === this.names.size &&
        instruments.every((instrument) => this.names.get(instrument.instrument_id) === instrument.name);
      this.refreshAt = Date.now() + 60_000;
      if (unchanged) {
        return;
      }
      void this.upstream?.dispose();
      this.upstream = undefined;
      this.revision = row.revision;
      this.names.clear();
      this.prices.clear();
      this.broadcast("tickers.snapshot", []);
      for (const instrument of instruments) {
        this.names.set(instrument.instrument_id, instrument.name);
      }
      if (!this.names.size) {
        this.setState("empty");
        return;
      }
      const url = new URL(row.graphql_url);
      url.protocol = "wss:";
      let bearer: string | undefined;
      const client = createClient({
        url: url.href,
        webSocketImpl: WebSocket,
        lazy: true,
        retryAttempts: 8,
        connectionAckWaitTimeout: 10_000,
        keepAlive: 15_000,
        connectionParams: async () => {
          bearer = await this.exchange.credential(row);
          return { authorization: `Bearer ${bearer}` };
        },
        on: {
          /** Shows a fresh connection after the upstream handshake. */
          connected: () => { if (this.upstream === client) { this.setState("live"); } },
          /** Marks existing values stale while reconnecting. */
          closed: () => { if (this.upstream === client) { this.setState("reconnecting"); } },
        },
      });
      this.upstream = client;
      client.subscribe<{ instrument_price: Tick }>({ query: TICKERS, variables: { ids: [...this.names.keys()] } }, {
        /** Retains the latest tick for newly opened dashboard windows. */
        next: (result) => {
          if (this.upstream !== client) {
            return;
          }
          if (result.errors?.length) {
            this.resetStream(client, exchangeMessages(result.errors, [bearer]));
            return;
          }
          const tick = result.data?.instrument_price;
          if (!tick || !this.names.has(tick.instrument_id)) {
            return;
          }
          this.streamError = undefined;
          this.prices.set(tick.instrument_id, tick);
          this.broadcast("tickers.price", { ...tick, name: this.names.get(tick.instrument_id) });
        },
        /** Lets the service recreate a failed subscription on its next poll. */
        error: (error) => this.resetStream(client, error instanceof ExchangeError ? error.message :
          Array.isArray(error) ? exchangeMessages(error, [bearer]) : "The exchange price stream disconnected."),
        /** Recreates an upstream stream that closes unexpectedly. */
        complete: () => this.resetStream(client),
      });
    } catch (error) {
      if (error instanceof ExchangeError) {
        this.reportError(error.message);
      }
      this.setState("reconnecting");
    } finally {
      this.refreshing = false;
    }
  }

  /** Checks the original cookie against the current session and administrator status. */
  private verify(request: IncomingMessage) {
    return this.sessions.authenticate(request.headers.cookie, request.socket.remoteAddress ?? "");
  }

  /** Returns the in-memory snapshot with instrument labels. */
  private snapshot() {
    return [...this.prices.values()].map((tick) => ({ ...tick, name: this.names.get(tick.instrument_id) }));
  }

  /** Drops a failed upstream without disturbing a replacement. */
  private resetStream(client: Client, message?: string): void {
    if (this.upstream === client) {
      if (message) {
        this.reportError(message);
      }
      this.upstream = undefined;
      void client.dispose();
      this.setState("reconnecting");
    }
  }

  /** Reports a changed failure without repeating the same toast on every retry. */
  private reportError(message: string): void {
    if (this.streamError !== message) {
      this.streamError = message;
      this.broadcast("tickers.error", { message });
    }
  }

  /** Broadcasts only when the stream status changes. */
  private setState(state: string): void {
    if (this.streamState !== state) {
      this.streamState = state;
      this.broadcast("tickers.status", { state });
    }
  }

  /** Sends a gateway event to all authenticated windows. */
  private broadcast(event: string, data: unknown): void {
    for (const socket of this.subscribers.keys()) {
      this.send(socket, event, data);
    }
  }

  /** Bounds buffering for a browser that no longer reads its connection. */
  private send(socket: WebSocket, event: string, data: unknown): void {
    if (socket.readyState === WebSocket.OPEN) {
      if (socket.bufferedAmount > 512_000) {
        socket.close(1013, "Ticker client too slow");
      } else {
        socket.send(JSON.stringify({ event, data }));
      }
    }
  }

  /** Stops the polling and exchange connection for an empty gateway. */
  private stop(): void {
    clearInterval(this.refresh);
    this.refresh = undefined;
    const upstream = this.upstream;
    this.upstream = undefined;
    void upstream?.dispose();
    this.revision = undefined;
    this.prices.clear();
    this.names.clear();
    this.streamState = "connecting";
    this.streamError = undefined;
    this.refreshAt = 0;
  }
}
