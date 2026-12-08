// oxlint-disable-next-line quality/no-unsafe-dictionary-type
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
