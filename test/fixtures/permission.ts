import type { OpencodePermission } from "../../src/types.ts";

type FakePermissionRequest = Parameters<OpencodePermission["assert"]>[0];

export class FakeOpencodePermission {
  readonly assertRequests: Array<FakePermissionRequest> = [];

  // The tool registry takes the derived opencode type; this fake covers every member it calls.
  getApi(): OpencodePermission {
    return this as unknown as OpencodePermission;
  }

  readonly assert = async (request: FakePermissionRequest): Promise<void> => {
    this.assertRequests.push(request);
  };
}
