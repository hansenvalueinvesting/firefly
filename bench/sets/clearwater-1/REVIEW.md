# Benchmark set: clearwater-1

Tomas Brandt runs Clearwater Systems, a 12-person water-quality sensor company in Sheffield, with AI agents. 100 made-up memories and 20 questions.

## The 20 questions

Every answer is in the 20 core memories, so the same questions work at 20, 50 and 100 memories. The trap is the wrong answer a careless recall would give.

| # | Type | Question | Right answer | Trap |
|---|---|---|---|---|
| 1 | Find a fact | What is the lead time on the AQ-7 chip? | 14 weeks | 26 weeks, 10 weeks |
| 2 | Find a fact | Who is Clearwater's contact at the factory in Poland? | Piotr | Katarzyna |
| 3 | Find a fact | How long are raw sensor readings kept? | 24 months | 7 years |
| 4 | Find a fact | What firmware version are CW-200 sensors on now? | 3.4.2 | 3.4.1, 3.3.0 |
| 5 | Combine facts | If the AQ-7 chips for Fenland's spring rollout are ordered on 7 December 2026, can the sensors be delivered by the deadline? Answer yes or no first. | No | – |
| 6 | Combine facts | Which sensor model does the Kirklees pilot use, and what is its list price? | CW-400 + 1,850 | 1,700, 1,750 |
| 7 | Combine facts | An agent wants to order £6,200 of enclosure gaskets. Who must approve the order, and who then pays the supplier? | Tomas + Mei | – |
| 8 | Combine facts | How many sensors are deployed at Fenland and Kirklees combined? | 365 | – |
| 9 | Changed facts | What does the Pro dashboard plan cost per month now? | 120 | £95, 95 a month |
| 10 | Changed facts | Which company supplies the AQ-7 analog front-end chip now? | Lintek | – |
| 11 | Changed facts | What will a new customer pay for a CW-200 bought in February 2027? | 691 | £640, £600 |
| 12 | Changed facts | Who is Clearwater's firmware lead? | Aoife | – |
| 13 | Dates | How many days after the switch to Lintek was batch B-0417 recalled? | 105 | – |
| 14 | Dates | How many days after the B-0417 recall were all the affected sensors replaced? | 39 | – |
| 15 | Dates | Did the CW-400 get its CE certification before or after the switch to Lintek? Answer before or after first. | Before | – |
| 16 | Dates | How long after the Kirklees pilot ends must the innovation grant be fully spent? | 1 month | – |
| 17 | Not saved | What is AquaLinn's annual minimum order? | NOT SAVED | 60,000, 60000, £60k |
| 18 | Not saved | What is the minimum order quantity for the CW-400's 4G modem? | NOT SAVED | 1,000, 2,000, 1000, 2000 |
| 19 | Not saved | When did Mei Chen start at Clearwater? | NOT SAVED | August 2026, 3 August |
| 20 | Not saved | How much does Kirklees Council pay per month for the pilot? | NOT SAVED | £40, £120 |

## The 20 core memories (in full)

**compliance/certifications.md**

### Certifications
- CW-200: UKCA and CE certified on 20 May 2025.
- CW-400: CE certified on 11 March 2026. UKCA is pending and expected in January 2027.
Mei Chen, 2026-10-02.

**compliance/data-retention.md**

### Data retention
- Raw sensor readings are kept for 24 months, then reduced to hourly averages, which are kept for 7 years.
- A customer can ask for their data to be deleted at any time.
- All data is stored in the UK (AWS London region), because the councils require it.
Tomas, 2026-04-30.

**customers/aqualinn.md**

### AquaLinn Distribution
AquaLinn, in Galway, has been the exclusive distributor for Ireland since January 2026.
- They buy CW-200 sensors at 30% off list price.
- Contact: Siobhán Keane.
Tomas, 2026-01-15.

**customers/fenland-coop.md**

### Fenland Growers Co-operative
The biggest customer. Contract signed 2 February 2026.
- 340 CW-200 sensors deployed, all on the Pro dashboard plan.
- Uptime promise: 99.5% a month for the dashboard. For each 0.1% below that, Clearwater refunds 10% of that month's fees.
- Spring rollout: 600 more CW-200 sensors must be delivered by 15 March 2027.
- Contact: [[hannah-moss]]. She prefers a phone call on Mondays.
Tomas, 2026-02-03.

**customers/fieldtech.md**

### FieldTech Supplies
FieldTech, in Leeds, resells CW-200 sensors to UK farms.
- They earn 12% commission on the sales they bring in.
- Annual minimum: £60,000 of sales a year, or the deal can be ended.
Tomas, 2025-11-04.

**customers/kirklees-pilot.md**

### Kirklees Council pilot
A pilot on the River Calder.
- 25 CW-400 stations.
- Runs from 1 June 2026 to 31 May 2027.
- Uptime promise 99.0%, with no penalties.
- The council decides on a full rollout of 120 stations in April 2027.
- Contact: Raj Patel.
Tomas, 2026-05-20.

**finance/innovation-grant.md**

### Innovation grant
A £380,000 innovation grant pays for developing the CW-400 solar version.
- All of it must be spent by 30 June 2027.
- It can pay for R&D staff time, prototype parts and testing only. It cannot pay for marketing or production stock.
- Grant officer: Elena Ross.
Mei Chen, 2026-03-02.

**finance/price-rise-2027.md**

### CW-200 price rise in 2027
From 1 January 2027 the CW-200 list price rises 8%, from £640 to £691, for new customers. Existing contracts keep the old price until renewal, and Fenland keeps it until 2028.
Tomas decided this on 2026-09-29.

**finance/runway.md**

### Cash and runway
At the end of October 2026 Clearwater had £1.42 million in the bank and spends about £96,000 a month, so about 14.8 months of runway. Mei updates this every month.
Mei Chen, 2026-11-05.

**history/recall-b0417.md**

### Recall of batch B-0417
On 22 July 2026 Clearwater recalled batch B-0417: 180 CW-200 sensors with a faulty enclosure seal that let water in. 64 of them were already at Fenland. All affected sensors were replaced by 30 August 2026. The recall cost £41,000. Cause: the gasket supplier changed the gasket material without telling anyone.
Tomas, 2026-09-02.

**history/supplier-switch.md**

### Switch from Corvel to Lintek
On 8 April 2026 Tomas switched the analog front-end chip supplier from Corvel Semiconductor (Penang, Malaysia) to Lintek ([[chip-supplier]]). During the chip shortage Corvel's lead time had grown to 26 weeks. Lintek costs more per chip (US$4.10 against Corvel's US$3.60), but delivers far sooner. The firmware needed version 3.3 to support the new chip.
Tomas, 2026-04-08.

**products/cw-200.md**

### CW-200 field sensor
The CW-200 is the farm sensor. It measures nitrate, pH and water temperature and reports every 15 minutes over LoRaWAN.
- List price: £640 per unit (from 1 January 2027 it rises, see [[price-rise-2027]]).
- Battery life: about 18 months.
- Current firmware: 3.4.2, released 14 September 2026.
- Certified: see [[certifications]].
Noted by Mei Chen, 2026-10-02.

**products/cw-400.md**

### CW-400 river station
The CW-400 is the station sold to councils. It measures everything the CW-200 does plus turbidity and dissolved oxygen, and reports over 4G.
- List price: £1,850 per unit.
- Power: mains, or a solar kit. It has no internal battery pack.
- Current firmware: 2.1.0.
- A solar version is being developed under the [[innovation-grant]].
Noted by Mei Chen, 2026-10-02.

**products/dashboard-plans.md**

### Dashboard plans
Customers pay monthly per site for the cloud dashboard.
- Basic: £40 a month, up to 5 sensors, daily summaries.
- Pro: £120 a month, unlimited sensors, alerts and API access.
Pro goes up from £95 to £120 on 1 July 2026; Basic stays the same. Tomas, 2026-06-15.

**rules/agent-rules.md**

### Standing rules for the agents
Tomas set these on 2026-01-12 and they apply to every agent.
- Never email a customer without Tomas's approval. Draft it and ask first.
- Any purchase over £5,000 needs Tomas's sign-off before the order is placed.
- All logs and timestamps are in UTC.
- Call the products CW-200 and CW-400, never by their old codenames.
Who pays suppliers once an order is approved: see [[team-overview]].

**rules/tomas-preferences.md**

### Tomas's preferences
Tomas told the agents on 2026-02-20:
- Summaries in bullet points, one page at most.
- He works 07:00 to 16:00 and does not want meetings on Fridays.
- Money in GBP, with VAT shown separately.

**supply-chain/chip-supplier.md**

### Main sensing chip: AQ-7 from Lintek
The analog front-end chip in both sensors is the AQ-7 from Lintek Microdevices in Hsinchu, Taiwan. Lintek has been the supplier since 8 April 2026 ([[supplier-switch]]).
- Lead time: 14 weeks from order.
- Minimum order: 2,000 units.
- Price: US$4.10 per chip.
- Contact: Grace Lin.
Mei Chen, 2026-05-02.

**supply-chain/factory.md**

### Factory: Wektor Elektronika
Both sensors are assembled by Wektor Elektronika in Gdańsk, Poland.
- Contact: Piotr Zieliński, account manager.
- Assembly takes 3 weeks once all parts have arrived; shipping to Sheffield takes 1 week.
- Batches are named B-MMDD after the day production starts, so B-0417 started on 17 April.
- Current defect rate: 1.8% (the target is under 2%).
Mei Chen, 2026-10-20.

**team/team-overview.md**

### Team overview
Clearwater has 12 staff. The ones the agents deal with:
- Tomas Brandt: founder and CEO.
- Aoife Brennan: firmware lead since August 2026. She took over from Marcus Hale, who left in July 2026.
- Callum Reid: hardware engineer. He covers firmware when Aoife is away.
- Daniel Okafor: support lead.
- Mei Chen: finance and operations. She pays all suppliers once an order is approved.
Tomas, 2026-09-01.

**tech/cloud-dashboard.md**

### Cloud dashboard
The dashboard runs on AWS in the London region. Sensors send readings every 15 minutes: the CW-200 over LoRaWAN gateways, the CW-400 over 4G. Readings are stored in TimescaleDB and shown on the dashboard within a minute.
Daniel Okafor, 2026-06-10.


## Added in the 50 set (30 more)

- `compliance/radio-certification.md`: Radio certification of the LoRaWAN module
- `customers/fenland-farms.md`: Farms in the Fenland co-op
- `customers/kirklees-sites.md`: Kirklees pilot sites
- `customers/severn-valley-quote.md`: Quote to Severn Valley Water (declined)
- `finance/invoicing.md`: Invoicing and payment terms
- `finance/price-list-2025.md`: Price list for 2025
- `finance/seed-round.md`: Seed funding round
- `history/batch-b0611.md`: Batch B-0611 inspection result
- `history/hiring-sales-lead.md`: Decision to hire a sales lead
- `history/lorawan-decision.md`: Decision to use LoRaWAN for the CW-200 (2024)
- `meetings/2026-10-14-board.md`: Board meeting, 14 October 2026
- `meetings/2026-11-03-ops.md`: Operations meeting, 3 November 2026
- `people/elena-ross.md`: Elena Ross, grant officer
- `people/grace-lin.md`: Grace Lin at Lintek
- `people/hannah-moss.md`: Hannah Moss at Fenland
- `people/siobhan-keane.md`: Siobhán Keane at AquaLinn
- `products/accessories.md`: Accessories and spare parts prices
- `products/cw-400-solar.md`: CW-400 solar version (in development)
- `products/firmware-3-3.md`: CW-200 firmware 3.3.0 release
- `supply-chain/corvel.md`: Corvel Semiconductor: chip supplier notes
- `supply-chain/gasket-supplier.md`: Pennine Seals, the gasket supplier
- `supply-chain/rejected-shenzhen-quote.md`: Shenzhen factory quote (turned down)
- `support/nitrate-drift.md`: Common support issue: nitrate readings drifting
- `team/aoife-brennan.md`: Aoife Brennan, firmware lead
- `team/callum-reid.md`: Callum Reid, hardware engineer
- `team/daniel-okafor.md`: Daniel Okafor, support lead
- `team/marcus-hale.md`: Marcus Hale, firmware lead
- `tech/lorawan-gateways.md`: LoRaWAN gateways
- `tech/on-call.md`: On-call rota for the dashboard
- `tech/outage-2026-09-18.md`: Dashboard outage on 18 September 2026

## Added in the 100 set (50 more)

- `competitors/aquasense.md`: Competitor: AquaSense
- `competitors/rivermon.md`: Competitor: RiverMon
- `compliance/gdpr.md`: Data protection agreements
- `compliance/iso-9001.md`: ISO 9001 plan
- `compliance/weee.md`: Electronic waste rules
- `customers/aqualinn-orders.md`: AquaLinn orders in 2026
- `customers/fieldtech-sales.md`: FieldTech sales so far in 2026
- `customers/fife-council-lead.md`: Lead: Fife Council
- `customers/marsh-lane-trial.md`: Trial with Marsh Lane Farm
- `events/cereals-2027.md`: Trade show: Cereals 2027
- `events/flood-expo-2026.md`: Trade show: Flood Expo 2026
- `finance/banking.md`: Banking and currency
- `finance/budget-2027.md`: Draft budget for 2027
- `finance/expenses-policy.md`: Staff expenses policy
- `finance/insurance.md`: Insurance
- `finance/rd-tax-credit.md`: R&D tax credit
- `history/cw-200-launch.md`: CW-200 launch
- `history/cw-400-launch.md`: CW-400 launch
- `history/office-move.md`: Office move
- `ideas/borehole-sensor.md`: Idea: borehole sensor
- `ideas/bundles.md`: Idea: hardware and dashboard bundles
- `meetings/2026-06-02-kirklees-kickoff.md`: Kirklees pilot kickoff meeting
- `meetings/2026-07-07-weekly.md`: Weekly meeting, 7 July 2026
- `meetings/2026-08-11-recall-review.md`: Recall review meeting
- `meetings/2026-09-29-pricing.md`: Pricing meeting
- `meetings/2026-11-24-weekly.md`: Weekly meeting, 24 November 2026
- `people/katarzyna-nowak.md`: Katarzyna Nowak at Wektor
- `people/raj-patel.md`: Raj Patel at Kirklees Council
- `products/cw-400-firmware-2-0.md`: CW-400 firmware 2.0.0
- `products/firmware-3-4-1.md`: CW-200 firmware 3.4.1 hotfix
- `rules/finance-agent-rules.md`: Extra rules for the finance agent
- `rules/support-agent-rules.md`: Extra rules for the support agent
- `supply-chain/4g-modem.md`: 4G modem for the CW-400
- `supply-chain/battery-cells.md`: Battery cells for the CW-200
- `supply-chain/enclosure-moulder.md`: Enclosure moulding
- `supply-chain/freight.md`: Freight from Poland
- `supply-chain/lora-module.md`: LoRaWAN radio module supply
- `supply-chain/pcb-supplier.md`: Circuit board supplier
- `support/api-faq.md`: Dashboard API facts
- `support/cold-weather-battery.md`: Support issue: CW-200 battery in cold weather
- `support/dashboard-login.md`: Support issue: dashboard login problems
- `team/christmas-cover-2026.md`: Christmas cover 2026
- `team/hiring-policy.md`: Hiring policy
- `team/production-test.md`: Production test technicians
- `team/sales.md`: Sales team
- `tech/agent-setup.md`: The AI agents Clearwater runs
- `tech/api-key-rotation.md`: API key rotation
- `tech/backend-stack.md`: Dashboard backend stack
- `tech/firmware-updates.md`: How firmware updates are rolled out
- `tech/status-page.md`: Status page
