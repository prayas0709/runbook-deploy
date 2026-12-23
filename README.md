# Runbook deploy

A deployment harness for an agent that runs operational work end to end: a versioned playbook of rules, a correction loop where the operations team's fixes become rules, a regression gate that refuses to publish a version which breaks work the customer already signed off, and a measurement of the number that actually matters — how often the agent takes a wrong action while looking successful.

This is a reference deployment of a field-services work order agent, built to the shape a deployment engineer works in: get the agent through a customer's real workflow, write down what the workflow actually requires, and keep the corrections.

## The problem this is shaped around

A customer's SOP document is not the workflow. The written rules cover the easy cases; the rest lives with the coordinators. In this repo the written playbook gets **30% of decisions right and takes a wrong action autonomously on 10 of 20 work orders**. After five corrections from the operations team — each one naming the work orders that exposed it — the same engine gets **100% of decisions right, with zero wrong-but-confident actions**, and still passes all 20 past work orders the customer had already approved.

The loop that produces that is the product:

```
score the queue  →  capture corrections  →  gate on past work  →  publish a new version
```

## What runs

```
src/agent.ts      the workflow: look up store → find asset → find technician → book → notify → write ERP,
                  with retries, a tool-call budget, idempotency keys, checkpoints and a JSONL log per run
src/playbook.ts   the rule engine: two stages, so a correction that raises a priority re-derives the visit window
src/world.ts      the customer's systems, simulated: an ERP, a scheduler and a messaging provider that can be
                  slow, fail or return nothing, driven by a seeded fault generator
src/eval.ts       scoring, corrections, the regression gate
src/cli.ts        eval · patch · run · trace
data/             6 stores, 19 assets, 8 technicians, 40 work orders, 20 past work orders, 5 corrections
playbooks/        v1 (written SOP only) and the published version, each with a changelog
```

A run is a sequence of tool calls, each logged with an attempt number:

```
WO-10500  S214  "Our walk-in cooler is down again, it's 12 degrees in there"
published v2 -> P1 cooler route=facilities window=weekday_only approval=false
  ok      lookup_store     erp.lookupStore
  ok      find_asset       erp.findAsset
  ok      find_technician  scheduling.findTechnician
  retry   book_visit       erp.bookVisit        ERP returned 500 while creating the work order
  ok      book_visit       erp.bookVisit
  ok      notify_store     messaging.notifyStore
  ok      write_erp        erp.write
status=autonomous toolCalls=7 retries=1 duplicatesBlocked=0
```

## Run it

```bash
npm install
npm test                     # 21 tests: retries, idempotency, resume, the gate, determinism
npm run eval                 # score v1 and the corrected playbook on dev and held-out halves
npm run patch                # apply corrections, gate on past work, publish v2
npm run run -- WO-10504      # one work order end to end, with the trace
npm run trace                # the stored JSONL log of the last run
npm run demo                 # build the static page into docs/
```

Node 22 or newer. No API key, no model, no network. `npm run eval` takes about a second.

## Measured

From the committed run in `results/eval.json` (Node 22.23.5, fault profile `realistic`). The queue is split: the first 20 work orders are the dev half the corrections were written from, the last 20 are held out and the corrections never saw them.

| Playbook | Items | Decisions right | Autonomous and right | Wrong but acted | Stopped for approval | Duplicate side effects |
| --- | --- | --- | --- | --- | --- | --- |
| v1, dev half | 20 | 30% | 20% | **10** | 0 | 0 |
| v1, held out | 20 | 35% | 25% | **9** | 0 | 0 |
| v2, dev half | 20 | 100% | 55% | **0** | 3 | 0 |
| v2, held out | 20 | 100% | 60% | **0** | 2 | 0 |

- Regression gate: **20/20** past work orders re-checked, gate passed, v2 published with a changelog naming all five corrections.
- Of the work orders where autonomy was allowed, **66.7%** completed with no human at all on the held-out half. The rest are P1 jobs on a premium contract that stop for a supervisor before the ERP write, by design.
- Retries fire under the realistic fault profile (28 across the queue) and **no duplicate side effect was created** in any configuration.
- 21 tests, all passing: retry recovery, non-retryable stop, tool budget, approval gate, clarification, idempotent booking, idempotent notification, resume from a completed checkpoint, resume from a partial checkpoint, gate refusal, correction provenance, determinism, fault profiles.

**What these numbers do and do not prove.** The customer's systems are simulated, the 40 work orders are synthetic, and the SOP ground truth and the corrections were written by the same person. So the 30% → 100% jump proves that the loop works and that clause-level rules generalise to items the corrections never saw. It does not prove the rules are right for a real customer. A real deployment replaces `scripts/gen-world.mjs` with the customer's own replay of past work, and that is the number to trust.

## Production behaviour, and where it is exercised

| Behaviour | Where | Test |
| --- | --- | --- |
| Retries with attempt logging | `src/agent.ts` `call()` | retry recovery, non-retryable stop |
| Tool-call budget per run | same | budget exhaustion |
| Idempotency keys on every write | `src/world.ts` | duplicate booking, duplicate notification |
| Checkpoint and resume | `src/agent.ts` | resume from completed and partial checkpoints |
| Structured logs | `results/logs/<runId>.jsonl`, one line per attempt | `npm run trace` |
| Approval gate before a side effect | `src/agent.ts` | premium P1 stops with nothing written |
| Clarification instead of a guess | asset or technician missing | clarification test |
| Versioned policy with provenance | `playbooks/*.json` | correction provenance test |
| Regression gate before publish | `src/eval.ts` `gate()` | gate refusal on v1 |
| CI | `.github/workflows/ci.yml` | tests, eval, gate on every push |

Config surface, all in one object (`src/world.ts` `loadConfig`, overridable from the CLI):

```bash
npm run eval -- --faults hostile --seed 4242   # fault profile: none | realistic | hostile
```
`retries`, `backoffMs`, `budgetPerRun`, `toolTimeoutMs`, `approvalThresholdPriority` and `seed` are all fields on that object.

## Limits

- **The systems are simulated.** No ERP, CRM or messaging provider is called. `src/world.ts` is the seam where a real integration goes.
- **The queue is synthetic.** 40 work orders written to look like a facilities desk's inbox. They are plausible, not real customer data.
- **The SOP and the corrections share an author.** See above: this measures the loop and generalisation, not real-world accuracy.
- **No model is called anywhere.** The policy is deterministic rules on purpose: a deployment harness has to be auditable and reproducible before a model is trusted with it. A model planner would plug in where `decide()` is called, and none of the numbers here involve one.
- **Latency is simulated.** Faults are seeded and deterministic; the timings in traces are local, not network.
- **Two rule stages only.** Priority, route and approval settle first, then the visit window. A workflow needing deeper forward chaining would want a real rules engine.

## Licence

MIT.
