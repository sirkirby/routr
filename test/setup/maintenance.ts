import { owner, installSkill } from "../../src/setup/skill-install.ts";
import { update } from "../../src/setup/update.ts";

function contracts(home: string) {
  // @ts-expect-error No other skill can be adopted.
  owner(home, "another", home);
  // @ts-expect-error Install destinations need a path as well as a name.
  installSkill({ accounts: [{ label: "work" }] });
  // @ts-expect-error A lock check must be synchronous before the binary swap.
  void update({}, { owned: async () => false });
}
export type MaintenanceContract = typeof contracts;
