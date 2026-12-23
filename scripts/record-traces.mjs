// Records three real runs for the demo page: a clean autonomous run, one that stops for approval,
// and one under injected faults that needs retries. Nothing here is mocked: it calls the same runtime.
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { loadJson, loadWorld } from "../dist/eval.js";
import { executeWorkItem } from "../dist/agent.js";
import { decide, diffDecision } from "../dist/playbook.js";
import { loadConfig } from "../dist/world.js";

const world = loadWorld();
const published = loadJson("playbooks/published.json");
const v1 = loadJson("playbooks/v1.json");
const items = loadJson("data/work_items.json").items;

const picks = [
  { id: "WO-10500", label: "Clean autonomous run", config: loadConfig({ faultProfile: "none" }) },
  { id: "WO-10504", label: "Stops for supervisor approval", config: loadConfig({ faultProfile: "none" }) },
  { id: "WO-10500", label: "Under injected faults (retries)", config: loadConfig({ faultProfile: "hostile", seed: 0 }), wantRetries: true },
];

rmSync("results/logs", { recursive: true, force: true });
mkdirSync("results", { recursive: true });

const traces = [];
for (const pick of picks) {
  const item = items.find((i) => i.id === pick.id);
  const store = world.stores.find((s) => s.id === item.store);
  let run = await executeWorkItem(item, { world, playbook: published, config: pick.config, stateDir: "results" });
  if (pick.wantRetries) {
    // Find a seed that actually exercises the retry path, so the recorded trace shows one.
    for (let seed = 1; seed <= 60 && run.retries === 0; seed++) {
      pick.config = { ...pick.config, seed };
      run = await executeWorkItem(item, { world, playbook: published, config: pick.config, stateDir: "results" });
    }
  }
  traces.push({
    label: pick.label,
    woId: item.id,
    text: item.text,
    store: item.store,
    faultProfile: pick.config.faultProfile,
    status: run.status,
    toolCalls: run.toolCalls,
    retries: run.retries,
    duplicatesBlocked: run.duplicatesBlocked,
    durationMs: run.durationMs,
    pendingApproval: run.pendingApproval,
    v1: decide(item, store, v1),
    v2: decide(item, store, published),
    sop: item.sop,
    sopDiffV2: diffDecision(decide(item, store, published), item.sop),
    steps: run.steps,
  });
}

writeFileSync("results/traces.json", JSON.stringify({ recorded_at: new Date().toISOString(), traces }, null, 1));
for (const t of traces) console.log(`${t.woId} ${t.status.padEnd(20)} calls=${t.toolCalls} retries=${t.retries} ${t.label}`);
