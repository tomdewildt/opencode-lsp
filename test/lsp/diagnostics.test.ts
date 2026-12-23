import { describe, expect, it } from "bun:test";

import { DocumentDiagnosticReportKind } from "vscode-languageserver-protocol";

import { LspDiagnostics, LspServerActivity } from "../../src/lsp/diagnostics.ts";
import {
  buildFakeColdTrace,
  buildFakeDiagnostic,
  buildFakeSettleRequest,
  buildFakeWarmTrace,
  FAKE_CLIPPY_DIAGNOSTIC,
  FAKE_FLYCHECK,
  FAKE_FLYCHECK_PREFIX,
  FAKE_RUST_URI,
  findSettledDiagnostics,
} from "../fixtures/diagnostics.ts";
import type { FakeTraceEvent } from "../fixtures/diagnostics.ts";

describe("LspDiagnostics", () => {
  describe("rust-analyzer traces", () => {
    it("reports the clippy diagnostic for the recorded cold start", () => {
      // Act
      const settledDiagnostics = findSettledDiagnostics(
        buildFakeColdTrace(),
        buildFakeSettleRequest({ diagnosticsProgressTokenPrefix: FAKE_FLYCHECK_PREFIX }),
      );

      // Assert
      expect(settledDiagnostics).toEqual([FAKE_CLIPPY_DIAGNOSTIC]);
    });

    it.each([200, 300, 400, 2000])("reports the clippy diagnostic when the real check starts %d ms later", (gap) => {
      // Act
      const settledDiagnostics = findSettledDiagnostics(
        buildFakeColdTrace(gap),
        buildFakeSettleRequest({ diagnosticsProgressTokenPrefix: FAKE_FLYCHECK_PREFIX }),
      );

      // Assert
      expect(settledDiagnostics).toEqual([FAKE_CLIPPY_DIAGNOSTIC]);
    });

    it("reports the clippy diagnostic for the recorded warm edit", () => {
      // Act
      const settledDiagnostics = findSettledDiagnostics(
        buildFakeWarmTrace(),
        buildFakeSettleRequest({ version: 2, diagnosticsProgressTokenPrefix: FAKE_FLYCHECK_PREFIX }),
      );

      // Assert
      expect(settledDiagnostics).toEqual([FAKE_CLIPPY_DIAGNOSTIC]);
    });

    it("does not accept a check that was still running from an earlier save", () => {
      // Arrange
      const trace: Array<FakeTraceEvent> = [
        { at: -50, kind: "progress", token: FAKE_FLYCHECK, progress: "begin" },
        { at: 100, kind: "push", version: 2, diagnostics: [] },
        { at: 100, kind: "progress", token: FAKE_FLYCHECK, progress: "end" },
      ];

      // Act
      const settledDiagnostics = findSettledDiagnostics(
        trace,
        buildFakeSettleRequest({ version: 2, diagnosticsProgressTokenPrefix: FAKE_FLYCHECK_PREFIX }),
        2000,
      );

      // Assert
      expect(settledDiagnostics).toBeUndefined();
    });

    it("is not final when the check on save never reports progress", () => {
      // Arrange
      const trace: Array<FakeTraceEvent> = [
        { at: 50, kind: "push", version: 1, diagnostics: [FAKE_CLIPPY_DIAGNOSTIC] },
      ];

      // Act
      const settledDiagnostics = findSettledDiagnostics(
        trace,
        buildFakeSettleRequest({ diagnosticsProgressTokenPrefix: FAKE_FLYCHECK_PREFIX }),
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
      diagnostics.recordPush(FAKE_RUST_URI, [FAKE_CLIPPY_DIAGNOSTIC], 1, 0);

      // Act
      const isSettled = diagnostics.isSettled(buildFakeSettleRequest(), now, new LspServerActivity());

      // Assert
      expect(isSettled).toBe(isExpectedSettled);
    });

    it("does not accept a push for another version", () => {
      // Arrange
      const diagnostics = new LspDiagnostics();
      diagnostics.recordPush(FAKE_RUST_URI, [], 1, 0);

      // Act
      const isSettled = diagnostics.isSettled(buildFakeSettleRequest({ version: 2 }), 1000, new LspServerActivity());

      // Assert
      expect(isSettled).toBe(false);
    });

    it.each([
      [-10, false],
      [10, true],
    ])("matches a push without a version by time (received at %d ms → %p)", (receivedAt, isExpectedSettled) => {
      // Arrange
      const diagnostics = new LspDiagnostics();
      diagnostics.recordPush(FAKE_RUST_URI, [], undefined, receivedAt);

      // Act
      const isSettled = diagnostics.isSettled(buildFakeSettleRequest(), 1000, new LspServerActivity());

      // Assert
      expect(isSettled).toBe(isExpectedSettled);
    });

    it("is not settled while the server reports work in flight", () => {
      // Arrange
      const diagnostics = new LspDiagnostics();
      const activity = new LspServerActivity();
      diagnostics.recordPush(FAKE_RUST_URI, [], 1, 0);
      activity.recordProgress("work", "begin", 10);

      // Act
      const isSettled = diagnostics.isSettled(buildFakeSettleRequest(), 1000, activity);

      // Assert
      expect(isSettled).toBe(false);
    });
  });

  describe("isSettled with pulls", () => {
    it("needs a pull answered once the server went quiet", () => {
      // Arrange
      const diagnostics = new LspDiagnostics();
      const activity = new LspServerActivity();
      diagnostics.recordPull(FAKE_RUST_URI, "", { kind: DocumentDiagnosticReportKind.Full, items: [] }, 0);

      // Act
      const isSettledBeforeQuiet = diagnostics.isSettled(buildFakeSettleRequest(), 300, activity);
      diagnostics.recordPull(FAKE_RUST_URI, "", { kind: DocumentDiagnosticReportKind.Full, items: [] }, 300);
      const isSettledAfterQuiet = diagnostics.isSettled(buildFakeSettleRequest(), 300, activity);

      // Assert
      expect(isSettledBeforeQuiet).toBe(false);
      expect(isSettledAfterQuiet).toBe(true);
    });

    it("does not accept a full pull requested before the sync", () => {
      // Arrange
      const diagnostics = new LspDiagnostics();
      diagnostics.recordPull(FAKE_RUST_URI, "", { kind: DocumentDiagnosticReportKind.Full, items: [] }, -10);

      // Act
      const isSettled = diagnostics.isSettled(buildFakeSettleRequest(), 400, new LspServerActivity());

      // Assert
      expect(isSettled).toBe(false);
    });

    it("ignores an unchanged report", () => {
      // Arrange
      const diagnostics = new LspDiagnostics();
      diagnostics.recordPull(FAKE_RUST_URI, "", { kind: DocumentDiagnosticReportKind.Unchanged, resultId: "1" }, 400);

      // Act
      const isSettled = diagnostics.isSettled(buildFakeSettleRequest(), 400, new LspServerActivity());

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
      const isPullDue = new LspDiagnostics().isPullDue(
        buildFakeSettleRequest(),
        now,
        lastRequestedAt,
        new LspServerActivity(),
      );

      // Assert
      expect(isPullDue).toBe(isExpectedPull);
    });

    it("does not pull again while the server is busy", () => {
      // Arrange
      const activity = new LspServerActivity();
      activity.recordStatus(true, 0);

      // Act
      const isPullDue = new LspDiagnostics().isPullDue(buildFakeSettleRequest(), 1000, 0, activity);

      // Assert
      expect(isPullDue).toBe(false);
    });
  });

  describe("getDiagnosticsForUri", () => {
    it("merges pushed and pulled diagnostics without duplicates", () => {
      // Arrange
      const diagnostics = new LspDiagnostics();
      const otherDiagnostic = buildFakeDiagnostic("other", undefined, 3);
      diagnostics.recordPush(FAKE_RUST_URI, [FAKE_CLIPPY_DIAGNOSTIC], 1, 0);
      diagnostics.recordPull(
        FAKE_RUST_URI,
        "",
        { kind: DocumentDiagnosticReportKind.Full, items: [FAKE_CLIPPY_DIAGNOSTIC, otherDiagnostic] },
        0,
      );

      // Act
      const fileDiagnostics = diagnostics.getDiagnosticsForUri(FAKE_RUST_URI);

      // Assert
      expect(fileDiagnostics).toEqual([FAKE_CLIPPY_DIAGNOSTIC, otherDiagnostic]);
    });

    it("forgets a file's diagnostics once they are deleted", () => {
      // Arrange
      const diagnostics = new LspDiagnostics();
      diagnostics.recordPush(FAKE_RUST_URI, [FAKE_CLIPPY_DIAGNOSTIC], 1, 0);

      // Act
      diagnostics.deleteDiagnosticsForUri(FAKE_RUST_URI);

      // Assert
      expect(diagnostics.getDiagnosticsForUri(FAKE_RUST_URI)).toEqual([]);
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
    activity.recordProgress(FAKE_FLYCHECK, "begin", 10);
    activity.recordProgress(FAKE_FLYCHECK, "end", 20);

    // Act
    const hasCompletedSinceBefore = activity.hasProgressCompletedSince(FAKE_FLYCHECK_PREFIX, 10);
    const hasCompletedSinceAfter = activity.hasProgressCompletedSince(FAKE_FLYCHECK_PREFIX, 11);
    const hasOtherCompleted = activity.hasProgressCompletedSince("other", 0);

    // Assert
    expect(hasCompletedSinceBefore).toBe(true);
    expect(hasCompletedSinceAfter).toBe(false);
    expect(hasOtherCompleted).toBe(false);
  });
});
