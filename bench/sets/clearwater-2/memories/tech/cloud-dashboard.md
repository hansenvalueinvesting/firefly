---
tier: 50
date: 2026-06-10
description: How the cloud dashboard runs
---
# Cloud dashboard
The dashboard runs on AWS in the London region. Sensors send readings every 15 minutes: the CW-200 over LoRaWAN gateways, the CW-400 over 4G. Readings are stored in TimescaleDB and shown on the dashboard within a minute.
Daniel Okafor, 2026-06-10.
