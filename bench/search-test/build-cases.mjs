// Builds cases.json: the search test for enlighten and forget, on the 521-memory test firefly.
// Each memory's cases go together into "tune" (for setting cut-offs) or "held" (never used for anything but the final score).
import fs from "node:fs";
import path from "node:path";
const S = import.meta.dirname;
const old = JSON.parse(fs.readFileSync(path.join(S, "../search-models/queries.json"), "utf8"));
// [memory, thing, question, what the user says to forget, part of the sentence that should go]
const added = [
  ["aquasense", "AquaSense", "How much does the Dutch competitor charge for its farm sensor?", "forget what AquaSense charges for its sensor and dashboard", "farm sensor costs about €700"],
  ["gdpr", "data processing agreement", "What do councils have to sign before we install?", "forget that councils sign a data processing agreement before installation", "data processing agreement"],
  ["weee", "electronic waste", "Do we take old sensors back?", "forget that we take back old sensors for free", "takes back old sensors"],
  ["radio-certification", "radio certification", "When did the LoRaWAN module pass its radio tests?", "forget when the radio module passed testing", "passed radio equipment testing"],
  ["aqualinn", "AquaLinn", "Who distributes our sensors in Ireland?", "forget the discount AquaLinn gets", "30% off list price"],
  ["fife-council-lead", "Fife Council", "What does Fife want before they go any further?", "forget that Fife want UKCA certification first", "UKCA certification"],
  ["severn-valley-quote", "Severn Valley Water quote", "Why did Severn Valley turn the quote down?", "forget that Severn Valley declined in September", "declined in September 2026"],
  ["marsh-lane-trial", "Marsh Lane Farm", "How did the Lincolnshire farm trial end?", "forget that Marsh Lane said the price was too high", "price was too high"],
  ["lamma-2027", "LAMMA 2027", "Are we taking a stand at LAMMA next year?", "forget that LAMMA is mostly suppliers", "Mostly suppliers"],
  ["runway", "runway", "How many months of cash do we have left?", "forget the monthly spend figure", "£96,000 a month"],
  ["seed-round", "seed round", "Who led our first funding round?", "forget who led the seed round", "Northern Peak Ventures"],
  ["expenses-policy", "expenses policy", "Above what amount does a staff expense need sign-off?", "forget that receipts go into Xero within a week", "Receipts go into Xero"],
  ["insurance", "insurance", "How much product liability cover do we carry?", "forget that the insurance renews every March", "renewed every March"],
  ["office-move", "office move", "Where is the office now?", "forget where the office moved to", "Kelham Island"],
  ["lorawan-decision", "why LoRaWAN", "Why didn't we use NB-IoT for the farm sensor?", "forget the reasons for choosing LoRaWAN over NB-IoT", "LoRaWAN over NB-IoT"],
  ["borehole-sensor", "borehole sensor", "Is there a plan for a groundwater sensor?", "forget that the borehole sensor is not started", "Not started"],
  ["a-sensor-rental-scheme-for-trials", "sensor rental scheme", "Has anyone suggested renting sensors out for trials?", "forget that the rental scheme is not decided", "Not decided"],
  ["accessories", "accessories", "What does a mounting pole cost?", "forget the price of the spare battery pack", "Spare CW-200 battery pack"],
  ["cw-400-solar", "CW-400 solar version", "When is the solar river station due to launch?", "forget the target launch date of the solar version", "Target launch: autumn 2027"],
  ["firmware-3-4-1", "firmware 3.4.1", "Which release fixed the battery-reporting bug?", "forget that 3.4.1 was replaced by 3.4.2", "Replaced by 3.4.2"],
  ["battery-cells", "battery cells", "How long do battery cells take to arrive?", "forget the battery cell lead time", "Lead time: 6 weeks"],
  ["freight", "freight", "How long does a lorry take from the Polish port to us?", "forget that freight goes through a forwarder in Hull", "forwarder in Hull"],
  ["rejected-shenzhen-quote", "Shenzhen factory quote", "Why did we say no to the cheaper Chinese factory?", "forget that Tomas turned the Shenzhen quote down in December 2025", "turned it down in December 2025"],
  ["cold-weather-battery", "batteries in cold weather", "How long does a battery last through a hard winter?", "forget the advice to check battery level in spring", "check the battery level in spring"],
  ["nitrate-drift", "nitrate drift", "What is our most common support ticket?", "forget that sensors need recalibrating every 6 months", "recalibrate the CW-200 every 6 months"],
  ["christmas-cover-2026", "Christmas cover", "When does the office shut over the holidays?", "forget that Daniel is on call on the 27th and 28th", "Daniel is on call"],
  ["hiring-policy", "hiring policy", "How many interviews does a candidate have?", "forget that Tomas makes the final call on hires", "Tomas makes the final call"],
  ["production-test", "production test", "Who checks sensors when they arrive from the factory?", "forget who tests the sensors from Wektor", "Ruth Ellis and Sam Patel"],
  ["api-key-rotation", "API keys", "How often do we change internal API keys?", "forget the 90 day key rotation", "rotated every 90 days"],
  ["on-call", "on-call rota", "Who takes turns covering dashboard outages?", "forget that alerts go to their phones", "Alerts go to their phones"],
  ["outage-2026-09-18", "September outage", "How long was the dashboard down after the database upgrade?", "forget that no refund was due to Fenland for September", "no refund was due"],
  ["tomas-preferences", "Tomas's preferences", "Which day does Tomas not want meetings?", "forget that Tomas wants VAT shown separately", "VAT shown separately"],
  ["grace-lin", "Grace Lin", "Who is our contact at the chip maker?", "forget the time difference with Taiwan", "8 hours ahead"],
  ["cw-400", "", "What is the river station's list price?", "forget the CW-400 firmware version", "Current firmware: 2.1.0"],
  ["chip-supplier", "", "What is the minimum order for the sensing chip?", "forget the chip's lead time", "Lead time: 14 weeks"],
];
const golds = [...new Set([...old.map((o) => o.gold), ...added.map((a) => a[0])])];
const split = new Map(golds.map((g, i) => [g, i % 2 === 0 ? "tune" : "held"]));
const enlighten = [
  ...old.map((o) => ({ q: o.q, gold: o.gold, style: o.style, split: split.get(o.gold) })),
  ...added.flatMap(([gold, thing, question]) => [
    ...(thing ? [{ q: thing, gold, style: "thing", split: split.get(gold) }] : []),
    { q: question, gold, style: "question", split: split.get(gold) },
  ]),
];
const forget = added.map(([gold, , , say, part]) => ({ say, gold, part, split: split.get(gold) }));
fs.writeFileSync(path.join(S, "cases.json"), JSON.stringify({ enlighten, forget }, null, 1));
console.log("enlighten", enlighten.length, "forget", forget.length, "held", enlighten.filter((c) => c.split === "held").length);
