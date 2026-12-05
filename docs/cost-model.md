# AzureBoat — cost model

> Rule: **0 MAD of personal spending.** Azure credits are a cost too: they are tracked, not ignored.
> A budget alert is a notification, **not** a spending cap.

## Budget

| Item | Value | Source / status |
|---|---|---|
| Subscription offer | Azure for Students (owner statement) | `quotaId` to confirm in AB0 |
| Original allowance | US$100 | Owner statement |
| Remaining credit | not published (2026-12-05) | Owner statement from the Education hub (AB0) |
| Credit expiry / renewal date | _TBD_ | Education hub → Overview (AB0) |
| Spending limit | _TBD_ (`On` expected) | `subscriptionPolicies.spendingLimit` (AB0) |
| **AzureBoat credit budget** | **≤ US$10** | Owner decision 2026-12-05; effective only after remaining credit is verified and the owner approves |
| Budget alerts | 25 % / 50 % / 90 % of the AzureBoat budget | Created at the AB3 cost gate, with approval (not in AB0) |
| Region | _TBD_ (France Central proposed) | AB0 check |

## Free allowances relied on (verified in documentation on 2026-12-05; confirm in the subscription)

| Service | Allowance | Notes |
|---|---|---|
| Container Apps (Consumption) | 180,000 vCPU-s, 360,000 GiB-s, 2 M requests / month / subscription | ≈ 200 h/month for a 0.25 vCPU / 0.5 GiB app; scaled to zero = no consumption charge |
| Log Analytics (Analytics tier) | First 5 GB / month per billing account; 31 days retention included | Daily cap planned at 0.1 GB |
| PostgreSQL Flexible Server B1MS | 750 h, 32 GB storage, 32 GB backup, **12 months** (student free services) | Must check the 12-month window is still open for this subscription |

## Prices outside the free allowances (fill from the Azure Pricing Calculator, chosen region)

| Meter | Unit price (USD) | Calculator date |
|---|---|---|
| Container Apps active vCPU | _per second_ | |
| Container Apps active memory | _per GiB-second_ | |
| Container Apps idle vCPU / memory | | |
| Container Apps requests | _per million_ | |
| Log Analytics ingestion (Analytics) | _per GB_ | |
| Storage account (LRS, hot) | _per GB-month + operations_ | |
| PostgreSQL Flexible B1ms compute | _per hour_ | |
| PostgreSQL storage | _per GB-month_ | |
| Private DNS zone | _per zone-month + queries_ | |
| Metric alert rule | _per rule-month_ | |

## Existing resources found in AB0 (PayRail leftovers)

Fill from the AB0 runbook. **No deletion during AB0**; the owner decides per line.

| Resource type | Region | Running / state | Cost last 30 days | Still accruing? | Owner decision |
|---|---|---|---|---|---|
| | | | | | |

## Per-milestone estimate vs observed

| Milestone | Resources | Estimate | Observed (next-day Cost analysis) | Teardown verified |
|---|---|---|---|---|
| AB0–AB2 | none | US$0 | | n/a |
| AB3 | Container Apps env + 1 app (min 0), Log Analytics (capped) | ≈ US$0 (within grants) | | |
| AB4 | + storage account (state, plans), managed identities | < US$0.10 / month (estimate) | | |
| AB5 | + VNet, NSG, VNet-integrated environment | Unknown, measure with a short run | | |
| AB6 | + PostgreSQL B1ms, private DNS zone | ≈ US$0 if the 12-month free service applies | | |
