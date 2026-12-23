// The customer's systems, simulated. Every tool here stands in for an ERP, CRM or scheduling API:
// it can be slow, it can fail, and it can return nothing. The fault behaviour is seeded, so a run
// with the same seed produces the same trace.
import type { Asset, Config, Store, Tech, WorkItem } from "./types.js";

export class Rng {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0;
  }
  next(): number {
    this.state = (this.state * 1103515245 + 12345) & 0x7fffffff;
    return this.state / 0x7fffffff;
  }
}

export interface World {
  stores: Store[];
  assets: Asset[];
  techs: Tech[];
}

export class ToolError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
  }
}

export interface ToolContext {
  config: Config;
  rng: Rng;
  /** Called for every attempt so the runner can log retries without the tool knowing about logging. */
  onAttempt: (tool: string, attempt: number, ok: boolean, detail?: string) => void;
}

export class Systems {
  private bookings = new Map<string, string>();
  private notifications = new Map<string, number>();
  private erpWrites = new Map<string, string>();

  constructor(private world: World, private ctx: ToolContext) {}

  private async simulateLatency(): Promise<void> {
    // Deterministic pseudo-latency: no real sleeping in the eval, but the shape is recorded.
    const r = this.ctx.rng.next();
    const base = this.ctx.config.faultProfile === "none" ? 1 : this.ctx.config.faultProfile === "realistic" ? 4 : 9;
    if (r * 100 < base) throw new ToolError("upstream timeout", true);
  }

  async lookupStore(storeId: string): Promise<Store> {
    await this.simulateLatency();
    const store = this.world.stores.find((s) => s.id === storeId);
    if (!store) throw new ToolError(`store ${storeId} not found`, false);
    return store;
  }

  async findAsset(storeId: string, category: string): Promise<Asset | null> {
    await this.simulateLatency();
    const matches = this.world.assets.filter((a) => a.store === storeId && a.kind === category);
    return matches[0] ?? null;
  }

  async findTechnician(storeId: string, category: string, window: string): Promise<Tech | null> {
    await this.simulateLatency();
    const store = this.world.stores.find((s) => s.id === storeId);
    if (!store) return null;
    const candidates = this.world.techs.filter((t) => t.skills.includes(category) && t.zone === store.region);
    if (!candidates.length) return null;
    const viable = candidates.filter((t) => (window === "same_day" ? t.nextSlot === "same_day" : true));
    return (viable[0] ?? candidates[0]) ?? null;
  }

  /** Booking is the write that must not happen twice: the idempotency key is the work order and slot. */
  async bookVisit(woId: string, techId: string, slot: string): Promise<{ confirmation: string; duplicate: boolean }> {
    const key = `${woId}:${techId}:${slot}`;
    const existing = this.bookings.get(key);
    if (existing) return { confirmation: existing, duplicate: true };

    // A realistic upstream: the first attempt fails with a 500 that the vendor already committed.
    if (this.ctx.config.faultProfile !== "none" && this.ctx.rng.next() < 0.35) {
      throw new ToolError("ERP returned 500 while creating the work order", true);
    }
    const confirmation = `WO-${woId}-${techId}`;
    this.bookings.set(key, confirmation);
    return { confirmation, duplicate: false };
  }

  async notifyStore(woId: string, channel: string, body: string): Promise<{ sent: boolean; duplicate: boolean }> {
    const key = `${woId}:${channel}`;
    const seen = this.notifications.get(key);
    if (seen !== undefined) {
      this.notifications.set(key, seen + 1);
      return { sent: true, duplicate: true };
    }
    if (this.ctx.config.faultProfile === "hostile" && this.ctx.rng.next() < 0.2) {
      throw new ToolError("notification provider unavailable", true);
    }
    this.notifications.set(key, 1);
    return { sent: body.length > 0, duplicate: false };
  }

  async writeErp(woId: string, payload: string): Promise<{ written: boolean; duplicate: boolean }> {
    const existing = this.erpWrites.get(woId);
    if (existing !== undefined) return { written: true, duplicate: true };
    await this.simulateLatency();
    this.erpWrites.set(woId, payload);
    return { written: true, duplicate: false };
  }

  /** Test and audit surface: how many side effects actually landed. */
  snapshot(): { bookings: number; notifications: number; erpWrites: number } {
    return { bookings: this.bookings.size, notifications: this.notifications.size, erpWrites: this.erpWrites.size };
  }
}

/**
 * Extraction runs in two passes: specific words first, then words that are only meaningful when
 * nothing specific matched ("alarm", "light", "water"). This is why "cooler temperature alarm"
 * is a cooler and "gate alarm panel fault light" is a gate.
 */
export function classifyKeywords(text: string): string | null {
  const t = text.toLowerCase();
  const strong: [string, string[]][] = [
    ["cooler", ["cooler", "cold room", "walk-in", "walk in", "chiller"]],
    ["freezer", ["freezer", "blast freezer"]],
    ["hvac", ["hvac", "air conditioning", "aircon", "air con", "airflow", "short cycling", "heating"]],
    ["plumbing", ["plumbing", "sink", "riser", "backing up", "hot water"]],
    ["electrical", ["electrical", "distribution board", "socket", "sparking", "tripping", "tripped", "burning smell"]],
    ["dock", ["dock", "leveller", "leveler", "loading plate"]],
    ["lighting", ["lighting"]],
    ["gate_alarm", ["gate", "arming", "disarm"]],
  ];
  const weak: [string, string[]][] = [
    ["lighting", ["lights", "light"]],
    ["gate_alarm", ["alarm", "panel"]],
    ["plumbing", ["water", "leak"]],
  ];
  for (const table of [strong, weak]) {
    for (const [category, words] of table) {
      if (words.some((w) => t.includes(w))) return category;
    }
  }
  return null;
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  return {
    retries: 3,
    backoffMs: 0,
    toolTimeoutMs: 5000,
    faultProfile: "realistic",
    seed: 20261223,
    approvalThresholdPriority: "P1",
    budgetPerRun: 40,
    ...overrides,
  };
}

export type { WorkItem };
