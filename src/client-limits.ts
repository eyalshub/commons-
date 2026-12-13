import type { DatabaseSync } from "node:sqlite";
import type { Catalog } from "./catalog.ts";
import type { ClientProfile, Config } from "./config.ts";
import { spentTodayAll } from "./dashboard/spend.ts";
import type { TypedError } from "./record.ts";

/** Roadmap row 11: one client's refusal, before any routing call. */
export type ClientRefusal = {
  status: 403 | 429;
  code: "client_spend_cap" | "client_rate_limit";
  message: string;
  retryAfter?: number;
};

const WINDOW_MS = 60_000;

/** Request times per client profile over the last minute. */
export class RateWindow {
  // shortcut: in memory, so a serve restart empties it; persist it if a restart ever lets a loop through
  private times = new Map<string, number[]>();

  /** null = under `rpm`, and this request is recorded; else the seconds until a slot frees (at least 1), nothing recorded. */
  hit(name: string, rpm: number, now: number = Date.now()): number | null {
    const recent = (this.times.get(name) ?? []).filter((t) => t > now - WINDOW_MS);
    this.times.set(name, recent);
    if (recent.length >= rpm) return Math.max(1, Math.ceil((recent[0]! + WINDOW_MS - now) / 1000));
    recent.push(now);
    return null;
  }
}

/** The profile's daily budget first, then its rate: a request refused for budget never enters the window. A budget query error is logged and passes; the rate cap still holds. */
export function checkClient(
  deps: { db: DatabaseSync; config: Config; catalog: Catalog; window: RateWindow; log?: (e: TypedError) => void },
  name: string,
  profile: ClientProfile,
  now: Date = new Date(),
): ClientRefusal | null {
  const { daily_usd, rpm } = profile.limits ?? {};
  if (daily_usd !== undefined) {
    let spent = 0;
    try {
      spent = spentTodayAll(deps.db, deps.config.timezone, now, deps.catalog, name);
    } catch (e) {
      deps.log?.({ code: "client_limits.check_failed", owner: "commons", retry: "never", message: e instanceof Error ? e.message : String(e) });
    }
    if (spent >= daily_usd)
      return {
        status: 403,
        code: "client_spend_cap",
        // "spending limit": the phrase Hermes reads as billing on a 403 (else auth: an API-key error in Telegram)
        message: `Daily spending limit reached: clients.${name}.limits.daily_usd: $${spent.toFixed(4)} spent today (${deps.config.timezone}) of the $${daily_usd.toFixed(2)} limit. Raise it in commons.yaml and restart serve.`,
      };
  }
  if (rpm !== undefined) {
    const wait = deps.window.hit(name, rpm, now.getTime());
    if (wait !== null)
      return {
        status: 429,
        code: "client_rate_limit",
        message: `clients.${name}.limits.rpm: ${rpm} requests a minute reached; retry in ${wait} s.`,
        retryAfter: wait,
      };
  }
  return null;
}
