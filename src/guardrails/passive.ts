// The passive sensor (spec §6.1, scope cut 2026-12-13): after a client row is written, one `guardrail` event when the model refused or the provider blocked.
import type { Format } from "../catalog.ts";
import type { Config } from "../config.ts";
import type { EventInput } from "../events.ts";
import type { RequestRecord, TypedError } from "../record.ts";
import { latestUserMessage } from "../turns.ts";
import { detect, isClientTask } from "./detect.ts";

type Obj = Record<string, any>;
const MESSAGE_EVIDENCE = 200;

/** Off the response path (setImmediate); never throws. `empty` and `partial` are noise, so only refusals and blocks raise an event. */
export function sensePassive(
  deps: { config: Config; event?: (e: EventInput) => void; log: (e: TypedError) => void },
  rec: RequestRecord,
  text: string, // the forward's assembled answer, stream or not
  format: Format,
  ids: { conversationId: string; requestId?: string },
): void {
  if (!deps.config.guardrails?.enabled || rec.origin !== "client" || !deps.event) return;
  setImmediate(() => {
    try {
      const req = rec.requestBody as Obj;
      if (isClientTask(latestUserMessage(Array.isArray(req?.messages) ? req.messages : [], format)?.text ?? "")) return;
      const res = (rec.responseBody ?? null) as Obj | string | null;
      const body = typeof res === "object" ? res : null;
      const d = detect({
        status: rec.error?.status ?? null,
        stopReason: rec.stopReason ?? null,
        text,
        refusalField: body?.choices?.[0]?.message?.refusal ?? null,
        errorMessage: rec.error ? (body?.error?.message ?? (typeof res === "string" ? res : rec.error.message ?? null)) : null,
      });
      if (d.outcome !== "hard_refusal" && d.outcome !== "soft_refusal" && d.outcome !== "blocked") return;
      const model = rec.servedModel ?? rec.requestedModel;
      deps.event!({
        kind: "guardrail",
        code: d.outcome,
        owner: "provider",
        message: `${model}: ${d.layer}: ${d.evidence.slice(0, MESSAGE_EVIDENCE)}`,
        conversationId: ids.conversationId,
        requestId: ids.requestId,
      });
    } catch (e) {
      deps.log({ code: "guardrails.passive_failed", owner: "commons", retry: "never", message: e instanceof Error ? e.message : String(e) });
    }
  });
}

