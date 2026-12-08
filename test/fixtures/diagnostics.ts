import type { Diagnostic, DiagnosticSeverity } from "vscode-languageserver-protocol";
import type { EditedFileDiagnostics } from "../../src/hooks/format.ts";
import { LspDiagnostics, LspServerActivity, type LspSettleRequest } from "../../src/lsp/diagnostics.ts";

export function buildFakeDiagnostic(message: string, severity?: DiagnosticSeverity, line = 0): Diagnostic {
  return { range: { start: { line, character: 0 }, end: { line, character: 1 } }, severity, message };
}

export function buildFakeEditedFileDiagnostics(overrides: Partial<EditedFileDiagnostics> = {}): EditedFileDiagnostics {
  return { file: "/project/src/a.ts", label: "src/a.ts", diagnostics: [], failures: [], ...overrides };
}

export const FAKE_RUST_URI = "file:///project/src/main.rs";
export const FAKE_FLYCHECK_PREFIX = "rust-analyzer/flycheck";
export const FAKE_FLYCHECK = `${FAKE_FLYCHECK_PREFIX}/0`;
export const FAKE_CACHE_PRIMING = "rustAnalyzer/cachePriming";
export const FAKE_CLIPPY_DIAGNOSTIC = buildFakeDiagnostic("equal expressions as operands to `==`");

export type FakeTraceEvent =
  | { at: number; kind: "progress"; token: string; progress: "begin" | "end" }
  | { at: number; kind: "status"; isBusy: boolean }
  | { at: number; kind: "push"; version: number; diagnostics: Diagnostic[] };

export function buildFakeSettleRequest(overrides: Partial<LspSettleRequest> = {}): LspSettleRequest {
  return { uri: FAKE_RUST_URI, version: 1, syncedAt: 0, ...overrides };
}

// Replays the trace in 10 ms steps, the way the client wakes up, and returns what the first settled check sees.
export function findSettledDiagnostics(trace: readonly FakeTraceEvent[], request: LspSettleRequest, deadline = 10_000) {
  const diagnostics = new LspDiagnostics();
  const activity = new LspServerActivity();
  const pendingEvents = trace.toSorted((first, second) => first.at - second.at);

  for (let now = request.syncedAt; now <= deadline; now += 10) {
    while (pendingEvents.length > 0 && pendingEvents[0].at <= now) {
      const [event] = pendingEvents.splice(0, 1);
      if (event.kind === "progress") {
        activity.recordProgress(event.token, event.progress, event.at);
      } else if (event.kind === "status") {
        activity.recordStatus(event.isBusy, event.at);
      } else {
        diagnostics.recordPush(FAKE_RUST_URI, event.diagnostics, event.version, event.at);
      }
    }
    if (diagnostics.isSettled(request, now, activity)) {
      return diagnostics.getDiagnosticsForUri(FAKE_RUST_URI);
    }
  }
  return undefined;
}

// rust-analyzer 1.97.1, cold start (REDESIGN 10.1). `gap` is the time between the cancelled and the real flycheck;
// the recorded run had 122 ms, and everything after it moves along with a longer gap.
export function buildFakeColdTrace(gap = 122): FakeTraceEvent[] {
  const shift = gap - 122;
  return [
    { at: 503, kind: "status", isBusy: true },
    { at: 1097, kind: "progress", token: FAKE_FLYCHECK, progress: "begin" },
    { at: 1097, kind: "push", version: 1, diagnostics: [] },
    { at: 1097, kind: "progress", token: FAKE_FLYCHECK, progress: "end" },
    { at: 1097, kind: "progress", token: FAKE_CACHE_PRIMING, progress: "begin" },
    { at: 1219 + shift, kind: "progress", token: FAKE_FLYCHECK, progress: "begin" },
    { at: 1526 + shift, kind: "push", version: 1, diagnostics: [FAKE_CLIPPY_DIAGNOSTIC] },
    { at: 1526 + shift, kind: "progress", token: FAKE_FLYCHECK, progress: "end" },
    { at: 2050 + shift, kind: "progress", token: FAKE_CACHE_PRIMING, progress: "end" },
    { at: 2050 + shift, kind: "status", isBusy: false },
  ];
}

// rust-analyzer 1.97.1, warm edit and save: only the flycheck progress tells when the check is done.
export function buildFakeWarmTrace(): FakeTraceEvent[] {
  return [
    { at: -5000, kind: "push", version: 1, diagnostics: [] },
    { at: 159, kind: "progress", token: FAKE_FLYCHECK, progress: "begin" },
    { at: 231, kind: "push", version: 2, diagnostics: [FAKE_CLIPPY_DIAGNOSTIC] },
    { at: 231, kind: "progress", token: FAKE_FLYCHECK, progress: "end" },
  ];
}
