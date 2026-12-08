// oxlint-disable quality/no-unsafe-dictionary-type
import { DiagnosticSeverity } from "vscode-languageserver-protocol";

const DEFAULT_IDLE_TIMEOUT_MS = 600_000;
const DEFAULT_DIAGNOSTICS_TIMEOUT_MS = 5000;
const SEVERITY_BY_NAME: ReadonlyMap<string, DiagnosticSeverity> = new Map([
  ["error", DiagnosticSeverity.Error],
  ["warning", DiagnosticSeverity.Warning],
  ["info", DiagnosticSeverity.Information],
  ["hint", DiagnosticSeverity.Hint],
]);

export interface OpencodeLspServerOverride {
  disabled?: boolean;
  command?: Array<string>;
  extensions?: Array<string>;
  env?: Record<string, string>;
  options?: Record<string, unknown>;
}

export interface OpencodeLspHookOverride {
  disabled?: boolean;
}

export interface OpencodeLspToolOverride {
  disabled?: boolean;
}

export interface OpencodeLspOptions {
  enabled: boolean;
  severity: DiagnosticSeverity;
  diagnosticsTimeoutMs: number;
  idleTimeoutMs: number;
  servers: Record<string, OpencodeLspServerOverride>;
  hooks: Record<string, OpencodeLspHookOverride>;
  tools: Record<string, OpencodeLspToolOverride>;
}

export function parseOptions(raw: unknown): OpencodeLspOptions {
  const options = isRecord(raw) ? raw : {};

  return {
    enabled: options.enabled !== false,
    severity: parseSeverity(options.severity),
    diagnosticsTimeoutMs: parseNonNegativeNumber(options.diagnosticsTimeout, DEFAULT_DIAGNOSTICS_TIMEOUT_MS),
    idleTimeoutMs: parseNonNegativeNumber(options.idleTimeout, DEFAULT_IDLE_TIMEOUT_MS),
    servers: parseServerOverrides(options.servers),
    hooks: parseDisabledOverrides(options.hooks),
    tools: parseDisabledOverrides(options.tools),
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is Array<string> {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((item) => typeof item === "string");
}

function parseDisabledOverrides(value: unknown): Record<string, OpencodeLspHookOverride | OpencodeLspToolOverride> {
  const overrides: Record<string, OpencodeLspHookOverride | OpencodeLspToolOverride> = {};
  if (!isRecord(value)) {
    return overrides;
  }

  for (const [name, entry] of Object.entries(value)) {
    if (isRecord(entry)) {
      overrides[name] = { disabled: entry.disabled === true };
    }
  }
  return overrides;
}

function parseNonNegativeNumber(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  return value;
}

function parseServerOverride(value: Record<string, unknown>): OpencodeLspServerOverride {
  const override: OpencodeLspServerOverride = {};
  if (value.disabled === true) {
    override.disabled = true;
  }
  if (isStringArray(value.command) && value.command.length > 0) {
    override.command = value.command;
  }
  if (isStringArray(value.extensions)) {
    override.extensions = value.extensions;
  }
  if (isStringRecord(value.env)) {
    override.env = value.env;
  }
  if (isRecord(value.options)) {
    override.options = value.options;
  }

  return override;
}

function parseServerOverrides(value: unknown): Record<string, OpencodeLspServerOverride> {
  const overrides: Record<string, OpencodeLspServerOverride> = {};
  if (!isRecord(value)) {
    return overrides;
  }

  for (const [serverID, entry] of Object.entries(value)) {
    if (isRecord(entry)) {
      overrides[serverID] = parseServerOverride(entry);
    }
  }
  return overrides;
}

function parseSeverity(value: unknown): DiagnosticSeverity {
  if (typeof value !== "string") {
    return DiagnosticSeverity.Error;
  }
  return SEVERITY_BY_NAME.get(value) ?? DiagnosticSeverity.Error;
}
