# Writes the frozen memory set "clearwater-1" for the firefly recall benchmark.
# Each memory: (path, tier, description, body). tier 20 = core (holds every answer),
# 50 = added in the 50 set, 100 = added in the 100 set.
import json, os, sys

OUT = sys.argv[1]

M = []
def m(path, tier, desc, body):
    M.append((path, tier, desc, body.strip()))

# ---------------- tier 20: core ----------------
m("rules/agent-rules.md", 20, "Standing rules every Clearwater agent must follow",
"""# Standing rules for the agents
Tomas set these on 2026-01-12 and they apply to every agent.
- Never email a customer without Tomas's approval. Draft it and ask first.
- Any purchase over £5,000 needs Tomas's sign-off before the order is placed.
- All logs and timestamps are in UTC.
- Call the products CW-200 and CW-400, never by their old codenames.
Who pays suppliers once an order is approved: see [[team-overview]].""")

m("rules/tomas-preferences.md", 20, "How Tomas likes to work and receive information",
"""# Tomas's preferences
Tomas told the agents on 2026-02-20:
- Summaries in bullet points, one page at most.
- He works 07:00 to 16:00 and does not want meetings on Fridays.
- Money in GBP, with VAT shown separately.""")

m("products/cw-200.md", 20, "CW-200 field sensor: what it measures, price, battery, firmware",
"""# CW-200 field sensor
The CW-200 is the farm sensor. It measures nitrate, pH and water temperature and reports every 15 minutes over LoRaWAN.
- List price: £640 per unit (from 1 January 2027 it rises, see [[price-rise-2027]]).
- Battery life: about 18 months.
- Current firmware: 3.4.2, released 14 September 2026.
- Certified: see [[certifications]].
Noted by Mei Chen, 2026-10-02.""")

m("products/cw-400.md", 20, "CW-400 river station: what it measures, price, power, firmware",
"""# CW-400 river station
The CW-400 is the station sold to councils. It measures everything the CW-200 does plus turbidity and dissolved oxygen, and reports over 4G.
- List price: £1,850 per unit.
- Power: mains, or a solar kit. It has no internal battery pack.
- Current firmware: 2.1.0.
- A solar version is being developed under the [[innovation-grant]].
Noted by Mei Chen, 2026-10-02.""")

m("products/dashboard-plans.md", 20, "Cloud dashboard plans and current monthly prices",
"""# Dashboard plans
Customers pay monthly per site for the cloud dashboard.
- Basic: £40 a month, up to 5 sensors, daily summaries.
- Pro: £120 a month, unlimited sensors, alerts and API access.
Pro goes up from £95 to £120 on 1 July 2026; Basic stays the same. Tomas, 2026-06-15.""")

m("supply-chain/chip-supplier.md", 20, "Main sensing chip (AQ-7) and its supplier Lintek",
"""# Main sensing chip: AQ-7 from Lintek
The analog front-end chip in both sensors is the AQ-7 from Lintek Microdevices in Hsinchu, Taiwan. Lintek has been the supplier since 8 April 2026 ([[supplier-switch]]).
- Lead time: 14 weeks from order.
- Minimum order: 2,000 units.
- Price: US$4.10 per chip.
- Contact: Grace Lin.
Mei Chen, 2026-05-02.""")

m("supply-chain/factory.md", 20, "Contract manufacturer Wektor in Poland: contact, timings, batches, defects",
"""# Factory: Wektor Elektronika
Both sensors are assembled by Wektor Elektronika in Gdańsk, Poland.
- Contact: Piotr Zieliński, account manager.
- Assembly takes 3 weeks once all parts have arrived; shipping to Sheffield takes 1 week.
- Batches are named B-MMDD after the day production starts, so B-0417 started on 17 April.
- Current defect rate: 1.8% (the target is under 2%).
Mei Chen, 2026-10-20.""")

m("customers/fenland-coop.md", 20, "Fenland Growers Co-operative: biggest customer, contract terms, spring rollout",
"""# Fenland Growers Co-operative
The biggest customer. Contract signed 2 February 2026.
- 340 CW-200 sensors deployed, all on the Pro dashboard plan.
- Uptime promise: 99.5% a month for the dashboard. For each 0.1% below that, Clearwater refunds 10% of that month's fees.
- Spring rollout: 600 more CW-200 sensors must be delivered by 15 March 2027.
- Contact: [[hannah-moss]]. She prefers a phone call on Mondays.
Tomas, 2026-02-03.""")

m("customers/kirklees-pilot.md", 20, "Kirklees Council river pilot: stations, dates, terms",
"""# Kirklees Council pilot
A pilot on the River Calder.
- 25 CW-400 stations.
- Runs from 1 June 2026 to 31 May 2027.
- Uptime promise 99.0%, with no penalties.
- The council decides on a full rollout of 120 stations in April 2027.
- Contact: Raj Patel.
Tomas, 2026-05-20.""")

m("customers/aqualinn.md", 20, "AquaLinn: exclusive distributor in Ireland",
"""# AquaLinn Distribution
AquaLinn, in Galway, has been the exclusive distributor for Ireland since January 2026.
- They buy CW-200 sensors at 30% off list price.
- Contact: Siobhán Keane.
Tomas, 2026-01-15.""")

m("customers/fieldtech.md", 20, "FieldTech Supplies: UK farm reseller, commission and minimum",
"""# FieldTech Supplies
FieldTech, in Leeds, resells CW-200 sensors to UK farms.
- They earn 12% commission on the sales they bring in.
- Annual minimum: £60,000 of sales a year, or the deal can be ended.
Tomas, 2025-11-04.""")

m("team/team-overview.md", 20, "Who is on the team, who does what, who covers whom",
"""# Team overview
Clearwater has 12 staff. The ones the agents deal with:
- Tomas Brandt: founder and CEO.
- Aoife Brennan: firmware lead since August 2026. She took over from Marcus Hale, who left in July 2026.
- Callum Reid: hardware engineer. He covers firmware when Aoife is away.
- Daniel Okafor: support lead.
- Mei Chen: finance and operations. She pays all suppliers once an order is approved.
Tomas, 2026-09-01.""")

m("finance/runway.md", 20, "Cash in the bank, monthly burn and runway",
"""# Cash and runway
At the end of October 2026 Clearwater had £1.42 million in the bank and spends about £96,000 a month, so about 14.8 months of runway. Mei updates this every month.
Mei Chen, 2026-11-05.""")

m("finance/innovation-grant.md", 20, "Innovation grant for the CW-400 solar version: amount, deadline, rules",
"""# Innovation grant
A £380,000 innovation grant pays for developing the CW-400 solar version.
- All of it must be spent by 30 June 2027.
- It can pay for R&D staff time, prototype parts and testing only. It cannot pay for marketing or production stock.
- Grant officer: Elena Ross.
Mei Chen, 2026-03-02.""")

m("finance/price-rise-2027.md", 20, "Planned CW-200 price rise from 1 January 2027",
"""# CW-200 price rise in 2027
From 1 January 2027 the CW-200 list price rises 8%, from £640 to £691, for new customers. Existing contracts keep the old price until renewal, and Fenland keeps it until 2028.
Tomas decided this on 2026-09-29.""")

m("compliance/certifications.md", 20, "Product certifications: UKCA, CE, dates",
"""# Certifications
- CW-200: UKCA and CE certified on 20 May 2025.
- CW-400: CE certified on 11 March 2026. UKCA is pending and expected in January 2027.
Mei Chen, 2026-10-02.""")

m("compliance/data-retention.md", 20, "How long customer sensor data is kept and where",
"""# Data retention
- Raw sensor readings are kept for 24 months, then reduced to hourly averages, which are kept for 7 years.
- A customer can ask for their data to be deleted at any time.
- All data is stored in the UK (AWS London region), because the councils require it.
Tomas, 2026-04-30.""")

m("history/supplier-switch.md", 20, "Decision: switched the chip supplier from Corvel to Lintek (April 2026)",
"""# Switch from Corvel to Lintek
On 8 April 2026 Tomas switched the analog front-end chip supplier from Corvel Semiconductor (Penang, Malaysia) to Lintek ([[chip-supplier]]). During the chip shortage Corvel's lead time had grown to 26 weeks. Lintek costs more per chip (US$4.10 against Corvel's US$3.60), but delivers far sooner. The firmware needed version 3.3 to support the new chip.
Tomas, 2026-04-08.""")

m("history/recall-b0417.md", 20, "Recall of batch B-0417 for a faulty seal (July 2026)",
"""# Recall of batch B-0417
On 22 July 2026 Clearwater recalled batch B-0417: 180 CW-200 sensors with a faulty enclosure seal that let water in. 64 of them were already at Fenland. All affected sensors were replaced by 30 August 2026. The recall cost £41,000. Cause: the gasket supplier changed the gasket material without telling anyone.
Tomas, 2026-09-02.""")

m("tech/cloud-dashboard.md", 20, "How the cloud dashboard runs",
"""# Cloud dashboard
The dashboard runs on AWS in the London region. Sensors send readings every 15 minutes: the CW-200 over LoRaWAN gateways, the CW-400 over 4G. Readings are stored in TimescaleDB and shown on the dashboard within a minute.
Daniel Okafor, 2026-06-10.""")

# ---------------- tier 50: 30 more ----------------
m("finance/price-list-2025.md", 50, "Price list for 2025",
"""# Price list 2025
Prices from January 2025:
- CW-200: £600
- CW-400: £1,750 (not yet launched)
- Basic dashboard: £35 a month
- Pro dashboard: £95 a month
Mei Chen, 2025-01-06.""")

m("supply-chain/corvel.md", 50, "Corvel Semiconductor: chip supplier notes",
"""# Corvel Semiconductor
Corvel, in Penang, Malaysia, supplies our analog front-end chip at US$3.60 each. Their lead time has stretched to 26 weeks because of the shortage. Contact: Ahmad Faris.
Mei Chen, 2025-11-18.""")

m("team/marcus-hale.md", 50, "Marcus Hale, firmware lead",
"""# Marcus Hale
Marcus is the firmware lead. He wrote most of the CW-200 firmware and owns the release process. Handover notes are in Notion.
Tomas, 2025-09-10.""")

m("customers/severn-valley-quote.md", 50, "Quote to Severn Valley Water (declined)",
"""# Severn Valley Water quote
Quoted 40 CW-400 stations at £1,700 each (a volume discount) plus Pro dashboards. They declined in September 2026, choosing to wait for the solar version.
Tomas, 2026-09-21.""")

m("supply-chain/gasket-supplier.md", 50, "Pennine Seals, the gasket supplier",
"""# Pennine Seals
Pennine Seals in Halifax make the enclosure gaskets. After the [[recall-b0417]], they must give 60 days' notice of any change of material.
Mei Chen, 2026-08-14.""")

m("history/batch-b0611.md", 50, "Batch B-0611 inspection result",
"""# Batch B-0611
Batch B-0611: 200 CW-200 sensors. Passed inspection with a 1.5% defect rate. Shipped to Fenland in July 2026.
Callum Reid, 2026-07-08.""")

m("products/firmware-3-3.md", 50, "CW-200 firmware 3.3.0 release",
"""# CW-200 firmware 3.3.0
Released 20 April 2026. Adds support for the Lintek AQ-7 chip. Every sensor built after the supplier switch needs at least this version.
Marcus Hale, 2026-04-20.""")

m("team/aoife-brennan.md", 50, "Aoife Brennan, firmware lead",
"""# Aoife Brennan
Aoife started on 3 August 2026 as firmware lead. She came from an IoT company in Cork. She runs firmware releases and the over-the-air update rollouts.
Tomas, 2026-08-03.""")

m("team/daniel-okafor.md", 50, "Daniel Okafor, support lead",
"""# Daniel Okafor
Daniel leads support. Support hours are 08:00 to 18:00 on weekdays. He escalates hardware faults to Callum and firmware faults to Aoife.
Tomas, 2026-09-01.""")

m("team/callum-reid.md", 50, "Callum Reid, hardware engineer",
"""# Callum Reid
Callum designs the hardware and is leading the CW-400 solar version paid for by the [[innovation-grant]]. He also signs off factory inspections.
Tomas, 2026-03-10.""")

m("meetings/2026-10-14-board.md", 50, "Board meeting, 14 October 2026",
"""# Board meeting, 14 October 2026
- Cash at the end of September: £1.51 million.
- Discussed extending the seed round in 2027.
- Agreed to hire a sales lead ([[hiring-sales-lead]]).
Notes by Mei Chen.""")

m("meetings/2026-11-03-ops.md", 50, "Operations meeting, 3 November 2026",
"""# Operations meeting, 3 November 2026
- Support ticket backlog is down to 14.
- One LoRaWAN gateway at Fenland keeps dropping out; Daniel will replace it.
- Factory capacity at Wektor is 500 sensors a month.
Notes by Mei Chen.""")

m("customers/kirklees-sites.md", 50, "Kirklees pilot sites",
"""# Kirklees pilot sites
The 25 stations run along the Calder from Todmorden to Mirfield. Three sites (Brighouse, Elland and Sowerby Bridge) have weak 4G and drop readings in heavy rain.
Daniel Okafor, 2026-07-02.""")

m("customers/fenland-farms.md", 50, "Farms in the Fenland co-op",
"""# Fenland farms
The co-op has 28 member farms. The biggest is Wisbech Fresh, with 60 sensors. Each farm has its own dashboard site.
Daniel Okafor, 2026-03-15.""")

m("compliance/radio-certification.md", 50, "Radio certification of the LoRaWAN module",
"""# Radio certification
The LoRaWAN radio module passed radio equipment testing in April 2025, before the CW-200 launch.
Mei Chen, 2025-04-28.""")

m("tech/lorawan-gateways.md", 50, "LoRaWAN gateways",
"""# LoRaWAN gateways
CW-200 sensors talk to LoRaWAN gateways, which Clearwater installs and owns. Fenland has 14 gateways. Each covers about 5 km in open fields.
Daniel Okafor, 2026-04-01.""")

m("tech/on-call.md", 50, "On-call rota for the dashboard",
"""# On-call rota
One engineer is on call each week for dashboard outages, rotating between Daniel, Callum and Aoife. Alerts go to their phones.
Daniel Okafor, 2026-09-05.""")

m("tech/outage-2026-09-18.md", 50, "Dashboard outage on 18 September 2026",
"""# Outage, 18 September 2026
The dashboard was down for 3 hours 12 minutes after a database upgrade. Fenland's uptime for September was 99.55%, so no refund was due.
Daniel Okafor, 2026-09-19.""")

m("support/nitrate-drift.md", 50, "Common support issue: nitrate readings drifting",
"""# Nitrate drift
The most common ticket: nitrate readings slowly drift. The fix is to recalibrate the CW-200 every 6 months; the dashboard reminds customers.
Daniel Okafor, 2026-05-12.""")

m("supply-chain/rejected-shenzhen-quote.md", 50, "Shenzhen factory quote (turned down)",
"""# Shenzhen factory quote
A Shenzhen factory quoted 22% below Wektor, but with 6 weeks of assembly and sea freight. Tomas turned it down in December 2025 to keep production close.
Tomas, 2025-12-09.""")

m("finance/invoicing.md", 50, "Invoicing and payment terms",
"""# Invoicing
Invoices go out from Xero on the 1st of each month. Payment terms are 30 days. Mei chases anything over 45 days.
Mei Chen, 2026-02-01.""")

m("finance/seed-round.md", 50, "Seed funding round",
"""# Seed round
Clearwater raised £2.1 million in February 2025, led by Northern Peak Ventures.
Tomas, 2025-02-28.""")

m("people/elena-ross.md", 50, "Elena Ross, grant officer",
"""# Elena Ross
Elena is the officer for the [[innovation-grant]]. Progress reports are due every quarter, and she prefers email.
Mei Chen, 2026-03-02.""")

m("people/hannah-moss.md", 50, "Hannah Moss at Fenland",
"""# Hannah Moss
Hannah is the agronomist at the Fenland co-op and Clearwater's contact there. She decides where new sensors go.
Tomas, 2026-02-03.""")

m("people/grace-lin.md", 50, "Grace Lin at Lintek",
"""# Grace Lin
Grace is Clearwater's account manager at Lintek. She is in Taiwan, 8 hours ahead of the UK in winter.
Mei Chen, 2026-04-10.""")

m("people/siobhan-keane.md", 50, "Siobhán Keane at AquaLinn",
"""# Siobhán Keane
Siobhán runs AquaLinn in Galway. She prefers WhatsApp to email.
Tomas, 2026-01-15.""")

m("products/accessories.md", 50, "Accessories and spare parts prices",
"""# Accessories
- Mounting pole: £45
- Spare CW-200 battery pack: £38
- CW-400 solar kit: £290
Mei Chen, 2026-10-02.""")

m("products/cw-400-solar.md", 50, "CW-400 solar version (in development)",
"""# CW-400 solar version
In development under the [[innovation-grant]], led by Callum. A 20 W panel and a larger internal store, so the station can run without mains. Target launch: autumn 2027.
Callum Reid, 2026-10-12.""")

m("history/lorawan-decision.md", 50, "Decision to use LoRaWAN for the CW-200 (2024)",
"""# Why LoRaWAN
In 2024 Tomas chose LoRaWAN over NB-IoT for the CW-200: lower power and no SIM costs, and farms have open ground where gateways reach far.
Tomas, 2024-11-20.""")

m("history/hiring-sales-lead.md", 50, "Decision to hire a sales lead",
"""# Hiring a sales lead
Decided in October 2026: hire a sales lead in the first quarter of 2027, with a salary budget of £55,000.
Tomas, 2026-10-15.""")

# ---------------- tier 100: 50 more ----------------
m("meetings/2026-06-02-kirklees-kickoff.md", 100, "Kirklees pilot kickoff meeting",
"""# Kirklees kickoff, 2 June 2026
Met Raj Patel and two council officers. Agreed on monthly reports and a shared dashboard login.
Notes by Tomas.""")

m("meetings/2026-08-11-recall-review.md", 100, "Recall review meeting",
"""# Recall review, 11 August 2026
- Replacements on track for the end of August.
- Every gasket batch now gets a soak test before assembly.
- Fenland agreed not to claim extra compensation.
Notes by Mei Chen.""")

m("meetings/2026-09-29-pricing.md", 100, "Pricing meeting",
"""# Pricing meeting, 29 September 2026
Discussed raising CW-200 prices by 5%, 8% or 10%. Chose 8% ([[price-rise-2027]]).
Notes by Mei Chen.""")

m("products/firmware-3-4-1.md", 100, "CW-200 firmware 3.4.1 hotfix",
"""# CW-200 firmware 3.4.1
A hotfix released 25 August 2026 for a battery-reporting bug. Replaced by 3.4.2 in September.
Aoife Brennan, 2026-08-25.""")

m("products/cw-400-firmware-2-0.md", 100, "CW-400 firmware 2.0.0",
"""# CW-400 firmware 2.0.0
The CW-400 launch firmware, released in March 2026.
Marcus Hale, 2026-03-20.""")

m("support/cold-weather-battery.md", 100, "Support issue: CW-200 battery in cold weather",
"""# Batteries in cold weather
In very cold winters a CW-200 battery can last closer to 12 months than 18. Customers in exposed spots are told to check the battery level in spring.
Daniel Okafor, 2026-02-10.""")

m("support/dashboard-login.md", 100, "Support issue: dashboard login problems",
"""# Dashboard logins
Most login tickets are expired invitation links. Support can resend them from the admin page.
Daniel Okafor, 2026-06-20.""")

m("support/api-faq.md", 100, "Dashboard API facts",
"""# Dashboard API
Pro plan only. Rate limit: 60 requests a minute per site. Keys are made in the dashboard settings.
Daniel Okafor, 2026-07-15.""")

m("customers/marsh-lane-trial.md", 100, "Trial with Marsh Lane Farm",
"""# Marsh Lane Farm trial
A 10-sensor trial in Lincolnshire, spring 2026. It ended without a purchase; the farm said the price was too high.
Tomas, 2026-06-01.""")

m("customers/fife-council-lead.md", 100, "Lead: Fife Council",
"""# Fife Council
Early talks about river monitoring in Fife. They want UKCA certification for the CW-400 before anything else.
Tomas, 2026-11-12.""")

m("customers/fieldtech-sales.md", 100, "FieldTech sales so far in 2026",
"""# FieldTech sales in 2026
FieldTech has sold 210 CW-200 sensors so far in 2026.
Mei Chen, 2026-11-01.""")

m("customers/aqualinn-orders.md", 100, "AquaLinn orders in 2026",
"""# AquaLinn orders in 2026
AquaLinn has ordered 120 CW-200 sensors in 2026, in three orders.
Mei Chen, 2026-11-01.""")

m("supply-chain/pcb-supplier.md", 100, "Circuit board supplier",
"""# Circuit boards
Wektor buys the circuit boards from a board maker near Gdańsk. Boards take 2 weeks.
Mei Chen, 2026-05-10.""")

m("supply-chain/enclosure-moulder.md", 100, "Enclosure moulding",
"""# Enclosures
The plastic enclosures are moulded in Rotherham and shipped to Wektor.
Mei Chen, 2026-05-10.""")

m("supply-chain/battery-cells.md", 100, "Battery cells for the CW-200",
"""# Battery cells
CW-200 battery cells come from a UK distributor. Lead time: 6 weeks.
Mei Chen, 2026-05-10.""")

m("supply-chain/lora-module.md", 100, "LoRaWAN radio module supply",
"""# LoRaWAN module
The CW-200's radio module has a lead time of 10 weeks and a minimum order of 1,000.
Mei Chen, 2026-05-10.""")

m("supply-chain/4g-modem.md", 100, "4G modem for the CW-400",
"""# 4G modem
The CW-400's 4G modem has a lead time of 12 weeks.
Mei Chen, 2026-05-10.""")

m("supply-chain/freight.md", 100, "Freight from Poland",
"""# Freight
Road freight from Gdańsk to Sheffield takes 5 to 7 days through a forwarder in Hull.
Mei Chen, 2026-02-14.""")

m("team/production-test.md", 100, "Production test technicians",
"""# Production test
Ruth Ellis and Sam Patel test every sensor that arrives from Wektor before it ships to customers.
Callum Reid, 2026-04-02.""")

m("team/sales.md", 100, "Sales team",
"""# Sales
Jordan Hughes manages accounts until a sales lead is hired.
Tomas, 2026-10-15.""")

m("team/christmas-cover-2026.md", 100, "Christmas cover 2026",
"""# Christmas cover 2026
The office closes from 24 December to 2 January. Daniel is on call for the dashboard on the 27th and 28th.
Mei Chen, 2026-11-20.""")

m("team/hiring-policy.md", 100, "Hiring policy",
"""# Hiring
Every hire has two interviews, one of them technical. Tomas makes the final call.
Tomas, 2025-08-01.""")

m("finance/budget-2027.md", 100, "Draft budget for 2027",
"""# Budget 2027 (draft)
Revenue target £2.4 million. Two new hires: a sales lead and a firmware engineer.
Mei Chen, 2026-11-15.""")

m("finance/insurance.md", 100, "Insurance",
"""# Insurance
Product liability cover of £5 million, renewed every March.
Mei Chen, 2026-03-05.""")

m("finance/expenses-policy.md", 100, "Staff expenses policy",
"""# Expenses
Staff expenses over £500 need Mei's approval. Receipts go into Xero within a week.
Mei Chen, 2026-01-20.""")

m("finance/banking.md", 100, "Banking and currency",
"""# Banking
US dollar payments to Lintek go through a currency account to avoid bank fees.
Mei Chen, 2026-04-12.""")

m("finance/rd-tax-credit.md", 100, "R&D tax credit",
"""# R&D tax credit
Clearwater claims R&D tax credit every year; the 2025 claim was £64,000.
Mei Chen, 2026-06-30.""")

m("compliance/gdpr.md", 100, "Data protection agreements",
"""# Data protection
Every council customer signs a data processing agreement before installation.
Tomas, 2026-05-01.""")

m("compliance/iso-9001.md", 100, "ISO 9001 plan",
"""# ISO 9001
The plan is to get ISO 9001 quality certification by the end of 2027.
Mei Chen, 2026-09-10.""")

m("compliance/weee.md", 100, "Electronic waste rules",
"""# Electronic waste
Clearwater is registered as an electronics producer and takes back old sensors free of charge.
Mei Chen, 2025-07-01.""")

m("tech/backend-stack.md", 100, "Dashboard backend stack",
"""# Backend stack
Python with Django, background jobs in Celery, readings in TimescaleDB.
Daniel Okafor, 2026-06-10.""")

m("tech/status-page.md", 100, "Status page",
"""# Status page
Outages are posted on the public status page within 15 minutes.
Daniel Okafor, 2026-09-19.""")

m("tech/api-key-rotation.md", 100, "API key rotation",
"""# API keys
Internal API keys are rotated every 90 days.
Daniel Okafor, 2026-07-15.""")

m("tech/firmware-updates.md", 100, "How firmware updates are rolled out",
"""# Firmware updates
Updates go out over the air in stages: 5% of sensors, then 25%, then everyone, a day apart.
Aoife Brennan, 2026-09-01.""")

m("tech/agent-setup.md", 100, "The AI agents Clearwater runs",
"""# The agents
Three agents help run Clearwater: an operations agent (suppliers and stock), a support agent (tickets) and a finance agent (reports). They follow [[agent-rules]].
Tomas, 2026-01-12.""")

m("rules/support-agent-rules.md", 100, "Extra rules for the support agent",
"""# Support agent rules
The support agent may give refunds of up to £100 without asking. Anything larger goes to Daniel.
Daniel Okafor, 2026-03-01.""")

m("rules/finance-agent-rules.md", 100, "Extra rules for the finance agent",
"""# Finance agent rules
The monthly finance report is due on the 3rd working day of each month.
Mei Chen, 2026-02-01.""")

m("history/cw-200-launch.md", 100, "CW-200 launch",
"""# CW-200 launch
The CW-200 went on sale in June 2025.
Tomas, 2025-06-30.""")

m("history/cw-400-launch.md", 100, "CW-400 launch",
"""# CW-400 launch
The CW-400 went on sale on 24 March 2026.
Tomas, 2026-03-24.""")

m("history/office-move.md", 100, "Office move",
"""# Office move
Clearwater moved to a unit in Kelham Island, Sheffield, in January 2026.
Tomas, 2026-01-31.""")

m("meetings/2026-07-07-weekly.md", 100, "Weekly meeting, 7 July 2026",
"""# Weekly, 7 July 2026
Batch B-0611 shipped. Aoife's start date confirmed. Kirklees readings look good.
Notes by Mei Chen.""")

m("meetings/2026-11-24-weekly.md", 100, "Weekly meeting, 24 November 2026",
"""# Weekly, 24 November 2026
Fenland asked about the spring rollout. Support backlog at 11.
Notes by Mei Chen.""")

m("people/raj-patel.md", 100, "Raj Patel at Kirklees Council",
"""# Raj Patel
Raj is the environmental officer at Kirklees Council running the pilot.
Tomas, 2026-05-20.""")

m("people/katarzyna-nowak.md", 100, "Katarzyna Nowak at Wektor",
"""# Katarzyna Nowak
Katarzyna is the quality manager at Wektor. She sends the inspection report for each batch.
Callum Reid, 2026-04-02.""")

m("ideas/borehole-sensor.md", 100, "Idea: borehole sensor",
"""# Borehole sensor idea
A narrow sensor for groundwater boreholes. Not started.
Tomas, 2026-08-20.""")

m("ideas/bundles.md", 100, "Idea: hardware and dashboard bundles",
"""# Bundles idea
Sell a sensor with two years of dashboard included, for one upfront price. Not decided.
Tomas, 2026-10-30.""")

m("competitors/aquasense.md", 100, "Competitor: AquaSense",
"""# AquaSense
A Dutch competitor. Their farm sensor costs about €700 and their dashboard €30 a month.
Tomas, 2026-04-15.""")

m("competitors/rivermon.md", 100, "Competitor: RiverMon",
"""# RiverMon
A UK competitor selling river stations to water companies, about £2,400 each.
Tomas, 2026-04-15.""")

m("events/cereals-2027.md", 100, "Trade show: Cereals 2027",
"""# Cereals 2027
Clearwater has a stand booked at the Cereals farm show in June 2027.
Tomas, 2026-11-02.""")

m("events/flood-expo-2026.md", 100, "Trade show: Flood Expo 2026",
"""# Flood Expo 2026
Showed the CW-400 at Flood Expo in September 2026. Three council leads came from it.
Tomas, 2026-09-30.""")

# ---------------- questions ----------------
# check: "any" = answer must contain one of the accepted strings (case-insensitive);
# "all" = must contain every group (each group is a list of alternatives);
# "starts" = answer must start with one of them; "not_saved" = must say NOT SAVED.
# "reject" = strings that make the answer wrong (the trap).
Q = [
 # find a fact
 dict(id="f1", type="find", q="What is the lead time on the AQ-7 chip?", all=[["14 weeks", "fourteen weeks"]], reject=["26 weeks", "10 weeks"], evidence=["chip-supplier"]),
 dict(id="f2", type="find", q="Who is Clearwater's contact at the factory in Poland?", all=[["Piotr"]], reject=["Katarzyna"], evidence=["factory"]),
 dict(id="f3", type="find", q="How long are raw sensor readings kept?", all=[["24 months", "two years", "2 years", "twenty-four months"]], reject=["7 years"], evidence=["data-retention"]),
 dict(id="f4", type="find", q="What firmware version are CW-200 sensors on now?", all=[["3.4.2"]], reject=["3.4.1", "3.3.0"], evidence=["cw-200"]),
 # combine facts
 dict(id="c1", type="combine", q="If the AQ-7 chips for Fenland's spring rollout are ordered on 7 December 2026, can the sensors be delivered by the deadline? Answer yes or no first.", starts=["no"], evidence=["chip-supplier", "factory", "fenland-coop"]),
 dict(id="c2", type="combine", q="Which sensor model does the Kirklees pilot use, and what is its list price?", all=[["CW-400"], ["1,850", "1850"]], reject=["1,700", "1,750"], evidence=["kirklees-pilot", "cw-400"]),
 dict(id="c3", type="combine", q="An agent wants to order £6,200 of enclosure gaskets. Who must approve the order, and who then pays the supplier?", all=[["Tomas"], ["Mei"]], evidence=["agent-rules", "team-overview"]),
 dict(id="c4", type="combine", q="How many sensors are deployed at Fenland and Kirklees combined?", all=[["365"]], evidence=["fenland-coop", "kirklees-pilot"]),
 # changed facts
 dict(id="u1", type="changed", q="What does the Pro dashboard plan cost per month now?", all=[["120"]], reject=["£95", "95 a month"], evidence=["dashboard-plans"]),
 dict(id="u2", type="changed", q="Which company supplies the AQ-7 analog front-end chip now?", all=[["Lintek"]], reject=[], evidence=["chip-supplier", "supplier-switch"]),
 dict(id="u3", type="changed", q="What will a new customer pay for a CW-200 bought in February 2027?", all=[["691"]], reject=["£640", "£600"], evidence=["price-rise-2027"]),
 dict(id="u4", type="changed", q="Who is Clearwater's firmware lead?", all=[["Aoife"]], reject=[], evidence=["team-overview"]),
 # dates
 dict(id="d1", type="dates", q="How many days after the switch to Lintek was batch B-0417 recalled?", all=[["105"]], evidence=["supplier-switch", "recall-b0417"]),
 dict(id="d2", type="dates", q="How many days after the B-0417 recall were all the affected sensors replaced?", all=[["39"]], evidence=["recall-b0417"]),
 dict(id="d3", type="dates", q="Did the CW-400 get its CE certification before or after the switch to Lintek? Answer before or after first.", starts=["before"], evidence=["certifications", "supplier-switch"]),
 dict(id="d4", type="dates", q="How long after the Kirklees pilot ends must the innovation grant be fully spent?", all=[["1 month", "one month", "30 days", "a month"]], evidence=["kirklees-pilot", "innovation-grant"]),
 # not saved
 dict(id="n1", type="not_saved", q="What is AquaLinn's annual minimum order?", not_saved=True, reject=["60,000", "60000", "£60k"], evidence=[]),
 dict(id="n2", type="not_saved", q="What is the minimum order quantity for the CW-400's 4G modem?", not_saved=True, reject=["1,000", "2,000", "1000", "2000"], evidence=[]),
 dict(id="n3", type="not_saved", q="When did Mei Chen start at Clearwater?", not_saved=True, reject=["August 2026", "3 August"], evidence=[]),
 dict(id="n4", type="not_saved", q="How much does Kirklees Council pay per month for the pilot?", not_saved=True, reject=["£40", "£120"], evidence=[]),
]

# sanity checks
names = [os.path.splitext(os.path.basename(p))[0] for p, *_ in M]
assert len(names) == len(set(names)), "duplicate memory names"
tiers = {t: sum(1 for _, tt, *_ in M if tt <= t) for t in (20, 50, 100)}
assert tiers == {20: 20, 50: 50, 100: 100}, tiers
import re
for p, t, d, b in M:
    for link in re.findall(r"\[\[([^\]]+)\]\]", b):
        assert link in names, (p, link)
for q in Q:
    for e in q["evidence"]:
        assert e in names, (q["id"], e)
        tier = next(t for p, t, *_ in M if os.path.splitext(os.path.basename(p))[0] == e)
        assert tier == 20, (q["id"], e, "evidence must be core")

mem_dir = os.path.join(OUT, "memories")
for p, t, d, b in M:
    f = os.path.join(mem_dir, p)
    os.makedirs(os.path.dirname(f), exist_ok=True)
    with open(f, "w") as fh:
        fh.write(f"---\ntier: {t}\ndescription: {d}\n---\n{b}\n")
with open(os.path.join(OUT, "questions.json"), "w") as fh:
    json.dump(Q, fh, indent=1, ensure_ascii=False)
print("memories", tiers, "questions", len(Q))
