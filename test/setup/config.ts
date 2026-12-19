import { loadConfig } from "../../src/setup/config.ts";
import { otelSwitch } from "../../src/observability/otel-settings.ts";

function contracts(raw: unknown) {
  const { config } = loadConfig();
  const choice = config.subscriptions.example;
  choice.reserve.toFixed();
  // @ts-expect-error reserve is normalized even for malformed settings
  choice.reserve = "10%";
  // @ts-expect-error a harness can inherit its default model
  choice.default_model.toUpperCase();
  const result = otelSwitch(raw);
  if (result.on) result.consent.slice(0, 8);
  // @ts-expect-error off never supplies a consent nonce
  else result.consent.slice(0, 8);
}
export type SettingsContract = typeof contracts;
