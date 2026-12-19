import { HARNESSES, signIn } from "../../src/harnesses/harnesses.ts";

async function contracts(kind: string) {
  const h = HARNESSES[kind];
  const status = await signIn(kind);
  // @ts-expect-error a missing status response is distinct from signed out
  const definitive: "yes" | "no" = status.state;
  // @ts-expect-error a sign-in check must supply a command argument list
  h.auth.check = "whoami";
  const reading = await h.usage.read?.();
  // @ts-expect-error a live reading need not have known headroom
  reading?.headroom.toFixed();
  return definitive;
}
export type RegistryContract = typeof contracts;
