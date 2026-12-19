// Real process boundaries for queue bursts, exclusive identity creation and sender crash recovery. No harness.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { otelGaugeInstanceId, otelResource, otelSession, sendOtel } from "../../src/observability/otel.mjs";
import { writeJsonAtomic } from "../../src/platform/state-files.mjs";

const home = process.env.HOME, configPath = join(home, "config.json"), mode = process.argv[2];
if (mode === "queue") {
  const session = otelSession(JSON.parse(readFileSync(configPath)), {}, { home, configPath, spawn: () => true });
  const resource = otelResource({ home });
  for (let i = 0; i < Number(process.env.ROUTR_TEST_QUEUE_COUNT ?? 10); i++) session.queue("traces", { resourceSpans: [{ resource, i }] });
  console.log(resource["service.instance.id"]);
} else if (mode === "gauge") console.log(otelGaugeInstanceId({ home }));
else {
  await sendOtel({ home, configPath, env: {}, write: (file, value, opts) => {
    writeJsonAtomic(file, value, opts);
    if ((mode === "die-before" && !value.last_export) || (mode === "die-after" && value.last_export?.ok)) process.kill(process.pid, "SIGKILL");
  } });
}
