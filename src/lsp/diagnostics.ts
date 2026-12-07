import { DocumentDiagnosticReportKind } from "vscode-languageserver-protocol";
import type { Diagnostic, DocumentDiagnosticReport, DocumentUri, ProgressToken } from "vscode-languageserver-protocol";

export const DEFAULT_PULL_IDENTIFIER = "";

const DIAGNOSTICS_PUSH_DEBOUNCE_MS = 150; // Servers often push twice per change: a quick result, then a full one.
const SERVER_ACTIVITY_QUIET_MS = 300; // Servers work in phases, a server is quiet once no work started for a while.
const SERVER_ACTIVITY_MAX_COMPLETED_PROGRESS = 100;

export interface LspSettleRequest {
  uri: DocumentUri;
  version: number;
  syncedAt: number;
  diagnosticsProgressTokenPrefix?: string;
}

interface LspPushResult {
  diagnostics: Array<Diagnostic>;
  version?: number;
  receivedAt: number;
}

interface LspPullResult {
  diagnostics: Array<Diagnostic>;
  fullRequestedAt: number;
  answeredRequestedAt: number;
}

interface LspCompletedProgress {
  token: string;
  beganAt: number;
}

export class LspDiagnostics {
  readonly #pushesByUri = new Map<DocumentUri, LspPushResult>();
  readonly #pullsByUri = new Map<DocumentUri, Map<string, LspPullResult>>();

  getDiagnosticsForUri(uri: DocumentUri): Array<Diagnostic> {
    const pushedDiagnostics = this.#pushesByUri.get(uri)?.diagnostics ?? [];
    const pulledDiagnostics = this.#getPullsForUri(uri).flatMap((pull) => pull.diagnostics);
    return LspDiagnostics.buildUniqueDiagnostics([...pushedDiagnostics, ...pulledDiagnostics]);
  }

  static buildUniqueDiagnostics(diagnostics: ReadonlyArray<Diagnostic>): Array<Diagnostic> {
    const keys = new Set<string>();

    return diagnostics.filter((diagnostic) => {
      const key = JSON.stringify([
        diagnostic.code,
        diagnostic.severity,
        diagnostic.message,
        diagnostic.source,
        diagnostic.range,
      ]);

      if (keys.has(key)) {
        return false;
      }
      keys.add(key);

      return true;
    });
  }

  isPullDue(
    request: LspSettleRequest,
    now: number,
    lastRequestedAt: number | undefined,
    activity: LspServerActivity,
  ): boolean {
    if (lastRequestedAt === undefined) {
      return true;
    }

    const quietSince = this.#getQuietSince(request, activity);
    return !activity.isBusy(now) && now >= quietSince && lastRequestedAt < quietSince;
  }

  isSettled(request: LspSettleRequest, now: number, activity: LspServerActivity): boolean {
    if (activity.isBusy(now) || !this.#isDiagnosticsProgressDone(request, activity)) {
      return false;
    }
    return this.#isPullFinal(request, activity) || this.#isPushFinal(request, now);
  }

  recordPush(uri: DocumentUri, diagnostics: Array<Diagnostic>, version: number | undefined, now: number): void {
    this.#pushesByUri.set(uri, { diagnostics, version, receivedAt: now });
  }

  recordPull(uri: DocumentUri, identifier: string, report: DocumentDiagnosticReport, requestedAt: number): void {
    const pulls = this.#pullsByUri.get(uri) ?? new Map<string, LspPullResult>();
    const previous = pulls.get(identifier);

    if (report.kind === DocumentDiagnosticReportKind.Full) {
      pulls.set(identifier, {
        diagnostics: report.items,
        fullRequestedAt: requestedAt,
        answeredRequestedAt: requestedAt,
      });
    } else if (previous) {
      // "unchanged" means the stored diagnostics are still current as of this request.
      pulls.set(identifier, { ...previous, answeredRequestedAt: requestedAt });
    }

    if (pulls.size > 0) {
      this.#pullsByUri.set(uri, pulls);
    }
  }

  deleteDiagnosticsForUri(uri: DocumentUri): void {
    this.#pushesByUri.delete(uri);
    this.#pullsByUri.delete(uri);
  }

  #getPullsForUri(uri: DocumentUri): Array<LspPullResult> {
    const pulls = this.#pullsByUri.get(uri);
    if (!pulls) {
      return [];
    }
    return [...pulls.values()];
  }

  #getQuietSince(request: LspSettleRequest, activity: LspServerActivity): number {
    return Math.max(request.syncedAt, activity.lastWorkEndedAt) + SERVER_ACTIVITY_QUIET_MS;
  }

  #isDiagnosticsProgressDone(request: LspSettleRequest, activity: LspServerActivity): boolean {
    return (
      request.diagnosticsProgressTokenPrefix === undefined ||
      activity.hasProgressCompletedSince(request.diagnosticsProgressTokenPrefix, request.syncedAt)
    );
  }

  #isPullFinal(request: LspSettleRequest, activity: LspServerActivity): boolean {
    const quietSince = this.#getQuietSince(request, activity);
    const pulls = this.#getPullsForUri(request.uri);

    // A pull answered while the server was still working can miss errors, so one answered after it went quiet counts.
    const hasFullPullForSyncedContent = pulls.some((pull) => pull.fullRequestedAt >= request.syncedAt);
    const hasPullAnsweredWhenQuiet = pulls.some((pull) => pull.answeredRequestedAt >= quietSince);
    return hasFullPullForSyncedContent && hasPullAnsweredWhenQuiet;
  }

  #isPushFinal(request: LspSettleRequest, now: number): boolean {
    const push = this.#pushesByUri.get(request.uri);
    if (!push) {
      return false;
    }

    return this.#isPushForSyncedContent(push, request) && now - push.receivedAt >= DIAGNOSTICS_PUSH_DEBOUNCE_MS;
  }

  #isPushForSyncedContent(push: LspPushResult, request: LspSettleRequest): boolean {
    // Servers that leave out the version are matched by time instead: the push has to arrive after the sync.
    if (push.version === undefined) {
      return push.receivedAt >= request.syncedAt;
    }
    return push.version === request.version;
  }
}

export class LspServerActivity {
  readonly #progressBeganAtByToken = new Map<string, number>();
  readonly #completedProgress: Array<LspCompletedProgress> = [];

  lastWorkEndedAt = Number.NEGATIVE_INFINITY;
  #isReportedBusy = false;

  isBusy(now: number): boolean {
    const hasProgressRunning = this.#progressBeganAtByToken.size > 0;
    const hasWorkEndedRecently = now - this.lastWorkEndedAt < SERVER_ACTIVITY_QUIET_MS;
    return hasProgressRunning || this.#isReportedBusy || hasWorkEndedRecently;
  }

  hasProgressCompletedSince(tokenPrefix: string, since: number): boolean {
    return this.#completedProgress.some(
      (progress) => progress.token.startsWith(tokenPrefix) && progress.beganAt >= since,
    );
  }

  recordProgress(token: ProgressToken, kind: string | undefined, now: number): void {
    const key = String(token);
    if (kind === "begin") {
      this.#progressBeganAtByToken.set(key, now);
      return;
    }
    if (kind !== "end") {
      return;
    }

    const beganAt = this.#progressBeganAtByToken.get(key) ?? Number.NEGATIVE_INFINITY;
    this.#progressBeganAtByToken.delete(key);
    this.#completedProgress.push({ token: key, beganAt });
    if (this.#completedProgress.length > SERVER_ACTIVITY_MAX_COMPLETED_PROGRESS) {
      this.#completedProgress.shift();
    }
    this.lastWorkEndedAt = now;
  }

  recordStatus(isBusy: boolean, now: number): void {
    if (!isBusy && this.#isReportedBusy) {
      this.lastWorkEndedAt = now;
    }
    this.#isReportedBusy = isBusy;
  }
}
