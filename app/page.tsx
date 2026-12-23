import { readFileSync } from "node:fs";
import path from "node:path";
import Demo from "./Demo";
import type { Playbook, Store, WorkItem } from "../src/types";

export const dynamic = "force-static";

const read = <T,>(rel: string): T => JSON.parse(readFileSync(path.join(process.cwd(), rel), "utf8")) as T;

interface Metrics {
  items: number;
  decision_pct: number;
  autonomous_correct: number;
  autonomous_correct_pct: number;
  autonomous_wrong: number;
  approval_gated: number;
  autonomous_rate_where_allowed: number;
  retries: number;
  duplicate_side_effects: number;
}

export default function Page() {
  const items = read<{ items: WorkItem[] }>("data/work_items.json").items;
  const stores = read<{ stores: Store[] }>("data/stores.json").stores;
  const v1 = read<Playbook>("playbooks/v1.json");
  const published = read<Playbook>("playbooks/published.json");
  const corrections = read<{ id: string; author: string; role: string; note: string; workItemIds: string[] }[]>("data/corrections.json");
  const evalResult = read<{
    run_at: string;
    node: string;
    fault_profile: string;
    playbook_v1: { dev: Metrics; held_out: Metrics };
    playbook_v2: { dev: Metrics; held_out: Metrics };
    regression_suite: { items: number; passed: number; gate_passed: boolean };
  }>("results/eval.json");
  const traces = read<{
    recorded_at: string;
    traces: {
      label: string;
      woId: string;
      text: string;
      status: string;
      toolCalls: number;
      retries: number;
      duplicatesBlocked: number;
      faultProfile: string;
      pendingApproval: { action: string; reason: string } | null;
      steps: { ts: string; step: string; tool?: string; attempt: number; status: string; detail?: string; ms: number }[];
    }[];
  }>("results/traces.json");

  const v1Held = evalResult.playbook_v1.held_out;
  const v2Held = evalResult.playbook_v2.held_out;
  const v2Dev = evalResult.playbook_v2.dev;

  return (
    <main>
      <header className="hero">
        <div className="wrap">
          <div className="eyebrow">Deployment harness for operational agents</div>
          <h1>Runbook deploy</h1>
          <p className="lede">
            An agent that runs a field-services work order end to end, a playbook of rules it decides from, a
            correction loop where the operations team&apos;s fixes become versioned rules, and a regression gate that
            refuses to publish a version that breaks work the customer already signed off. The interesting number is
            not how often it succeeds. It is how often it takes a wrong action while looking successful.
          </p>
          <div className="stats">
            <div>
              <span className="n">{v2Held.decision_pct}%</span>
              <span className="l">of held-out work items decided exactly as the customer SOP says, after five corrections (v1: {v1Held.decision_pct}%)</span>
            </div>
            <div>
              <span className="n">{v1Held.autonomous_wrong} &rarr; {v2Held.autonomous_wrong}</span>
              <span className="l">items acted on autonomously while being wrong, before and after the corrections</span>
            </div>
            <div>
              <span className="n">
                {evalResult.regression_suite.passed}/{evalResult.regression_suite.items}
              </span>
              <span className="l">past work orders re-checked before publishing, gate {evalResult.regression_suite.gate_passed ? "passed" : "refused"}</span>
            </div>
            <div>
              <span className="n">{v2Dev.duplicate_side_effects}</span>
              <span className="l">duplicate side effects across the queue, under retries and injected faults</span>
            </div>
          </div>
          <p className="fine">
            Run {evalResult.run_at} on Node {evalResult.node.replace("v", "")}, fault profile <code>{evalResult.fault_profile}</code>. The
            customer&apos;s systems are simulated files, the queue is 40 synthetic work orders, and the SOP ground truth was
            written by the same person as the corrections. What that does and does not prove is spelled out under limits.
          </p>
        </div>
      </header>

      <Demo items={items} stores={stores} v1={v1} published={published} />

      <section className="wrap block">
        <h2>The loop this repo implements</h2>
        <div className="steps4">
          <div>
            <span className="n">1</span>
            <h3>Score</h3>
            <p>
              Run the whole queue through the agent and compare every decision with the customer&apos;s SOP. v1 is the
              playbook you get from the SOP document alone.
            </p>
          </div>
          <div>
            <span className="n">2</span>
            <h3>Capture corrections</h3>
            <p>
              {corrections.length} corrections from three people, each naming the work orders that exposed the gap and
              the rule that fixes it. They are data, not code.
            </p>
          </div>
          <div>
            <span className="n">3</span>
            <h3>Gate</h3>
            <p>
              The new version replays {evalResult.regression_suite.items} past work orders. If any of them comes out
              differently, publish is refused.
            </p>
          </div>
          <div>
            <span className="n">4</span>
            <h3>Publish</h3>
            <p>
              v{published.version} is written with a changelog that names the corrections and the person who made each
              one. The agent runs the published version from then on.
            </p>
          </div>
        </div>
      </section>

      <section className="wrap block">
        <h2>What the operations team changed</h2>
        <div className="cards">
          {corrections.map((c) => (
            <article key={c.id} className="card">
              <header>
                <span className="mono">{c.id}</span>
                <span className="who">
                  {c.author} · {c.role}
                </span>
              </header>
              <p>{c.note}</p>
              <footer>Exposed by {c.workItemIds.join(", ")}</footer>
            </article>
          ))}
        </div>
      </section>

      <section className="wrap block">
        <h2>Before and after, on the whole queue</h2>
        <table className="plain">
          <thead>
            <tr>
              <th>Playbook</th>
              <th>Items</th>
              <th>Decisions right</th>
              <th>Autonomous and right</th>
              <th>Wrong but acted</th>
              <th>Stopped for approval</th>
              <th>Retries</th>
              <th>Duplicate side effects</th>
            </tr>
          </thead>
          <tbody>
            {[
              ["v1 · dev", evalResult.playbook_v1.dev],
              ["v1 · held out", evalResult.playbook_v1.held_out],
              [`v${published.version} · dev`, evalResult.playbook_v2.dev],
              [`v${published.version} · held out`, evalResult.playbook_v2.held_out],
            ].map(([name, m]) => {
              const mm = m as Metrics;
              return (
                <tr key={name as string}>
                  <td>{name as string}</td>
                  <td className="num">{mm.items}</td>
                  <td className="num">{mm.decision_pct}%</td>
                  <td className="num">{mm.autonomous_correct_pct}%</td>
                  <td className="num danger">{mm.autonomous_wrong}</td>
                  <td className="num">{mm.approval_gated}</td>
                  <td className="num">{mm.retries}</td>
                  <td className="num">{mm.duplicate_side_effects}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="fine">
          Autonomous-and-right is lower than decisions-right because {v2Held.approval_gated} held-out items are P1 on a
          premium contract and stop for a supervisor before the ERP write. Of the items where autonomy was allowed,{" "}
          {v2Held.autonomous_rate_where_allowed}% completed without a human.
        </p>
      </section>

      <section className="wrap block">
        <h2>Recorded traces</h2>
        <p className="sub">Three real runs from the runtime, not illustrations. Every step is a log line with an attempt number.</p>
        <div className="traces">
          {traces.traces.map((t) => (
            <article key={`${t.woId}-${t.label}`} className="trace">
              <header>
                <div>
                  <span className="mono">{t.woId}</span> <span className="muted">{t.label}</span>
                </div>
                <span className={`badge ${t.status}`}>{t.status.replace("_", " ")}</span>
              </header>
              <p className="quote">&ldquo;{t.text}&rdquo;</p>
              <div className="meta">
                {t.toolCalls} tool calls · {t.retries} retries · {t.duplicatesBlocked} duplicates blocked · faults:{" "}
                {t.faultProfile}
              </div>
              <ol className="steps">
                {t.steps.map((s, i) => (
                  <li key={i} className={s.status}>
                    <span className="st">{s.status}</span>
                    <span className="mono">{s.step}</span>
                    {s.tool ? <span className="muted">{s.tool}</span> : null}
                    <span className="attempt">attempt {s.attempt}</span>
                    {s.detail ? <span className="detail">{s.detail}</span> : null}
                  </li>
                ))}
              </ol>
              {t.pendingApproval ? (
                <p className="pending">
                  Stopped before acting: {t.pendingApproval.action}. {t.pendingApproval.reason}.
                </p>
              ) : null}
            </article>
          ))}
        </div>
      </section>

      <section className="wrap block">
        <h2>Limits</h2>
        <div className="limits">
          <p>
            <strong>The customer&apos;s systems are simulated.</strong> Stores, assets, technicians, the ERP and the
            notification provider are JSON files and a class in <code>src/world.ts</code>. Nothing here talks to
            ServiceNow, Salesforce or a real inbox.
          </p>
          <p>
            <strong>The queue is synthetic.</strong> 40 work orders written to look like the requests a facilities desk
            gets. The SOP ground truth is a function in <code>scripts/gen-world.mjs</code>, and the corrections were
            written by the same person who wrote it. So the jump from {v1Held.decision_pct}% to {v2Held.decision_pct}%
            shows the loop works and that the rules generalise to items the corrections never saw. It does not show
            that the rules are right for a real customer.
          </p>
          <p>
            <strong>No model is called.</strong> The decision policy is deterministic rules on purpose, because a
            deployment harness has to be auditable and reproducible before a model goes near it. The planner interface
            is the seam a model would plug into; nothing in the recorded numbers came from a model.
          </p>
          <p>
            <strong>Retries are real, latency is not.</strong> Faults are injected from a seeded generator, and the
            retry, budget and idempotency paths are exercised. No network is involved, so the timings in the traces are
            local.
          </p>
        </div>
      </section>

      <footer className="wrap">
        <p>
          Built by <a href="https://github.com/prayas0709">Prayas Mohanty</a>. TypeScript with no runtime dependencies;
          React and Next.js only for this page. Run <code>npm test</code>, <code>npm run eval</code> and{" "}
          <code>npm run run -- WO-10500</code> to reproduce everything on this page.
        </p>
        <p>
          <a href="https://github.com/prayas0709/runbook-deploy">Source and README</a>
        </p>
      </footer>
    </main>
  );
}
