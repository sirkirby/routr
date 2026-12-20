import type { UI } from "../../src/cli/tui.ts";
import { parseAccounts, parseReserve } from "../../src/setup/setup.ts";

async function prompts(ui: UI) {
  const number = await ui.text({ message: "Reserve", parse: Number });
  // @ts-expect-error Cancel and Back must be handled before using a parsed number.
  number.toFixed();
  if (typeof number === "number") number.toFixed();
  // @ts-expect-error A parsed reserve is numeric.
  parseReserve([]).example.trim();
  // @ts-expect-error An account requires its folder and resolved directory.
  parseAccounts([]).example = { harness: "codex", short: "work" };
}
export type PromptContract = typeof prompts;
