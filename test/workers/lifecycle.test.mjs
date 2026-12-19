import { expect, test } from "bun:test";
import { paneReadiness } from "../../src/workers/backends/pane-readiness.ts";
import { afterExit } from "../../src/workers/backends/held-messages.ts";

test("a new sighting restarts the gone grace and a missing or busy agent must settle again", () => {
  let t = 0;
  const pane = paneReadiness(() => t);
  expect(pane.ready(true)).toBe(false);
  t = 1500; expect(pane.gone()).toBe(false);
  t = 6500; expect(pane.gone()).toBe(false);
  t++; expect(pane.ready(true)).toBe(false);
  t += 1500; expect(pane.ready(false)).toBe(false);
  expect(pane.gone()).toBe(false);
  t += 5001; expect(pane.gone()).toBe(true);
  expect(pane.ready(true)).toBe(false);
  t += 1499; expect(pane.ready(true)).toBe(false);
  t++; expect(pane.ready(true)).toBe(true);
});

test("a holder counts messages, including a message with two paragraphs, when resuming or giving each an outcome", () => {
  const messages = ["a\n\nb", "c"];
  expect(afterExit(messages, true, true)).toEqual({ resume: true, text: messages[0], carried: 1 });
  expect(afterExit(messages, false, true)).toEqual({ resume: true, text: "a\n\nb\n\nc", carried: 2 });
  expect(afterExit(messages, true, false)).toEqual({ resume: false, turns: 2, carried: 1 });
  expect(afterExit(messages, false, false)).toEqual({ resume: false, turns: 1, carried: 2 });
});
