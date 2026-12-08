import type { TuiRpc, TuiSnapshot } from "../../src/tui/rpc.ts";
import type { OpencodeRpcApi } from "../../src/types.ts";

type FakeTuiHandlers = { snapshot: () => Promise<TuiSnapshot> };

export class FakeOpencodeRpcApi {
  readonly emittedSnapshots: Array<TuiSnapshot> = [];
  #handlers: FakeTuiHandlers | undefined;

  // The snapshot registration takes the derived opencode type; this fake covers every member it calls.
  getApi(): OpencodeRpcApi {
    return this as unknown as OpencodeRpcApi;
  }

  async register(
    _rpc: typeof TuiRpc,
    handlers: FakeTuiHandlers,
  ): Promise<{
    events: { emit: (name: "updated", snapshot: TuiSnapshot) => Promise<void> };
    dispose: () => Promise<void>;
  }> {
    this.#handlers = handlers;
    return {
      events: { emit: async (_name, snapshot) => void this.emittedSnapshots.push(snapshot) },
      dispose: async () => undefined,
    };
  }

  async sendSnapshotRequest(): Promise<TuiSnapshot> {
    if (!this.#handlers) {
      throw new Error("No snapshot handler registered");
    }
    return this.#handlers.snapshot();
  }
}
