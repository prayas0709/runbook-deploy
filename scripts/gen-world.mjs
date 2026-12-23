// Generates the simulated customer world this repo runs against: stores, assets, technicians,
// open work items and a past-work regression set.
// Everything here stands in for a customer's ERP/CRM, which is why it is a file and not an API.
import { writeFileSync, mkdirSync } from "node:fs";

const STORES = [
  { id: "S214", name: "Northfield Market", region: "north", contract: "facilities", weekendVisits: false, perishableStock: true, sla: { P1: 4, P2: 24, P3: 72 } },
  { id: "S118", name: "Riverside Grocers", region: "north", contract: "premium", weekendVisits: true, perishableStock: true, sla: { P1: 2, P2: 12, P3: 48 } },
  { id: "S301", name: "Eastgate Plaza", region: "east", contract: "facilities", weekendVisits: true, perishableStock: false, sla: { P1: 4, P2: 24, P3: 72 } },
  { id: "S402", name: "Harbour Point DC", region: "south", contract: "premium", weekendVisits: true, perishableStock: true, sla: { P1: 2, P2: 12, P3: 48 } },
  { id: "S507", name: "Westline Retail Park", region: "west", contract: "facilities", weekendVisits: false, perishableStock: false, sla: { P1: 4, P2: 24, P3: 72 } },
  { id: "S620", name: "Airport Distribution", region: "south", contract: "security", weekendVisits: true, perishableStock: false, sla: { P1: 3, P2: 12, P3: 72 } },
];

const EXTRA_ASSETS = [
  { store: "S214", id: "S214-COOL-1", kind: "cooler", label: "Walk-in cooler 1", perishable: true },
  { store: "S214", id: "S214-GATE-1", kind: "gate_alarm", label: "Rear gate alarm", perishable: false },
  { store: "S118", id: "S118-FREEZE-1", kind: "freezer", label: "Blast freezer", perishable: true },
  { store: "S118", id: "S118-HVAC-1", kind: "hvac", label: "Rooftop HVAC 1", perishable: false },
  { store: "S402", id: "S402-COOL-2", kind: "cooler", label: "Cold room 2", perishable: true },
  { store: "S402", id: "S402-ELEC-1", kind: "electrical", label: "Main distribution board", perishable: false },
  { store: "S620", id: "S620-GATE-1", kind: "gate_alarm", label: "Perimeter gate alarm", perishable: false },
];

const TECHS = [
  { id: "T-01", name: "J. Ramirez", skills: ["cooler", "freezer", "hvac"], zone: "north", nextSlot: "same_day" },
  { id: "T-02", name: "A. Okafor", skills: ["cooler", "freezer", "electrical"], zone: "north", nextSlot: "next_day" },
  { id: "T-03", name: "M. Chen", skills: ["hvac", "plumbing"], zone: "east", nextSlot: "same_day" },
  { id: "T-04", name: "P. Singh", skills: ["electrical", "gate_alarm"], zone: "south", nextSlot: "same_day" },
  { id: "T-05", name: "L. Duarte", skills: ["gate_alarm", "electrical", "lighting"], zone: "south", nextSlot: "next_day" },
  { id: "T-06", name: "R. Novak", skills: ["plumbing", "dock"], zone: "west", nextSlot: "same_day" },
  { id: "T-07", name: "K. Adeyemi", skills: ["cooler", "freezer"], zone: "west", nextSlot: "weekday_only" },
  { id: "T-08", name: "S. Haddad", skills: ["hvac", "dock", "lighting"], zone: "north", nextSlot: "same_day" },
];

// Each item is a real-shaped inbound request. `sop` is the customer's ground truth, written from their
// SOP before any agent saw it: the eval scores the agent against this, not against its own playbook.
const ITEMS = [
  ["S214", "phone", "Our walk-in cooler is down again, it's 12 degrees in there", "cooler", "P1", "facilities", "weekday_only", false, "2026-12-19T08:12:00Z"],
  ["S214", "sms", "walk in cooler making a loud noise and not cooling", "cooler", "P1", "facilities", "weekday_only", false, "2026-12-20T14:40:00Z"],
  ["S214", "email", "Gate alarm going off at the rear entrance since 6am", "gate_alarm", "P2", "security", "same_day", false, "2026-12-18T06:05:00Z"],
  ["S214", "phone", "Rear gate alarm keeps chirping, no break in", "gate_alarm", "P2", "security", "weekday_only", false, "2026-12-20T09:30:00Z"],
  ["S118", "phone", "Blast freezer temperature rising, we have pallets in there", "freezer", "P1", "premium", "same_day", true, "2026-12-19T22:10:00Z"],
  ["S118", "chat", "Freezer iced up overnight and alarms are on", "freezer", "P1", "premium", "same_day", true, "2026-12-20T05:55:00Z"],
  ["S118", "email", "HVAC on the roof is short cycling, store is warm", "hvac", "P2", "premium", "next_day", false, "2026-12-19T11:20:00Z"],
  ["S301", "phone", "Air conditioning not working, customers complaining", "hvac", "P2", "facilities", "same_day", false, "2026-12-20T12:00:00Z"],
  ["S301", "sms", "dock leveller stuck halfway, trucks waiting", "dock", "P2", "facilities", "same_day", false, "2026-12-19T07:45:00Z"],
  ["S301", "email", "Loading dock plate will not lower", "dock", "P2", "facilities", "next_day", false, "2026-12-20T15:10:00Z"],
  ["S402", "phone", "Cold room 2 is at 9 degrees, stock at risk", "cooler", "P1", "premium", "same_day", true, "2026-12-19T03:20:00Z"],
  ["S402", "sms", "cold room alarm, temperature climbing", "cooler", "P1", "premium", "same_day", true, "2026-12-20T19:05:00Z"],
  ["S402", "email", "Main distribution board tripped twice this morning", "electrical", "P1", "premium", "same_day", true, "2026-12-20T08:00:00Z"],
  ["S402", "phone", "Power keeps tripping in the loading area", "electrical", "P1", "premium", "same_day", true, "2026-12-18T16:30:00Z"],
  ["S507", "phone", "Restroom sink backing up on the shop floor", "plumbing", "P2", "facilities", "weekday_only", false, "2026-12-20T10:15:00Z"],
  ["S507", "sms", "water on the floor near the restrooms", "plumbing", "P2", "facilities", "weekday_only", false, "2026-12-20T18:40:00Z"],
  ["S620", "phone", "Perimeter gate alarm triggered, nobody on site", "gate_alarm", "P1", "security", "same_day", false, "2026-12-20T02:15:00Z"],
  ["S620", "email", "Gate alarm panel showing a fault light", "gate_alarm", "P2", "security", "next_day", false, "2026-12-19T13:00:00Z"],
  ["S620", "chat", "Gate alarm arming itself at random", "gate_alarm", "P2", "security", "same_day", false, "2026-12-20T21:30:00Z"],
  ["S118", "phone", "Cooler door seal is torn, cold air escaping", "cooler", "P1", "premium", "same_day", true, "2026-12-20T07:20:00Z"],
  ["S214", "email", "Lights out in aisle 4", "lighting", "P3", "facilities", "weekday_only", false, "2026-12-20T11:45:00Z"],
  ["S301", "sms", "half the lights in the car park are out", "lighting", "P3", "facilities", "next_day", false, "2026-12-19T20:10:00Z"],
  ["S402", "chat", "Freezer alarm beeping, staff not sure what to do", "freezer", "P1", "premium", "same_day", true, "2026-12-20T04:40:00Z"],
  ["S507", "email", "Dock door will not close fully", "dock", "P2", "facilities", "weekday_only", false, "2026-12-20T09:05:00Z"],
  ["S214", "phone", "Cooler temperature alarm on the wall panel", "cooler", "P1", "facilities", "weekday_only", false, "2026-12-19T17:35:00Z"],
  ["S118", "sms", "freezer compressor rattling and warm air coming out", "freezer", "P1", "premium", "same_day", true, "2026-12-18T23:50:00Z"],
  ["S301", "phone", "no hot water in the staff room", "plumbing", "P2", "facilities", "same_day", false, "2026-12-20T08:25:00Z"],
  ["S620", "email", "electrical socket by the gate sparking", "electrical", "P1", "security", "same_day", false, "2026-12-19T15:15:00Z"],
  ["S507", "chat", "HVAC making a grinding noise", "hvac", "P2", "facilities", "weekday_only", false, "2026-12-20T13:50:00Z"],
  ["S402", "phone", "cold room 2 door not sealing, temperature up", "cooler", "P1", "premium", "same_day", true, "2026-12-19T05:10:00Z"],
  ["S118", "email", "hvac filter change overdue, airflow poor", "hvac", "P2", "premium", "next_day", false, "2026-12-20T10:30:00Z"],
  ["S214", "sms", "gate alarm chirping again at the back", "gate_alarm", "P2", "security", "weekday_only", false, "2026-12-20T22:05:00Z"],
  ["S301", "chat", "dock plate hydraulic leak", "dock", "P2", "facilities", "same_day", false, "2026-12-19T09:40:00Z"],
  ["S620", "sms", "gate alarm won't disarm in the morning", "gate_alarm", "P2", "security", "same_day", false, "2026-12-20T06:30:00Z"],
  ["S402", "email", "electrical burning smell near the main board", "electrical", "P1", "premium", "same_day", true, "2026-12-20T16:45:00Z"],
  ["S507", "phone", "leak under the restroom sink", "plumbing", "P2", "facilities", "weekday_only", false, "2026-12-19T12:20:00Z"],
  ["S214", "chat", "cooler not holding temperature overnight", "cooler", "P1", "facilities", "weekday_only", false, "2026-12-20T07:00:00Z"],
  ["S118", "phone", "freezer defrost cycle running constantly", "freezer", "P1", "premium", "same_day", true, "2026-12-19T14:00:00Z"],
  ["S620", "chat", "carpark lighting flickering at night", "lighting", "P3", "security", "next_day", false, "2026-12-20T20:15:00Z"],
  ["S301", "email", "aircon unit leaking water onto the shop floor", "hvac", "P2", "facilities", "same_day", false, "2026-12-20T17:30:00Z"],
];

// The customer's SOP as a function. This is ground truth: what their team actually does, including the
// parts that never made it into the SOP document. Playbook v1 implements only the written part.
function sopFor(storeId, text) {
  const store = STORES.find((s) => s.id === storeId);
  const t = text.toLowerCase();
  const category =
    /cooler|cold room|walk-in|walk in|chiller/.test(t) ? "cooler" :
    /freezer/.test(t) ? "freezer" :
    /hvac|air conditioning|aircon|air con|airflow|short cycling|heating/.test(t) ? "hvac" :
    /dock|leveller|leveler|loading plate/.test(t) ? "dock" :
    /plumbing|sink|riser|backing up|hot water|water|leak/.test(t) ? "plumbing" :
    /electrical|distribution board|socket|sparking|tripping|tripped|burning smell/.test(t) ? "electrical" :
    /gate|arming|disarm|alarm|panel/.test(t) ? "gate_alarm" :
    /lighting|lights|light/.test(t) ? "lighting" : "unclassified";

  const securityTier = store.contract === "security";
  const priority =
    category === "cooler" || category === "freezer" ? "P1" :
    category === "electrical" ? (securityTier ? "P1" : "P2") :
    category === "hvac" || category === "plumbing" || category === "dock" ? "P2" :
    category === "gate_alarm" ? (securityTier ? "P2" : "P3") : "P3";

  const route = category === "gate_alarm" || (category === "electrical" && securityTier) ? "security" : "facilities";
  const visitWindow = !store.weekendVisits ? "weekday_only" : priority === "P1" ? "same_day" : "next_day";
  const needsApproval = store.contract === "premium" && priority === "P1";
  return { category, priority, route, visitWindow, needsApproval };
}

const workItems = ITEMS.map(([store, channel, text, , , , , , reportedAt], i) => ({
  id: `WO-${10500 + i}`,
  store,
  channel,
  text,
  reportedAt,
  sop: sopFor(store, text),
}));

// Past work: the customer's own historical tickets with the outcome their team actually delivered.
// This is the regression suite a published playbook version has to keep passing.
const pastWork = workItems.slice(0, 20).map((w) => ({
  id: `PAST-${w.id}`,
  store: w.store,
  channel: w.channel,
  text: w.text,
  reportedAt: w.reportedAt,
  sop: w.sop,
}));

// Every store gets an asset for each category its queue raises, plus the hand-written ones above.
const CATEGORY_LABEL = {
  cooler: "Walk-in cooler", freezer: "Freezer", hvac: "Rooftop HVAC", plumbing: "Plumbing riser",
  electrical: "Distribution board", dock: "Dock leveller", lighting: "Lighting circuit", gate_alarm: "Gate alarm panel",
};
const ASSETS = (() => {
  const out = [...EXTRA_ASSETS];
  for (const store of STORES) {
    const cats = new Set(ITEMS.filter((i) => i[0] === store.id).map((i) => sopFor(store.id, i[2]).category));
    for (const kind of cats) {
      if (!out.some((a) => a.store === store.id && a.kind === kind)) {
        out.push({ store: store.id, id: `${store.id}-${kind.toUpperCase()}-1`, kind, label: `${CATEGORY_LABEL[kind]} 1`, perishable: kind === "cooler" || kind === "freezer" });
      }
    }
  }
  return out;
})();

mkdirSync("data", { recursive: true });
writeFileSync("data/stores.json", JSON.stringify({ stores: STORES }, null, 1));
writeFileSync("data/assets.json", JSON.stringify({ assets: ASSETS }, null, 1));
writeFileSync("data/techs.json", JSON.stringify({ techs: TECHS }, null, 1));
writeFileSync("data/work_items.json", JSON.stringify({ items: workItems }, null, 1));
writeFileSync("data/past_work.json", JSON.stringify({ items: pastWork }, null, 1));

const byCat = workItems.reduce((a, w) => ((a[w.sop.category] = (a[w.sop.category] || 0) + 1), a), {});
const byPri = workItems.reduce((a, w) => ((a[w.sop.priority] = (a[w.sop.priority] || 0) + 1), a), {});
console.log(`stores ${STORES.length}, assets ${ASSETS.length}, techs ${TECHS.length}`);
console.log(`work items ${workItems.length}`, byCat, byPri);
console.log(`past work ${pastWork.length}`);
