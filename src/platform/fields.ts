// At a process boundary a JSON value can be a scalar. Its fields still need their own checks.
export function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

// herdr's id for the terminal in a pane (0.9.5: `term_` and hexadecimal digits), which stays with it when its pane's id changes.
export const terminalId = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/.test(s);
