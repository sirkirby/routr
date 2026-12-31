// herdr's id for the terminal in a pane (0.9.5: `term_` and hexadecimal digits), which stays with it when its pane's id changes.
export const terminalId = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/.test(s);

// The name herdr holds for an agent: compared with a worker's, so only the shape of an identifier counts as one.
export const agentName = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(s);

// `t7`, or `machine/t7` (its schema): printed and passed on as an identifier, so only that shape counts as one.
export const isAddress = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,127})?$/.test(v);

// Set at hc run with the record's id, and read back before routr ends a terminal: an address lasts on one core only, and
// another core can have the same address under the same name. An id made for this worker cannot be another's.
export const WORKER_LABEL = "routr.worker";
