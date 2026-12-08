// oxlint-disable quality/no-unknown-returns
import type { LspConnection, LspConnectionExit } from "../../src/lsp/connection.ts";

type FakeRequestAnswer = (params: unknown) => unknown;

interface FakeLspMessage {
  method: string;
  params: unknown;
}

export class FakeLspConnection implements LspConnection {
  readonly exited: Promise<LspConnectionExit>;
  readonly sentNotifications: Array<FakeLspMessage> = [];
  readonly sentRequests: Array<FakeLspMessage> = [];
  readonly #answersByMethod: Map<string, FakeRequestAnswer>;
  readonly #notificationHandlersByMethod = new Map<string, (params: unknown) => void>();
  readonly #requestHandlersByMethod = new Map<string, (params: unknown) => unknown>();

  #isDisposed = false;
  #resolveExited: (exit: LspConnectionExit) => void = () => undefined;

  constructor(answersByMethod: Record<string, FakeRequestAnswer> = {}) {
    this.exited = new Promise((resolve) => {
      this.#resolveExited = resolve;
    });
    this.#answersByMethod = new Map(Object.entries({ initialize: () => ({ capabilities: {} }), ...answersByMethod }));
  }

  getSentMethods(): Array<string> {
    return this.sentNotifications.map((notification) => notification.method);
  }

  isDisposed(): boolean {
    return this.#isDisposed;
  }

  // A function answer may throw to fail the request, or return a promise to answer later.
  addAnswer(method: string, answer: FakeRequestAnswer): void {
    this.#answersByMethod.set(method, answer);
  }

  onNotification<P>(method: string, handler: (params: P) => void): void {
    this.#notificationHandlersByMethod.set(method, handler as (params: unknown) => void);
  }

  onRequest<P>(method: string, handler: (params: P) => unknown): void {
    this.#requestHandlersByMethod.set(method, handler as (params: unknown) => unknown);
  }

  sendExit(code: number | null): void {
    this.#resolveExited({ code });
  }

  async sendNotification(method: string, params?: unknown): Promise<void> {
    this.sentNotifications.push({ method, params });
    if (method === "exit") {
      this.sendExit(0);
    }
  }

  async sendRequest<R>(method: string, params?: unknown): Promise<R> {
    this.sentRequests.push({ method, params });
    const answer = this.#answersByMethod.get(method);
    return (answer ? await answer(params) : null) as R;
  }

  sendServerNotification(method: string, params: unknown): void {
    this.#notificationHandlersByMethod.get(method)?.(params);
  }

  async sendServerRequest(method: string, params: unknown): Promise<unknown> {
    return this.#requestHandlersByMethod.get(method)?.(params);
  }

  async dispose(): Promise<void> {
    this.#isDisposed = true;
    this.sendExit(null);
  }
}
