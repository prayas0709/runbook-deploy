import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import type { Correction, Playbook, WorkItem } from "./types.js";
import { applyCorrections, gate, loadJson, loadWorld, scorePlaybook, writeResults, defaultConfig } from "./eval.js";
import { executeWorkItem } from "./agent.js";
import { decide, diffDecision } from "./playbook.js";
import { loadConfig } from "./world.js";

const argv = process.argv.slice(2);
const cmd = argv[0] ?? "help";
const flag = (name: string, fallback?: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};

const world = loadWorld();
const config = loadConfig({
  faultProfile: (flag("faults", "realistic") as "none" | "realistic" | "hostile") ?? "realistic",
  seed: Number(flag("seed", "20261223")),
});
const items = loadJson<{ items: WorkItem[] }>("data/work_items.json").items;
const pastWork = loadJson<{ items: WorkItem[] }>("data/past_work.json").items;
const v1 = loadJson<Playbook>("playbooks/v1.json");
const corrections = loadJson<Correction[]>("data/corrections.json");

const split = { dev: items.slice(0, 20), heldOut: items.slice(20) };

async function cmdEval() {
  const v1Dev = await scorePlaybook(split.dev, world, v1, config);
  const v1Held = await scorePlaybook(split.heldOut, world, v1, config);
  const v2 = applyCorrections(v1, corrections);
  const v2Dev = await scorePlaybook(split.dev, world, v2, config);
  const v2Held = await scorePlaybook(split.heldOut, world, v2, config);
  const g = await gate(v2, pastWork, world, config);

  const payload = {
    run_at: new Date().toISOString(),
    node: process.version,
    config,
    fault_profile: config.faultProfile,
    seed: config.seed,
    playbook_v1: { dev: v1Dev.metrics, held_out: v1Held.metrics },
    playbook_v2: { dev: v2Dev.metrics, held_out: v2Held.metrics },
    regression_suite: { items: g.suite.metrics.items, passed: g.suite.metrics.decision_match, gate_passed: g.passed },
    corrections: corrections.map((c) => ({ id: c.id, author: c.author, role: c.role, note: c.note, items: c.workItemIds })),
    held_out_failures_v1: v1Held.items.filter((i) => !i.decisionMatch).map((i) => ({ id: i.id, text: i.text, mismatches: i.mismatches })),
    held_out_failures_v2: v2Held.items.filter((i) => !i.decisionMatch).map((i) => ({ id: i.id, text: i.text, mismatches: i.mismatches })),
  };
  writeResults(payload, "eval.json");

  const pct = (m: { autonomous_correct_pct: number; decision_pct: number; autonomous_wrong: number }) =>
    `${m.autonomous_correct_pct}% autonomous-correct, ${m.decision_pct}% decisions right, ${m.autonomous_wrong} wrong-but-acted`;
  console.log(`v1  dev ${pct(v1Dev.metrics)}`);
  console.log(`v1  held-out ${pct(v1Held.metrics)}`);
  console.log(`v2  dev ${pct(v2Dev.metrics)}`);
  console.log(`v2  held-out ${pct(v2Held.metrics)}`);
  console.log(`regression suite: ${g.suite.metrics.decision_match}/${g.suite.metrics.items}, gate ${g.passed ? "PASSED" : "REFUSED"}`);
  for (const [label, card] of [["v2 dev", v2Dev], ["regression suite", g.suite]] as const) {
    const bad = card.items.filter((i) => !i.decisionMatch);
    if (bad.length) {
      console.log(`${label} failures:`);
      for (const f of bad) console.log(`  ${f.id} ${f.text} -> ${f.mismatches.join("; ")}`);
    }
  }
  if (v2Held.items.some((i) => !i.decisionMatch)) {
    console.log("held-out failures under v2:");
    for (const f of v2Held.items.filter((i) => !i.decisionMatch)) console.log(`  ${f.id} ${f.text} -> ${f.mismatches.join("; ")}`);
  }
}

async function cmdPatch() {
  const v2 = applyCorrections(v1, corrections);
  const g = await gate(v2, pastWork, world, config);
  if (!g.passed) {
    console.error(`gate refused: ${g.suite.metrics.decision_match}/${g.suite.metrics.items} past-work items correct`);
    process.exit(1);
  }
  const published: Playbook = { ...v2, publishedAt: new Date().toISOString() };
  mkdirSync("playbooks", { recursive: true });
  writeFileSync("playbooks/v2.json", JSON.stringify(v2, null, 1));
  writeFileSync("playbooks/published.json", JSON.stringify(published, null, 1));
  writeResults({ published_at: published.publishedAt, version: published.version, gate: g.suite.metrics, changelog: published.changelog }, "publish.json");
  console.log(`published v${published.version} at ${published.publishedAt} after ${g.suite.metrics.decision_match}/${g.suite.metrics.items} past-work checks`);
}

async function cmdRun() {
  const woId = argv[1];
  const item = items.find((i) => i.id === woId);
  if (!item) {
    console.error(`no work item ${woId}. Known ids: ${items.slice(0, 3).map((i) => i.id).join(", ")} ...`);
    process.exit(1);
  }
  const published = existsSync("playbooks/published.json") ? loadJson<Playbook>("playbooks/published.json") : v1;
  const store = world.stores.find((s) => s.id === item.store)!;
  const decision = decide(item, store, published);
  const diffs = diffDecision(decision, item.sop);
  const run = await executeWorkItem(item, { world, playbook: published, config, stateDir: "results" });
  console.log(`${item.id}  ${item.store}  "${item.text}"`);
  console.log(`playbook v${published.version} -> ${decision.priority} ${decision.category} route=${decision.route} window=${decision.visitWindow} approval=${decision.needsApproval}`);
  console.log(`sop agrees: ${diffs.length === 0 ? "yes" : diffs.join("; ")}`);
  console.log(`status=${run.status} toolCalls=${run.toolCalls} retries=${run.retries} duplicatesBlocked=${run.duplicatesBlocked} ${run.durationMs}ms`);
  for (const s of run.steps) console.log(`  ${s.status.padEnd(7)} ${s.step.padEnd(16)} ${s.tool ?? ""} ${s.detail ?? ""}`);
  if (run.pendingApproval) console.log(`  pending approval: ${run.pendingApproval.action} (${run.pendingApproval.reason})`);
}

function cmdTrace() {
  const runId = argv[1];
  const dir = "results/logs";
  if (!existsSync(dir)) {
    console.error("no logs yet, run `npm run run -- WO-10500` first");
    process.exit(1);
  }
  const file = runId ? `${dir}/${runId}.jsonl` : `${dir}/${readdirSync(dir).sort().pop()}`;
  const lines = readFileSync(file, "utf8").trim().split("\n");
  console.log(file);
  for (const line of lines) {
    const s = JSON.parse(line);
    console.log(`${s.ts} ${s.status.padEnd(7)} ${s.step.padEnd(16)} attempt=${s.attempt} ${s.ms}ms ${s.detail ?? ""}`);
  }
}

async function main() {
  switch (cmd) {
    case "eval":
      await cmdEval();
      break;
    case "patch":
      await cmdPatch();
      break;
    case "run":
      await cmdRun();
      break;
    case "trace":
      cmdTrace();
      break;
    default:
      console.log(`commands:
  eval    score the playbook on the work queue, apply corrections, score again, run the gate
  patch   apply corrections, gate on past work, publish the new playbook version
  run     run one work item end to end with a trace  (npm run run -- WO-10500)
  trace   print a stored trace                       (npm run trace -- <runId>)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
