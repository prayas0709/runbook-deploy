import type { Decision, Playbook, Priority, Route, Rule, Sop, Store, VisitWindow, WorkItem } from "./types.js";
import { classifyKeywords } from "./world.js";

function matches(rule: Rule, item: WorkItem, store: Store, current: Decision): boolean {
  const w = rule.when;
  if (w.keywords && !w.keywords.some((k) => item.text.toLowerCase().includes(k.toLowerCase()))) return false;
  if (w.contract && store.contract !== w.contract) return false;
  if (w.weekendVisits !== undefined && store.weekendVisits !== w.weekendVisits) return false;
  if (w.perishableStock !== undefined && store.perishableStock !== w.perishableStock) return false;
  if (w.category && current.category !== w.category) return false;
  if (w.priority && current.priority !== w.priority) return false;
  return true;
}

/**
 * Applies a playbook in order. Later rules override earlier ones on the fields they set,
 * which is how a correction tightens behaviour without rewriting the rules it was written to fix.
 */
/**
 * Applies a playbook in two stages. Stage one settles category, priority, route and approval;
 * stage two derives the visit window from whatever priority the corrections settled on. Without the
 * split, a correction that raises a priority would be re-lowered by the generic rule on the next pass,
 * and the window would keep flipping with it.
 */
export function decide(item: WorkItem, store: Store, playbook: Playbook): Decision {
  const current: Decision = {
    category: classifyKeywords(item.text) ?? "unclassified",
    priority: "P3",
    route: "facilities",
    visitWindow: "next_day",
    needsApproval: false,
    matchedRules: [],
  };

  for (const rule of playbook.rules) {
    if (!matches(rule, item, store, current)) continue;
    if (rule.set.category !== undefined) current.category = rule.set.category;
    if (rule.set.priority !== undefined) current.priority = rule.set.priority as Priority;
    if (rule.set.route !== undefined) current.route = rule.set.route as Route;
    if (rule.set.needsApproval !== undefined) current.needsApproval = rule.set.needsApproval;
    if (!current.matchedRules.includes(rule.id)) current.matchedRules.push(rule.id);
  }

  for (const rule of playbook.rules) {
    if (rule.set.visitWindow === undefined) continue;
    if (!matches(rule, item, store, current)) continue;
    current.visitWindow = rule.set.visitWindow as VisitWindow;
    if (!current.matchedRules.includes(rule.id)) current.matchedRules.push(rule.id);
  }

  return current;
}

export function diffDecision(got: Decision, want: Sop): string[] {
  const out: string[] = [];
  if (got.category !== want.category) out.push(`category ${got.category} != ${want.category}`);
  if (got.priority !== want.priority) out.push(`priority ${got.priority} != ${want.priority}`);
  if (got.route !== want.route) out.push(`route ${got.route} != ${want.route}`);
  if (got.visitWindow !== want.visitWindow) out.push(`window ${got.visitWindow} != ${want.visitWindow}`);
  if (got.needsApproval !== want.needsApproval) out.push(`approval ${got.needsApproval} != ${want.needsApproval}`);
  return out;
}
