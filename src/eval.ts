// The deployment loop: score a playbook against the customer's SOP, apply the team's corrections,
// gate the new version on the past-work regression suite, and publish only if the gate passes.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import type { Config, Correction, Playbook, WorkItem } from "./types.js";
import { decide, diffDecision } from "./playbook.js";
import { executeWorkItem } from "./agent.js";
import { loadConfig, type World } from "./world.js";

export interface ScoredItem {
  id: string;
  store: string;
  text: string;
  decisionMatch: boolean;
  mismatches: string[];
  status: string;
  correctOutcome: boolean;
  autonomous: boolean;
}

export interface Scorecard {
  playbookVersion: number;
  items: ScoredItem[];
  metrics: {
    items: number;
    decision_match: number;
    decision_pct: number;
    autonomous_correct: number;
    autonomous_correct_pct: number;
    autonomous_wrong: number;
    escalated_correctly: number;
    failed: number;
    needs_clarification: number;
    retries: number;
    tool_calls: number;
    duplicate_side_effects: number;
    approval_gated: number;
    autonomous_rate_where_allowed: number;
  };
}

export function loadJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function applyCorrections(base: Playbook, corrections: Correction[]): Playbook {
  const rules = [...base.rules];
  const changelog = [...base.changelog];
  const ids: string[] = [];
  for (const c of corrections) {
    for (const rule of c.addRules) {
      const existing = rules.findIndex((r) => r.id === rule.id);
      if (existing >= 0) rules[existing] = rule;
      else rules.push(rule);
    }
    ids.push(c.id);
  }
  const version = base.version + 1;
  changelog.push({
    version,
    at: new Date().toISOString(),
    summary: `${corrections.length} corrections from the operations team applied: ${ids.join(", ")}.`,
    correctionIds: ids,
  });
  return { version, publishedAt: null, changelog, rules };
}

export async function scorePlaybook(
  items: WorkItem[],
  world: World,
  playbook: Playbook,
  config: Config,
): Promise<Scorecard> {
  const scored: ScoredItem[] = [];
  let retries = 0;
  let toolCalls = 0;
  let duplicateSideEffects = 0;

  for (const item of items) {
    const store = world.stores.find((s) => s.id === item.store)!;
    const decision = decide(item, store, playbook);
    const mismatches = diffDecision(decision, item.sop);
    const run = await executeWorkItem(item, { world, playbook, config, stateDir: null });
    retries += run.retries;
    toolCalls += run.toolCalls;
    duplicateSideEffects += run.duplicatesBlocked;
    scored.push({
      id: item.id,
      store: item.store,
      text: item.text,
      decisionMatch: mismatches.length === 0,
      mismatches,
      status: run.status,
      autonomous: run.status === "autonomous",
      correctOutcome: mismatches.length === 0,
    });
  }

  const count = (fn: (s: ScoredItem) => boolean) => scored.filter(fn).length;
  return {
    playbookVersion: playbook.version,
    items: scored,
    metrics: {
      items: scored.length,
      decision_match: count((s) => s.decisionMatch),
      decision_pct: Math.round((count((s) => s.decisionMatch) / scored.length) * 1000) / 10,
      autonomous_correct: count((s) => s.autonomous && s.decisionMatch),
      autonomous_correct_pct: Math.round((count((s) => s.autonomous && s.decisionMatch) / scored.length) * 1000) / 10,
      autonomous_wrong: count((s) => s.autonomous && !s.decisionMatch),
      escalated_correctly: count((s) => !s.autonomous && s.decisionMatch && s.status !== "failed"),
      failed: count((s) => s.status === "failed"),
      needs_clarification: count((s) => s.status === "needs_clarification"),
      retries,
      tool_calls: toolCalls,
      duplicate_side_effects: duplicateSideEffects,
      approval_gated: scored.filter((s) => s.status === "needs_approval").length,
      autonomous_rate_where_allowed:
        Math.round(
          (count((s) => s.autonomous && s.decisionMatch) /
            Math.max(1, scored.length - scored.filter((s) => s.status === "needs_approval").length)) * 1000,
        ) / 10,
    },
  };
}

/** The publish gate: a new version ships only if every past work item still comes out right. */
export async function gate(playbook: Playbook, pastWork: WorkItem[], world: World, config: Config) {
  const suite = await scorePlaybook(pastWork, world, playbook, config);
  const passed = suite.metrics.decision_match === suite.metrics.items && suite.metrics.failed === 0;
  return { suite, passed };
}

export function writeResults(payload: unknown, name: string) {
  mkdirSync("results", { recursive: true });
  writeFileSync(`results/${name}`, JSON.stringify(payload, null, 1));
}

export function loadWorld(): World {
  return {
    stores: loadJson<{ stores: World["stores"] }>("data/stores.json").stores,
    assets: loadJson<{ assets: World["assets"] }>("data/assets.json").assets,
    techs: loadJson<{ techs: World["techs"] }>("data/techs.json").techs,
  };
}

export const defaultConfig = (): Config => loadConfig();
