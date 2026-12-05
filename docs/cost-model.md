# AzureBoat — cost model

> Rule: **0 MAD of personal spending.** Azure credits are a cost too: they are tracked, not ignored.
> A budget alert is a notification, **not** a spending cap.

## Budget

| Item | Value | Source / status |
|---|---|---|
| Subscription offer | Azure for Students (`AzureForStudents_2018-01-01`), state Enabled | Verified 2026-12-05 via `az rest` |
| Original allowance | US$100 | Owner statement |
| Remaining credit | not published (2026-12-05) | Owner statement from the Education hub (AB0) |
| Credit expiry / renewal date | not published | Education hub → Overview (AB0) |
| Spending limit | **On** | Verified 2026-12-05 via `subscriptionPolicies.spendingLimit` |
| **AzureBoat credit budget** | **≤ US$10** | Owner decision 2026-12-05; effective only after remaining credit is verified and the owner approves |
| Budget alerts | 25 % / 50 % / 90 % of the AzureBoat budget | Created at the AB3 cost gate, with approval (not in AB0) |
| Region | **France Central** (tentative) | Allowed by the subscription policy (allowed: Austria East, Spain Central, France Central, Switzerland North, Belgium Central; verified 2026-12-05). Capacity/quota for Container Apps and PostgreSQL still to be checked at the AB3 and AB6 cost gates. |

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

Inventory taken 2026-12-05 (read-only). **Nothing was deleted or modified.** Costs are Azure Cost Management
"actual cost", last 30 days, total **US$0.35**.

| Resource | Region | State | Cost, last 30 days | Still accruing? | Owner decision |
|---|---|---|---|---|---|
| Private DNS zone `private.payrail.postgres...` (+ VNet link) | global | exists | US$0.25 | Yes, a small fixed monthly zone fee | Keep for now (2026-12-05); review cleanup before AB3; free PostgreSQL allowance must be available before AB6 |
| PostgreSQL Flexible `pg-payrail-*` (B1ms, 32 GB) | Spain Central | **Ready (running)** | US$0.00 (inside the free-service hours) | Free only while the 12-month free-service window lasts; it also uses the only free B1ms allowance | Keep for now (2026-12-05); review cleanup before AB3; free PostgreSQL allowance must be available before AB6 |
| Container App `ca-payrail-backend` (0.5 vCPU, min 1) | Spain Central | Stopped | US$0.06 | No | Keep for now (2026-12-05); review cleanup before AB3; free PostgreSQL allowance must be available before AB6 |
| Container App `ca-payrail-frontend` (0.25 vCPU, min 0) | Spain Central | Stopped | US$0.03 | No | Keep for now (2026-12-05); review cleanup before AB3; free PostgreSQL allowance must be available before AB6 |
| Container Apps environments `cae-payrail-netcheck`, `cae-payrail-std` | Spain Central | exist | none shown | No known fixed cost on the Consumption plan | Keep for now (2026-12-05); review cleanup before AB3; free PostgreSQL allowance must be available before AB6 |
| Log Analytics `log-payrail-spaincentral` (30 days, no daily cap) | Spain Central | exists | none shown | Only if apps log again | Keep for now (2026-12-05); review cleanup before AB3; free PostgreSQL allowance must be available before AB6 |
| VNet `vnet-payrail-spaincentral`, Network Watcher | Spain Central / France Central | exist | none shown | No | Keep for now (2026-12-05); review cleanup before AB3; free PostgreSQL allowance must be available before AB6 |
| ACR `acrpayraild2f3d4fc`, app `ca-payrail-smoke` | n/a | **already deleted** (still in last month's cost: US$0.01) | | No | n/a |

Note: the PayRail Terraform targeted France Central, but the running resources are in Spain Central, built by hand.
The France Central resource group `rg-payrail-learning` therefore holds only Spain Central resources.

## Per-milestone estimate vs observed

| Milestone | Resources | Estimate | Observed (next-day Cost analysis) | Teardown verified |
|---|---|---|---|---|
| AB0–AB2 | none | US$0 | | n/a |
| AB3 | Container Apps env + 1 app (min 0), Log Analytics (capped) | ≈ US$0 (within grants) | | |
| AB4 | + storage account (state, plans), managed identities | < US$0.10 / month (estimate) | | |
| AB5 | + VNet, NSG, VNet-integrated environment | Unknown, measure with a short run | | |
| AB6 | + PostgreSQL B1ms, private DNS zone | ≈ US$0 if the 12-month free service applies | | |
