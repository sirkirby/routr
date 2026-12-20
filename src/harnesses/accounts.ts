import { createHash } from "node:crypto";
import { join } from "node:path";
import { configDirOf, folderSha, home, realOr } from "../platform/state-files.ts";
import { completeAccount } from "./harness-ids.ts";
import { envOn } from "../platform/worker-env.ts";

type Registry = Record<string, { label: string; folder?: { default: string; variable: string; unnamed?: boolean } }>;
type Subscription = { harness?: string; config_dir?: string; enabled?: boolean; use?: string | null; reserve?: number;
  hardest_work?: string; billing?: string | null; share?: number | null };
type Config = { subscriptions?: Partial<Record<string, Subscription>> };
export type Account = { name: string; kind: string; dir: string; env: Record<string, string | null> };

// Bind once to the registry. The registry's sign-in gates use these same login identities.
export function accountsFor(registry: Registry, kinds: readonly string[]) {
  // An extra account of a harness: the subscription `name`, on `kind`, signed in from `dir`. `{ name, kind, dir, env }`:
  // `dir` is the folder as a full path. `env` is what every process routr starts for it gets over its own environment
  // (the worker-environment module's accountEnv): the harness's folder variable naming `dir`, or null, which removes
  // it, where the harness must find its default folder unnamed (`unnamed`). A folder that is not a full path (a
  // record changed since launch) throws: started without it, the worker would run on another account. `saved`: that
  // choice as launch made it (a worker's record); removed, where this home folder's default is another, it throws too.
  const atDefault = (kind: string, dir: string) => realOr(dir) === realOr(join(home(), registry[kind].folder!.default));
  function accountAt(name: string, kind: string, path?: string, saved?: boolean) {
    const f = registry[kind].folder!; const dir = configDirOf(path);
    if (!dir) throw new Error(`${name}'s folder is not a full path`);
    const atHome = Boolean(f.unnamed) && atDefault(kind, dir);
    if (saved && !atHome) throw new Error(`${name}'s folder ${dir} was its harness's default when it was launched, and here the default, ${join(home(), f.default)}, is another folder: this worker runs only where the default is still ${dir}`);
    return { name, kind, dir, env: { [f.variable]: (saved ?? atHome) ? null : dir } };
  }
  // An extra account's name read as one (`claude-work`): its harness and its short name, or null. The shape alone, for
  // where no config says (a flag before the config is read, a ledger line sent later): launch takes only a harness or an
  // extra account, so a subscription named this way in the ledger is one.
  const accountName = (name: unknown) => { const h = kinds.find((k) => registry[k].folder && String(name ?? "").startsWith(`${k}-`) && /^[a-z][a-z0-9_-]{0,31}$/.test(String(name))); return h ? { harness: h, short: String(name).slice(h.length + 1) } : null; };
  // The same for an account being added: its own part starts with a letter or a digit. Narrower than what is read, so
  // an account an older routr wrote under an empty name (setup's flag took `claude-=<folder>`) is still read, used and
  // removed by that name; no new one is written.
  const newAccountName = (name: unknown) => { const a = accountName(name); return a && /^[a-z0-9]/.test(a.short) ? a : null; };
  // The extra account a subscription's name is (config.ts accounts), or null for a harness's own entry: that one runs on
  // whatever the environment names. Launch alone holds it to a folder, beside an extra account (launchAccount).
  const accountOf = (name: string, config?: Config) => { const s = config?.subscriptions?.[name]; return s?.harness ? accountAt(name, s.harness, s.config_dir) : null; };
  // What a worker's record keeps of its account, and the account again from a record: every later turn runs on it,
  // whoever sends it. A record without `subscription` is of a harness's own entry.
  const savedAccount = (a?: Account | null) => (a ? { subscription: a.name, config_dir: a.dir, default_folder: a.env[registry[a.kind].folder!.variable] === null } : {});
  const workerAccount = (w: { subscription?: string; kind: string; config_dir?: string; default_folder?: unknown }) => {
    if (!completeAccount(w)) throw new Error("Worker record has incomplete account settings");
    if (w.subscription === undefined) return null;
    if (w.default_folder !== undefined && typeof w.default_folder !== "boolean") throw new Error("Worker record has an invalid default_folder");
    return accountAt(w.subscription, w.kind, w.config_dir, w.default_folder);
  };
  // The source key of a login: what its sign-in answer and its usage reading are kept under. The harness's name for its
  // default folder, as before there were accounts, and the harness with a fingerprint of the folder for any other, so
  // two logins never share an answer, and a name pointed at another folder starts with none. `named`: the variable names
  // the folder; where the default must go unnamed, the default named is another login (it reads as signed out).
  const keyAt = (kind: string, dir: string, named: boolean) => (atDefault(kind, dir) && !(registry[kind].folder!.unnamed && named) ? kind : `${kind}~${folderSha(dir)}`);
  const accountKey = (a: Account) => keyAt(a.kind, a.dir, a.env[registry[a.kind].folder!.variable] !== null);
  // The source key of a subscription's name: an extra account's folder is its config's; a harness's own entry is on the
  // folder the environment names, or its default, so in an environment that names an extra account's folder the two are
  // one login, with one key (sameLogin, below). Anything else (a harness with one account, a name routr does not
  // know) is its own key.
  const sourceKey = (name: string, config?: Config, env = process.env) => {
    const a = accountOf(name, config), own = a ? null : ownFolder(name, env);
    return a ? accountKey(a) : own ? keyAt(name, own.dir, own.named) : name;
  };
  // The folder a harness's own entry is on, here, and whether the environment names it; null for a harness with one login.
  const ownFolder = (kind: string, env: NodeJS.ProcessEnv) => {
    const f = Object.hasOwn(registry, kind) ? registry[kind].folder : null, named = f ? configDirOf(envOn(env, f.variable)) : null;
    return f ? { dir: named ?? join(home(), f.default), named: Boolean(named) } : null;
  };
  // What launch starts a worker on, as accountAt: an extra account, and a harness's own entry too (`own`) once the
  // settings list an extra account of that harness. The entry was ranked as the login it is for the lead, and a pane's
  // shell or a herdr-core terminal can name another folder, or none: the worker would run on an account nobody chose.
  // Null without extra accounts: such an entry runs on whatever the worker's environment names.
  const launchAccount = (name: string, config?: Config, env = process.env) => {
    const a = accountOf(name, config), own = a ? null : ownFolder(name, env);
    if (a || !own || !Object.values(config?.subscriptions ?? {}).some((s) => s?.harness === name)) return a;
    return { ...accountAt(name, name, own.dir, registry[name].folder!.unnamed ? !own.named : undefined), own: true, named: own.named };
  };
  // What decides which of one harness's accounts comes first, as a fingerprint: each account's name, whether it is on, what
  // it is for, its reserve, hardest work, billing and share, and the login and real folder its name is here, in the
  // settings' order (which decides between equals). Dispatch saves it and launch compares it, so any change between the two
  // is seen, whichever it is. Null when the settings hold none.
  const accountsPrint = (kind: string, config?: Config, env = process.env) => {
    const login = (n: string) => { try { const dir = accountOf(n, config)?.dir ?? ownFolder(n, env)?.dir; return [sourceKey(n, config, env), dir ? folderSha(dir) : null]; } catch { return null; } };
    const rows = Object.entries(config?.subscriptions ?? {}).filter(([n, s]) => (s?.harness ?? n) === kind)
      .map(([n, s]) => [n, s?.enabled !== false, s?.use ?? "normal", s?.reserve ?? null, s?.hardest_work ?? null, s?.billing ?? null, s?.share ?? null, login(n)]);
    return rows.length ? createHash("sha256").update(JSON.stringify(rows)).digest("hex").slice(0, 12) : null;
  };
  // The extra account a harness's own entry is the same login as, here: the environment names that account's folder, or
  // names none and the account lists the default. Its name, or null. `sameLoginWhy` says so where the harness's own entry
  // is left out of a ranking: the login is ranked once, as the account, whose settings are written for it. An account
  // turned off stands in for nothing: the harness's own entry is then the login's one name, and is ranked.
  const sameLogin = (name: string, config?: Config, env = process.env) => (Object.hasOwn(registry, name) && registry[name].folder
    ? Object.keys(config?.subscriptions ?? {}).find((n) => config?.subscriptions?.[n]?.harness === name && config?.subscriptions?.[n]?.enabled !== false && sourceKey(n, config, env) === sourceKey(name, config, env)) ?? null : null);
  const sameLoginWhy = (name: string, config?: Config, env = process.env) => {
    const other = sameLogin(name, config, env), v = registry[name]?.folder?.variable;
    return other && v ? `the same account as ${other} here: ${configDirOf(envOn(env, v)) ? `${v} names its folder` : `${v} is unset, and its folder is ${registry[name].label}'s default`}` : null;
  };
  return { atDefault, accountKey, accountAt, accountName, newAccountName, accountOf, savedAccount, workerAccount, sourceKey, launchAccount, accountsPrint, sameLogin, sameLoginWhy };
}
