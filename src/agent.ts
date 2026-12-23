import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import type { Config, Decision, Playbook, RunResult, StepRecord, WorkItem } from "./types.js";
import { decide } from "./playbook.js";
import { Rng, Systems, ToolError, type World } from "./world.js";

export interface RunOptions {
  world: World;
  playbook: Playbook;
  config: Config;
  /** Where checkpoints and logs go. Pass null to keep everything in memory (tests). */
  stateDir?: string | null;
  resume?: boolean;
}

interface Checkpoint {
  woId: string;
  runId: string;
  completed: string[];
  decision: Decision;
  booking: { confirmation: string; techId: string; slot: string } | null;
  notified: boolean;
  erpWritten: boolean;
}

const now = () => new Date().toISOString();

export async function executeWorkItem(item: WorkItem, opts: RunOptions): Promise<RunResult> {
  const { world, playbook, config } = opts;
  const runId = randomUUID();
  const steps: StepRecord[] = [];
  let toolCalls = 0;
  let retries = 0;
  let duplicatesBlocked = 0;
  const clarifications: string[] = [];
  const started = Date.now();

  const rng = new Rng(config.seed + item.id.length);
  const systems = new Systems(world, {
    config,
    rng,
    onAttempt: () => {},
  });

  const checkpointPath = opts.stateDir ? `${opts.stateDir}/checkpoints/${item.id}.json` : null;
  let cp: Checkpoint | null = null;
  if (opts.resume && checkpointPath && existsSync(checkpointPath)) {
    cp = JSON.parse(readFileSync(checkpointPath, "utf8")) as Checkpoint;
  }
  const completed = new Set<string>(cp?.completed ?? []);

  const log = (s: Omit<StepRecord, "ts" | "runId" | "woId">) => {
    steps.push({ ts: now(), runId, woId: item.id, ...s });
  };

  const persist = () => {
    if (!checkpointPath || !cp) return;
    mkdirSync(`${opts.stateDir}/checkpoints`, { recursive: true });
    writeFileSync(checkpointPath, JSON.stringify(cp, null, 1));
  };

  /** Every tool call goes through here: retries with backoff, a call budget, and a log line per attempt. */
  const call = async <T>(step: string, tool: string, fn: () => Promise<T>): Promise<T> => {
    let attempt = 0;
    for (;;) {
      attempt += 1;
      toolCalls += 1;
      if (toolCalls > config.budgetPerRun) {
        log({ step, tool, attempt, status: "blocked", detail: `budget of ${config.budgetPerRun} tool calls exhausted`, ms: 0 });
        throw new ToolError("tool budget exhausted", false);
      }
      const t0 = Date.now();
      try {
        const value = await fn();
        log({ step, tool, attempt, status: "ok", ms: Date.now() - t0 });
        return value;
      } catch (err) {
        const e = err as ToolError;
        const canRetry = e.retryable !== false && attempt < config.retries;
        log({ step, tool, attempt, status: canRetry ? "retry" : "error", detail: e.message, ms: Date.now() - t0 });
        if (!canRetry) throw e;
        retries += 1;
        if (config.backoffMs > 0) await new Promise((r) => setTimeout(r, config.backoffMs * attempt));
      }
    }
  };

  const finish = (status: RunResult["status"], extra: Partial<RunResult> = {}): RunResult => {
    const result: RunResult = {
      runId,
      woId: item.id,
      status,
      decision: cp?.decision ?? null,
      steps,
      toolCalls,
      retries,
      duplicatesBlocked,
      durationMs: Date.now() - started,
      pendingApproval: null,
      clarifications,
      error: null,
      ...extra,
    };
    if (opts.stateDir) {
      mkdirSync(`${opts.stateDir}/logs`, { recursive: true });
      writeFileSync(`${opts.stateDir}/logs/${runId}.jsonl`, steps.map((s) => JSON.stringify(s)).join("\n") + "\n");
      if (status === "autonomous" && checkpointPath && existsSync(checkpointPath)) {
        // A completed run clears its checkpoint so a resume cannot replay side effects.
        writeFileSync(checkpointPath, JSON.stringify({ ...cp, completed: [...completed, "done"] }, null, 1));
      }
    }
    return result;
  };

  try {
    if (!completed.has("lookup_store")) {
      await call("lookup_store", "erp.lookupStore", () => systems.lookupStore(item.store));
      completed.add("lookup_store");
    }
    const store = world.stores.find((s) => s.id === item.store)!;

    const decision = decide(item, store, playbook);
    cp = cp ?? { woId: item.id, runId, completed: [...completed], decision, booking: null, notified: false, erpWritten: false };
    cp.decision = decision;
    cp.completed = [...completed];
    persist();

    if (decision.category === "unclassified") {
      clarifications.push("no category matched the request text");
      log({ step: "classify", attempt: 1, status: "blocked", detail: "unclassified request", ms: 0 });
      return finish("needs_clarification");
    }

    if (!completed.has("find_asset")) {
      const asset = await call("find_asset", "erp.findAsset", () => systems.findAsset(item.store, decision.category));
      if (!asset) {
        clarifications.push(`no ${decision.category} asset on record at ${item.store}`);
        log({ step: "find_asset", attempt: 1, status: "blocked", detail: "asset not on record", ms: 0 });
        return finish("needs_clarification");
      }
      completed.add("find_asset");
      persist();
    }

    if (!completed.has("find_technician")) {
      const tech = await call("find_technician", "scheduling.findTechnician", () =>
        systems.findTechnician(item.store, decision.category, decision.visitWindow),
      );
      if (!tech) {
        clarifications.push(`no ${decision.category} technician covers ${store.region}`);
        log({ step: "find_technician", attempt: 1, status: "blocked", detail: "no technician in zone", ms: 0 });
        return finish("needs_clarification");
      }
      completed.add("find_technician");
      cp.booking = { confirmation: "", techId: tech.id, slot: decision.visitWindow };
      persist();
    }

    if (cp.booking && !completed.has("book_visit")) {
      const { confirmation, duplicate } = await call("book_visit", "erp.bookVisit", () =>
        systems.bookVisit(item.id, cp!.booking!.techId, cp!.booking!.slot),
      );
      if (duplicate) duplicatesBlocked += 1;
      cp.booking.confirmation = confirmation;
      completed.add("book_visit");
      persist();
    }

    if (!completed.has("notify_store")) {
      const { duplicate } = await call("notify_store", "messaging.notifyStore", () =>
        systems.notifyStore(item.id, item.channel, `Work order for ${store.name}: ${decision.priority} ${decision.category}, ${decision.visitWindow}`),
      );
      if (duplicate) duplicatesBlocked += 1;
      cp.notified = true;
      completed.add("notify_store");
      persist();
    }

    // The one write that needs a human when the playbook says so. It stops before acting, not after.
    if (decision.needsApproval && !completed.has("write_erp")) {
      log({ step: "write_erp", tool: "erp.write", attempt: 1, status: "blocked", detail: "approval required by playbook", ms: 0 });
      return finish("needs_approval", {
        pendingApproval: {
          action: `write work order ${item.id} to ERP as ${decision.priority} ${decision.route}`,
          reason: `${decision.priority} on a ${store.contract} contract requires supervisor approval`,
        },
      });
    }

    if (!completed.has("write_erp")) {
      const { duplicate } = await call("write_erp", "erp.write", () =>
        systems.writeErp(item.id, `${decision.priority}/${decision.route}/${decision.visitWindow}`),
      );
      if (duplicate) duplicatesBlocked += 1;
      completed.add("write_erp");
      cp.erpWritten = true;
      persist();
    }

    return finish("autonomous");
  } catch (err) {
    const e = err as Error;
    log({ step: "run", attempt: 1, status: "error", detail: e.message, ms: 0 });
    return finish("failed", { error: e.message });
  }
}
