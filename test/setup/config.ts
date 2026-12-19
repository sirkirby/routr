import { asRead } from "../../src/setup/settings-review.ts";
import { capacityView } from "../../src/advice/capacity.ts";
import { accountsFor } from "../../src/harnesses/accounts.ts";
import { oneReading, loadConfig } from "../../src/setup/config.ts";
import { otelSwitch } from "../../src/observability/otel-settings.ts";

function contracts(raw: unknown) {
  const { config } = loadConfig();
  const direct = oneReading(() => config);
  const wrapped = oneReading();
  accountsFor({}, []).accountOf("example", direct());
  capacityView("standard", [], wrapped().config);
  // @ts-expect-error Preferences can be absent.
  config.prefer.debug.toUpperCase();
  const choice = config.subscriptions.example;
  // @ts-expect-error a subscription may be absent
  choice.reserve.toFixed();
  if (!choice) return;
  // @ts-expect-error A table may have no model for this level.
  if (choice.by_level) choice.by_level.standard.model.toUpperCase();
  choice.reserve.toFixed();
  const rawEntry = asRead({ default_model: 123, reserve: "10%" });
  rawEntry.reserve.toFixed();
  // @ts-expect-error settings under review may still be malformed
  rawEntry.default_model.toUpperCase();
  // @ts-expect-error reserve is normalized even for malformed settings
  rawEntry.reserve = "10%";
  // @ts-expect-error loaded settings also supply a numeric reserve
  choice.reserve = "10%";
  // @ts-expect-error a harness can inherit its default model
  choice.default_model.toUpperCase();
  const result = otelSwitch(raw);
  if (result.on) result.consent.slice(0, 8);
  // @ts-expect-error off never supplies a consent nonce
  else result.consent.slice(0, 8);
}
export type SettingsContract = typeof contracts;

function optionalLoader(settings?: () => ReturnType<typeof loadConfig>["config"]) {
  const loaded = oneReading(settings)();
  const config = "config" in loaded ? loaded.config : loaded;
  config.prefer.debug?.toUpperCase();
  // @ts-expect-error The default loader returns a wrapper, so direct access is unsafe.
  loaded.prefer.debug;
  oneReading(undefined)().notes.slice();
}
export type OptionalLoader = typeof optionalLoader;
