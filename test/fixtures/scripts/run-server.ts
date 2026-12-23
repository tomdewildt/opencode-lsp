import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

import {
  createProtocolConnection,
  ExitNotification,
  InitializeRequest,
  ShutdownRequest,
  StreamMessageReader,
  StreamMessageWriter,
  TextDocumentSyncKind,
} from "vscode-languageserver-protocol/node";
import type { InitializeResult } from "vscode-languageserver-protocol/node";

/**
 * - `answer`: answers initialize and shutdown, exits on the exit notification
 * - `die`: exits with code 3 before the connection is opened
 * - `hang`: answers like `answer`, but ignores the exit notification, so it has to be killed
 *
 * With `FAKE_CHILD_PID_FILE` set, it also starts a child process that runs until killed, and writes its pid there.
 */
export type FakeMode = "answer" | "die" | "hang";

const mode = (process.env.FAKE_MODE ?? "answer") as FakeMode;
if (mode === "die") {
  process.exit(3);
}

const childPidFile = process.env.FAKE_CHILD_PID_FILE;
if (childPidFile) {
  const child = spawn(process.execPath, ["-e", "setInterval(() => undefined, 1000)"], { stdio: "ignore" });
  writeFileSync(childPidFile, String(child.pid));
}

const connection = createProtocolConnection(
  new StreamMessageReader(process.stdin),
  new StreamMessageWriter(process.stdout),
);

connection.onRequest(InitializeRequest.type, (): InitializeResult => ({
  capabilities: { textDocumentSync: TextDocumentSyncKind.Full },
}));
connection.onRequest(ShutdownRequest.type, () => undefined);
connection.onNotification(ExitNotification.type, () => {
  if (mode !== "hang") {
    process.exit(0);
  }
});
// The connection closing ends stdin, which would otherwise end the process in every mode.
process.stdin.on("end", () => {
  if (mode !== "hang") {
    process.exit(0);
  }
});
if (mode === "hang") {
  setInterval(() => undefined, 1000);
}

connection.listen();
