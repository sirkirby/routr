// Where a worker runs, chosen in one place.
import { expect, test } from "bun:test";
import { executionFor } from "../../src/launch/backends.ts";

test("a worker runs in a pane inside herdr, in a terminal inside herdr-core, and headless anywhere else", () => {
  expect(executionFor({ HERDR_ENV: "1" })).toBe("pane");
  expect(executionFor({ HERDR_ENV: "1", HC_TERMINAL_ID: "t7" })).toBe("pane");
  expect(executionFor({})).toBe("headless");
  expect(executionFor({ HC_TERMINAL_ID: "t7" })).toBe("terminal");
  expect(executionFor({ HC_TERMINAL_ID: "t7", HERDR_ENV: "0" })).toBe("terminal");
  expect(executionFor({ HC_TERMINAL_ID: "" })).toBe("headless");
  for (const other of ["", "0", "true"]) expect(executionFor({ HERDR_ENV: other })).toBe("headless");
});
