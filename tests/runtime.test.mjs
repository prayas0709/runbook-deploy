import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { classifyKeywords, loadConfig, Systems, Rng } = require("../dist/world.js");
const { decide, diffDecision } = require("../dist/playbook.js");
const { executeWorkItem } = require("../dist/agent.js");
const { applyCorrections, gate, scorePlaybook } = require("../dist/eval.js");

const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const world = {
  stores: read("data/stores.json").stores,
  assets: read("data/assets.json").assets,
  techs: read("data/techs.json").techs,
};
const items = read("data/work_items.json").items;
const pastWork = read("data/past_work.json").items;
const v1 = read("playbooks/v1.json");
const corrections = read("data/corrections.json");
const v2 = applyCorrections(v1, corrections);
const store = (id) => world.stores.find((s) => s.id === id);
const item = (id) => items.find((i) => i.id === id);

test("extraction: specific words beat ambiguous ones", () => {
  assert.equal(classifyKeywords("Cooler temperature alarm on the wall panel"), "cooler");
  assert.equal(classifyKeywords("Gate alarm panel showing a fault light"), "gate_alarm");
  assert.equal(classifyKeywords("Lights out in aisle 4"), "lighting");
  assert.equal(classifyKeywords("aircon unit leaking water onto the shop floor"), "hvac");
  assert.equal(classifyKeywords("dock plate hydraulic leak"), "dock");
  assert.equal(classifyKeywords("something smells odd"), null);
});

test("world data: the queue and the regression set are the sizes the README claims", () => {
  assert.equal(items.length, 40);
  assert.equal(pastWork.length, 20);
  assert.equal(world.stores.length, 6);
  for (const i of items) assert.ok(i.sop && i.sop.category, `${i.id} has a SOP outcome`);
});

test("playbook v1: written SOP only, so gate alarms route to facilities", () => {
  const d = decide(item("WO-10502"), store("S214"), v1);
  assert.equal(d.category, "gate_alarm");
  assert.equal(d.route, "facilities");
  assert.equal(d.priority, "P3");
});

test("playbook v2: corrections override the generic rules", () => {
  const d = decide(item("WO-10502"), store("S214"), v2);
  assert.equal(d.route, "security", "C-101 routes gate alarms to security");
  assert.equal(d.visitWindow, "weekday_only", "C-102 blocks weekend visits at S214");
});

test("stage order: a correction that raises priority also re-derives the visit window", () => {
  const d = decide(item("WO-10527"), store("S620"), v2);
  assert.equal(d.priority, "P1", "C-104 raises electrical on the security contract");
  assert.equal(d.route, "security");
  assert.equal(d.visitWindow, "same_day", "the window follows the corrected priority");
});

test("playbook v2 matches the customer SOP on the whole queue", async () => {
  const card = await scorePlaybook(items, world, v2, loadConfig());
  assert.equal(card.metrics.decision_match, card.metrics.items, JSON.stringify(card.items.filter((i) => !i.decisionMatch)));
  assert.equal(card.metrics.autonomous_wrong, 0);
});

test("playbook v1 is worse and acts wrongly on a large share of the queue", async () => {
  const card = await scorePlaybook(items, world, v1, loadConfig());
  assert.ok(card.metrics.autonomous_wrong > 5, "v1 takes wrong actions autonomously");
  assert.ok(card.metrics.decision_pct < 50);
});

test("retries: a flaky booking succeeds within the retry budget", async () => {
  const cfg = loadConfig({ faultProfile: "hostile", retries: 4, seed: 7 });
  const run = await executeWorkItem(item("WO-10500"), { world, playbook: v2, config: cfg, stateDir: null });
  assert.equal(run.status, "autonomous", JSON.stringify(run.steps.filter((s) => s.status === "error")));
  assert.ok(run.retries >= 1, "at least one retry was logged");
});

test("retries: a non-retryable failure stops and reports instead of looping", async () => {
  const badWorld = { ...world, stores: [] };
  const run = await executeWorkItem(item("WO-10500"), { world: badWorld, playbook: v2, config: loadConfig(), stateDir: null });
  assert.equal(run.status, "failed");
  assert.ok(run.error && run.error.includes("not found"));
  assert.equal(run.retries, 0);
});

test("budget: a run cannot exceed its tool-call budget", async () => {
  const cfg = loadConfig({ budgetPerRun: 1, faultProfile: "hostile" });
  const run = await executeWorkItem(item("WO-10500"), { world, playbook: v2, config: cfg, stateDir: null });
  assert.notEqual(run.status, "autonomous");
  assert.ok(run.steps.some((s) => s.detail && s.detail.includes("budget")));
});

test("approval gate: a premium P1 stops before the ERP write", async () => {
  const run = await executeWorkItem(item("WO-10504"), { world, playbook: v2, config: loadConfig(), stateDir: null });
  assert.equal(run.status, "needs_approval");
  assert.ok(run.pendingApproval);
  assert.equal(run.steps.some((s) => s.step === "write_erp" && s.status === "ok"), false, "nothing was written");
});

test("clarification: a request with no matching asset asks instead of booking", async () => {
  const noAssets = { ...world, assets: [] };
  const run = await executeWorkItem(item("WO-10500"), { world: noAssets, playbook: v2, config: loadConfig(), stateDir: null });
  assert.equal(run.status, "needs_clarification");
  assert.equal(run.steps.some((s) => s.step === "book_visit"), false);
});

test("idempotency: booking the same work order twice does not create a second job", async () => {
  const systems = new Systems(world, { config: loadConfig(), rng: new Rng(1), onAttempt: () => {} });
  const first = await systems.bookVisit("WO-X", "T-01", "same_day");
  const second = await systems.bookVisit("WO-X", "T-01", "same_day");
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.confirmation, first.confirmation);
  assert.equal(systems.snapshot().bookings, 1);
});

test("idempotency: notifying the same store twice is recorded once", async () => {
  const systems = new Systems(world, { config: loadConfig({ faultProfile: "none" }), rng: new Rng(1), onAttempt: () => {} });
  await systems.notifyStore("WO-Y", "phone", "booked");
  const second = await systems.notifyStore("WO-Y", "phone", "booked");
  assert.equal(second.duplicate, true);
  assert.equal(systems.snapshot().notifications, 1);
});

test("resume: a completed checkpoint replays no side effects", async () => {
  const dir = mkdtempSync(join(tmpdir(), "runbook-"));
  const cfg = loadConfig({ faultProfile: "none" });
  const first = await executeWorkItem(item("WO-10500"), { world, playbook: v2, config: cfg, stateDir: dir });
  assert.equal(first.status, "autonomous");
  const second = await executeWorkItem(item("WO-10500"), { world, playbook: v2, config: cfg, stateDir: dir, resume: true });
  assert.equal(second.status, "autonomous");
  assert.equal(second.toolCalls, 0, "nothing was called again");
  assert.equal(second.steps.filter((s) => s.status === "ok").length, 0);
});

test("resume: a partial checkpoint continues from where it stopped", async () => {
  const dir = mkdtempSync(join(tmpdir(), "runbook-"));
  mkdirSync(join(dir, "checkpoints"), { recursive: true });
  const target = item("WO-10500");
  writeFileSync(
    join(dir, "checkpoints", `${target.id}.json`),
    JSON.stringify({
      woId: target.id,
      runId: "seed",
      completed: ["lookup_store", "find_asset", "find_technician"],
      decision: decide(target, store(target.store), v2),
      booking: { confirmation: "", techId: "T-01", slot: "weekday_only" },
      notified: false,
      erpWritten: false,
    }),
  );
  const run = await executeWorkItem(target, { world, playbook: v2, config: loadConfig({ faultProfile: "none" }), stateDir: dir, resume: true });
  assert.equal(run.status, "autonomous");
  assert.equal(run.steps.some((s) => s.step === "lookup_store"), false, "completed steps are skipped");
  assert.equal(run.steps.some((s) => s.step === "book_visit"), true, "unfinished steps still run");
});

test("gate: a playbook that regresses past work is refused", async () => {
  const g = await gate(v1, pastWork, world, loadConfig());
  assert.equal(g.passed, false, "v1 must not pass the regression gate");
  const g2 = await gate(v2, pastWork, world, loadConfig());
  assert.equal(g2.passed, true);
  assert.equal(g2.suite.metrics.decision_match, pastWork.length);
});

test("corrections: version bump, changelog entry and rule provenance", () => {
  assert.equal(v2.version, v1.version + 1);
  assert.equal(v2.changelog.at(-1).correctionIds.length, corrections.length);
  const gateRule = v2.rules.find((r) => r.id === "route-gate-security");
  assert.ok(gateRule);
  assert.equal(gateRule.source, "correction C-101");
});

test("determinism: the same seed produces the same decisions and statuses", async () => {
  const cfg = loadConfig({ seed: 99, faultProfile: "hostile" });
  const a = await scorePlaybook(items.slice(0, 8), world, v2, cfg);
  const b = await scorePlaybook(items.slice(0, 8), world, v2, cfg);
  assert.deepEqual(a.metrics, b.metrics);
  assert.deepEqual(a.items.map((i) => i.status), b.items.map((i) => i.status));
});

test("fault profile: hostile faults surface as retries, not as silent success", async () => {
  const calm = await scorePlaybook(items, world, v2, loadConfig({ faultProfile: "none" }));
  const hostile = await scorePlaybook(items, world, v2, loadConfig({ faultProfile: "hostile" }));
  assert.equal(calm.metrics.retries, 0);
  assert.ok(hostile.metrics.retries > 0);
  assert.equal(hostile.metrics.duplicate_side_effects, 0, "no duplicate side effects under faults");
});

test("every decision carries the rules that produced it", () => {
  const d = decide(item("WO-10504"), store("S118"), v2);
  assert.ok(d.matchedRules.length >= 2);
  assert.deepEqual(diffDecision(d, item("WO-10504").sop), []);
});
