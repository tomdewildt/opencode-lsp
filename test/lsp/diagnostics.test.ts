import { describe, expect, it } from "bun:test";

import { type Diagnostic, DocumentDiagnosticReportKind } from "vscode-languageserver-protocol";

import { LspDiagnostics, LspServerActivity, type LspSettleRequest } from "../../src/lsp/diagnostics.ts";
import { buildFakeDiagnostic } from "../fixtures/diagnostics.ts";

const URI = "file:///project/src/main.rs";
const FLYCHECK_PREFIX = "rust-analyzer/flycheck";
const FLYCHECK = `${FLYCHECK_PREFIX}/0`;
const CACHE_PRIMING = "rustAnalyzer/cachePriming";
const CLIPPY_DIAGNOSTIC = buildFakeDiagnostic("equal expressions as operands to `==`");

type TraceEvent =
  | { at: number; kind: "progress"; token: string; progress: "begin" | "end" }
  | { at: number; kind: "status"; isBusy: boolean }
  | { at: number; kind: "push"; version: number; diagnostics: Diagnostic[] };

function buildRequest(overrides: Partial<LspSettleRequest> = {}): LspSettleRequest {
  return { uri: URI, version: 1, syncedAt: 0, ...overrides };
}

// Replays the trace in 10 ms steps, the way the client wakes up, and returns what the first settled check sees.
function findSettledDiagnostics(trace: readonly TraceEvent[], request: LspSettleRequest, deadline = 10_000) {
  const diagnostics = new LspDiagnostics();
  const activity = new LspServerActivity();
  const pendingEvents = trace.toSorted((first, second) => first.at - second.at);

  for (let now = request.syncedAt; now <= deadline; now += 10) {
    while (pendingEvents[0] && pendingEvents[0].at <= now) {
      const event = pendingEvents.shift()!;
      if (event.kind === "progress") {
        activity.recordProgress(event.token, event.progress, event.at);
      } else if (event.kind === "status") {
        activity.recordStatus(event.isBusy, event.at);
      } else {
        diagnostics.recordPush(URI, event.diagnostics, event.version, event.at);
      }
    }
    if (diagnostics.isSettled(request, now, activity)) {
      return diagnostics.getDiagnosticsForUri(URI);
    }
  }
  return undefined;
}

// rust-analyzer 1.97.1, cold start (REDESIGN 10.1). `gap` is the time between the cancelled and the real flycheck;
// the recorded run had 122 ms, and everything after it moves along with a longer gap.
function buildColdTrace(gap = 122): TraceEvent[] {
  const shift = gap - 122;
  return [
    { at: 503, kind: "status", isBusy: true },
    { at: 1097, kind: "progress", token: FLYCHECK, progress: "begin" },
    { at: 1097, kind: "push", version: 1, diagnostics: [] },
    { at: 1097, kind: "progress", token: FLYCHECK, progress: "end" },
    { at: 1097, kind: "progress", token: CACHE_PRIMING, progress: "begin" },
    { at: 1219 + shift, kind: "progress", token: FLYCHECK, progress: "begin" },
    { at: 1526 + shift, kind: "push", version: 1, diagnostics: [CLIPPY_DIAGNOSTIC] },
    { at: 1526 + shift, kind: "progress", token: FLYCHECK, progress: "end" },
    { at: 2050 + shift, kind: "progress", token: CACHE_PRIMING, progress: "end" },
    { at: 2050 + shift, kind: "status", isBusy: false },
  ];
}

// rust-analyzer 1.97.1, warm edit and save: only the flycheck progress tells when the check is done.
function buildWarmTrace(): TraceEvent[] {
  return [
    { at: -5000, kind: "push", version: 1, diagnostics: [] },
    { at: 159, kind: "progress", token: FLYCHECK, progress: "begin" },
    { at: 231, kind: "push", version: 2, diagnostics: [CLIPPY_DIAGNOSTIC] },
    { at: 231, kind: "progress", token: FLYCHECK, progress: "end" },
  ];
}

describe("LspDiagnostics", () => {
  describe("rust-analyzer traces", () => {
    it("reports the clippy diagnostic for the recorded cold start", () => {
      // Act
      const settledDiagnostics = findSettledDiagnostics(
        buildColdTrace(),
        buildRequest({ diagnosticsProgressTokenPrefix: FLYCHECK_PREFIX }),
      );

      // Assert
      expect(settledDiagnostics).toEqual([CLIPPY_DIAGNOSTIC]);
    });

    it.each([200, 300, 400, 2000])("reports the clippy diagnostic when the real check starts %d ms later", (gap) => {
      // Act
      const settledDiagnostics = findSettledDiagnostics(
        buildColdTrace(gap),
        buildRequest({ diagnosticsProgressTokenPrefix: FLYCHECK_PREFIX }),
      );

      // Assert
      expect(settledDiagnostics).toEqual([CLIPPY_DIAGNOSTIC]);
    });

    it("reports the clippy diagnostic for the recorded warm edit", () => {
      // Act
      const settledDiagnostics = findSettledDiagnostics(
        buildWarmTrace(),
        buildRequest({ version: 2, diagnosticsProgressTokenPrefix: FLYCHECK_PREFIX }),
      );

      // Assert
      expect(settledDiagnostics).toEqual([CLIPPY_DIAGNOSTIC]);
    });

    it("does not accept a check that was still running from an earlier save", () => {
      // Arrange
      const trace: TraceEvent[] = [
        { at: -50, kind: "progress", token: FLYCHECK, progress: "begin" },
        { at: 100, kind: "push", version: 2, diagnostics: [] },
        { at: 100, kind: "progress", token: FLYCHECK, progress: "end" },
      ];

      // Act
      const settledDiagnostics = findSettledDiagnostics(
        trace,
        buildRequest({ version: 2, diagnosticsProgressTokenPrefix: FLYCHECK_PREFIX }),
        2000,
      );

      // Assert
      expect(settledDiagnostics).toBeUndefined();
    });

    it("is not final when the check on save never reports progress", () => {
      // Arrange
      const trace: TraceEvent[] = [{ at: 50, kind: "push", version: 1, diagnostics: [CLIPPY_DIAGNOSTIC] }];

      // Act
      const settledDiagnostics = findSettledDiagnostics(
        trace,
        buildRequest({ diagnosticsProgressTokenPrefix: FLYCHECK_PREFIX }),
        2000,
      );

      // Assert
      expect(settledDiagnostics).toBeUndefined();
    });
  });

  describe("isSettled with pushes", () => {
    it.each([
      [100, false],
      [149, false],
      [150, true],
    ])("waits out the push debounce (now %d ms → %p)", (now, isExpectedSettled) => {
      // Arrange
      const diagnostics = new LspDiagnostics();
      diagnostics.recordPush(URI, [CLIPPY_DIAGNOSTIC], 1, 0);

      // Act
      const isSettled = diagnostics.isSettled(buildRequest(), now, new LspServerActivity());

      // Assert
      expect(isSettled).toBe(isExpectedSettled);
    });

    it("does not accept a push for another version", () => {
      // Arrange
      const diagnostics = new LspDiagnostics();
      diagnostics.recordPush(URI, [], 1, 0);

      // Act
      const isSettled = diagnostics.isSettled(buildRequest({ version: 2 }), 1000, new LspServerActivity());

      // Assert
      expect(isSettled).toBe(false);
    });

    it.each([
      [-10, false],
      [10, true],
    ])("matches a push without a version by time (received at %d ms → %p)", (receivedAt, isExpectedSettled) => {
      // Arrange
      const diagnostics = new LspDiagnostics();
      diagnostics.recordPush(URI, [], undefined, receivedAt);

      // Act
      const isSettled = diagnostics.isSettled(buildRequest(), 1000, new LspServerActivity());

      // Assert
      expect(isSettled).toBe(isExpectedSettled);
    });

    it("is not settled while the server reports work in flight", () => {
      // Arrange
      const diagnostics = new LspDiagnostics();
      const activity = new LspServerActivity();
      diagnostics.recordPush(URI, [], 1, 0);
      activity.recordProgress("work", "begin", 10);

      // Act
      const isSettled = diagnostics.isSettled(buildRequest(), 1000, activity);

      // Assert
      expect(isSettled).toBe(false);
    });
  });

  describe("isSettled with pulls", () => {
    it("needs a pull answered once the server went quiet", () => {
      // Arrange
      const diagnostics = new LspDiagnostics();
      const activity = new LspServerActivity();
      diagnostics.recordPull(URI, "", { kind: DocumentDiagnosticReportKind.Full, items: [] }, 0);

      // Act
      const isSettledBeforeQuiet = diagnostics.isSettled(buildRequest(), 300, activity);
      diagnostics.recordPull(URI, "", { kind: DocumentDiagnosticReportKind.Unchanged, resultId: "1" }, 300);
      const isSettledAfterQuiet = diagnostics.isSettled(buildRequest(), 300, activity);

      // Assert
      expect(isSettledBeforeQuiet).toBe(false);
      expect(isSettledAfterQuiet).toBe(true);
    });

    it("does not accept a full pull requested before the sync", () => {
      // Arrange
      const diagnostics = new LspDiagnostics();
      diagnostics.recordPull(URI, "", { kind: DocumentDiagnosticReportKind.Full, items: [] }, -10);
      diagnostics.recordPull(URI, "", { kind: DocumentDiagnosticReportKind.Unchanged, resultId: "1" }, 400);

      // Act
      const isSettled = diagnostics.isSettled(buildRequest(), 400, new LspServerActivity());

      // Assert
      expect(isSettled).toBe(false);
    });
  });

  describe("isPullDue", () => {
    it.each<[string, number | undefined, number, boolean]>([
      ["right after the sync", undefined, 0, true],
      ["again before the server went quiet", 0, 100, false],
      ["again once the server went quiet", 0, 300, true],
      ["not twice after the server went quiet", 300, 400, false],
    ])("pulls %s", (_name, lastRequestedAt, now, isExpectedPull) => {
      // Act
      const isPullDue = new LspDiagnostics().isPullDue(buildRequest(), now, lastRequestedAt, new LspServerActivity());

      // Assert
      expect(isPullDue).toBe(isExpectedPull);
    });

    it("does not pull again while the server is busy", () => {
      // Arrange
      const activity = new LspServerActivity();
      activity.recordStatus(true, 0);

      // Act
      const isPullDue = new LspDiagnostics().isPullDue(buildRequest(), 1000, 0, activity);

      // Assert
      expect(isPullDue).toBe(false);
    });
  });

  describe("getDiagnosticsForUri", () => {
    it("merges pushed and pulled diagnostics without duplicates", () => {
      // Arrange
      const diagnostics = new LspDiagnostics();
      const otherDiagnostic = buildFakeDiagnostic("other", undefined, 3);
      diagnostics.recordPush(URI, [CLIPPY_DIAGNOSTIC], 1, 0);
      diagnostics.recordPull(
        URI,
        "",
        { kind: DocumentDiagnosticReportKind.Full, items: [CLIPPY_DIAGNOSTIC, otherDiagnostic] },
        0,
      );

      // Act
      const fileDiagnostics = diagnostics.getDiagnosticsForUri(URI);

      // Assert
      expect(fileDiagnostics).toEqual([CLIPPY_DIAGNOSTIC, otherDiagnostic]);
    });

    it("forgets a file's diagnostics once they are deleted", () => {
      // Arrange
      const diagnostics = new LspDiagnostics();
      diagnostics.recordPush(URI, [CLIPPY_DIAGNOSTIC], 1, 0);

      // Act
      diagnostics.deleteDiagnosticsForUri(URI);

      // Assert
      expect(diagnostics.getDiagnosticsForUri(URI)).toEqual([]);
    });
  });

  describe("buildUniqueDiagnostics", () => {
    it("keeps the first of diagnostics with the same code, severity, message, source and range", () => {
      // Arrange
      const sameDiagnostic = buildFakeDiagnostic("same");
      const otherLineDiagnostic = buildFakeDiagnostic("same", undefined, 1);

      // Act
      const uniqueDiagnostics = LspDiagnostics.buildUniqueDiagnostics([
        sameDiagnostic,
        { ...sameDiagnostic },
        otherLineDiagnostic,
      ]);

      // Assert
      expect(uniqueDiagnostics).toEqual([sameDiagnostic, otherLineDiagnostic]);
    });
  });
});

describe("LspServerActivity", () => {
  it.each<[string, (activity: LspServerActivity) => void, number, boolean]>([
    ["idle without any activity", () => undefined, 0, false],
    ["busy while progress is in flight", (activity) => activity.recordProgress("work", "begin", 0), 5000, true],
    [
      "busy for 300 ms after progress ended",
      (activity) => {
        activity.recordProgress("work", "begin", 0);
        activity.recordProgress("work", "end", 100);
      },
      399,
      true,
    ],
    [
      "idle 300 ms after progress ended",
      (activity) => {
        activity.recordProgress("work", "begin", 0);
        activity.recordProgress("work", "end", 100);
      },
      400,
      false,
    ],
    ["busy while the server reports it is busy", (activity) => activity.recordStatus(true, 0), 5000, true],
    [
      "busy for 300 ms after the server reported it is no longer busy",
      (activity) => {
        activity.recordStatus(true, 0);
        activity.recordStatus(false, 1000);
      },
      1299,
      true,
    ],
  ])("is %s", (_name, recordActivity, now, isExpectedBusy) => {
    // Arrange
    const activity = new LspServerActivity();
    recordActivity(activity);

    // Act
    const isBusy = activity.isBusy(now);

    // Assert
    expect(isBusy).toBe(isExpectedBusy);
  });

  it("counts only progress with the prefix that began after the given time", () => {
    // Arrange
    const activity = new LspServerActivity();
    activity.recordProgress(FLYCHECK, "begin", 10);
    activity.recordProgress(FLYCHECK, "end", 20);

    // Act
    const hasCompletedSinceBefore = activity.hasProgressCompletedSince(FLYCHECK_PREFIX, 10);
    const hasCompletedSinceAfter = activity.hasProgressCompletedSince(FLYCHECK_PREFIX, 11);
    const hasOtherCompleted = activity.hasProgressCompletedSince("other", 0);

    // Assert
    expect(hasCompletedSinceBefore).toBe(true);
    expect(hasCompletedSinceAfter).toBe(false);
    expect(hasOtherCompleted).toBe(false);
  });
});
