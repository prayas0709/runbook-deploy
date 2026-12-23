export type Priority = "P1" | "P2" | "P3";
export type Route = "facilities" | "security" | "premium";
export type VisitWindow = "same_day" | "next_day" | "weekday_only";

export interface Store {
  id: string;
  name: string;
  region: string;
  contract: Route;
  weekendVisits: boolean;
  perishableStock: boolean;
  sla: Record<Priority, number>;
}

export interface Asset {
  store: string;
  id: string;
  kind: string;
  label: string;
  perishable: boolean;
}

export interface Tech {
  id: string;
  name: string;
  skills: string[];
  zone: string;
  nextSlot: VisitWindow;
}

export interface Sop {
  category: string;
  priority: Priority;
  route: Route;
  visitWindow: VisitWindow;
  needsApproval: boolean;
}

export interface WorkItem {
  id: string;
  store: string;
  channel: string;
  text: string;
  reportedAt: string;
  sop: Sop;
}

/** A rule in a playbook. Rules apply in order; a later rule overrides an earlier one on the same field. */
export interface Rule {
  id: string;
  when: {
    keywords?: string[];
    contract?: Route;
    weekendVisits?: boolean;
    perishableStock?: boolean;
    category?: string;
    priority?: Priority;
  };
  set: Partial<Sop>;
  source: string;
}

export interface Playbook {
  version: number;
  publishedAt: string | null;
  changelog: { version: number; at: string; summary: string; correctionIds: string[] }[];
  rules: Rule[];
}

export interface Decision {
  category: string;
  priority: Priority;
  route: Route;
  visitWindow: VisitWindow;
  needsApproval: boolean;
  matchedRules: string[];
}

export type RunStatus = "autonomous" | "needs_approval" | "needs_clarification" | "failed";

export interface StepRecord {
  ts: string;
  runId: string;
  woId: string;
  step: string;
  tool?: string;
  attempt: number;
  status: "ok" | "retry" | "error" | "skipped" | "blocked";
  detail?: string;
  ms: number;
}

export interface RunResult {
  runId: string;
  woId: string;
  status: RunStatus;
  decision: Decision | null;
  steps: StepRecord[];
  toolCalls: number;
  retries: number;
  duplicatesBlocked: number;
  durationMs: number;
  pendingApproval: { action: string; reason: string } | null;
  clarifications: string[];
  error: string | null;
}

export interface Correction {
  id: string;
  author: string;
  role: string;
  at: string;
  workItemIds: string[];
  note: string;
  addRules: Rule[];
}

export interface Config {
  retries: number;
  backoffMs: number;
  toolTimeoutMs: number;
  faultProfile: "none" | "realistic" | "hostile";
  seed: number;
  approvalThresholdPriority: Priority;
  budgetPerRun: number;
}
