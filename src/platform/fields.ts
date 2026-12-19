// At a process boundary a JSON value can be a scalar. Its fields still need their own checks.
export function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}
