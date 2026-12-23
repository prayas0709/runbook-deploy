"use client";

import { useMemo, useState } from "react";
import { decide, diffDecision } from "../src/playbook";
import type { Decision, Playbook, Store, WorkItem } from "../src/types";

const label = (d: Decision) => `${d.priority} · ${d.category} · ${d.route} · ${d.visitWindow}${d.needsApproval ? " · approval" : ""}`;

export default function Demo({
  items,
  stores,
  v1,
  published,
}: {
  items: WorkItem[];
  stores: Store[];
  v1: Playbook;
  published: Playbook;
}) {
  const [id, setId] = useState(items[0]?.id ?? "");
  const item = useMemo(() => items.find((i) => i.id === id) ?? items[0], [id, items]);
  const store = useMemo(() => stores.find((s) => s.id === item.store)!, [item, stores]);

  const before = useMemo(() => decide(item, store, v1), [item, store, v1]);
  const after = useMemo(() => decide(item, store, published), [item, store, published]);
  const want = item.sop;
  const beforeDiff = diffDecision(before, want);
  const afterDiff = diffDecision(after, want);

  return (
    <section id="try" className="wrap block">
      <h2>Try a work item</h2>
      <p className="sub">
        Pick anything from the queue. The panel shows what the customer&apos;s SOP expects, what playbook v1 decided
        before any correction, and what the published playbook decides now. This runs in your browser: the playbook
        engine is a pure function with no server call.
      </p>

      <div className="picker">
        <select value={id} onChange={(e) => setId(e.target.value)} aria-label="Work item">
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.id} · {i.store} · {i.text.slice(0, 58)}
            </option>
          ))}
        </select>
      </div>

      <div className="request">
        <div className="req-head">
          <span className="mono">{item.id}</span>
          <span className="chip">{store.name}</span>
          <span className="chip">{store.contract} contract</span>
          <span className="chip">{store.weekendVisits ? "weekend visits" : "no weekend visits"}</span>
          <span className="chip via">{item.channel}</span>
        </div>
        <p className="quote">&ldquo;{item.text}&rdquo;</p>
      </div>

      <div className="compare">
        <div className="col">
          <h3>Customer SOP</h3>
          <div className="value">{label(want as unknown as Decision)}</div>
          <p className="note">What their team actually does, including the rules that never made it into the document.</p>
        </div>
        <div className={`col ${beforeDiff.length ? "bad" : "good"}`}>
          <h3>Playbook v1</h3>
          <div className="value">{label(before)}</div>
          {beforeDiff.length ? (
            <ul className="diffs">
              {beforeDiff.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          ) : (
            <p className="note ok">Matches the SOP.</p>
          )}
          <p className="note">Rules that fired: {before.matchedRules.join(", ") || "none"}</p>
        </div>
        <div className={`col ${afterDiff.length ? "bad" : "good"}`}>
          <h3>Published v{published.version}</h3>
          <div className="value">{label(after)}</div>
          {afterDiff.length ? (
            <ul className="diffs">
              {afterDiff.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          ) : (
            <p className="note ok">Matches the SOP.</p>
          )}
          <p className="note">Rules that fired: {after.matchedRules.join(", ") || "none"}</p>
        </div>
      </div>
    </section>
  );
}
