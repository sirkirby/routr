import { asRead } from "../../src/setup/settings-review.ts";
import { loadConfig } from "../../src/setup/config.ts";
import { otelSwitch } from "../../src/observability/otel-settings.ts";

function contracts(raw: unknown) {
  const { config } = loadConfig();
  const choice = config.subscriptions.example;
  // @ts-expect-error a subscription may be absent
  choice.reserve.toFixed();
  if (!choice) return;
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
