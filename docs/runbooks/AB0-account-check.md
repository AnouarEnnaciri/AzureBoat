# AB0 — Azure account and leftover-resource check (read-only)

**Rules for this runbook**

- Every command here only **reads**. Nothing is created, changed or deleted.
- Run in **PowerShell** on Windows (where your `az` login lives). If a command asks to install the
  `containerapp` CLI extension, accepting only changes your local CLI, not Azure.
- Before sharing any output (with anyone or in Git), remove subscription/tenant/object IDs, emails and
  IP addresses. The commands below are written so that most of them don't print IDs at all.
- Never run or share `az account get-access-token`, and don't open or paste files from `~/.azure`.

## 1. Tool versions

```powershell
wsl --version
wsl -l -v
git --version
docker version --format "client {{.Client.Version}} / server {{.Server.Version}}"
terraform version
az version -o table
gh --version
python --version
```

**What you are learning:** WSL2 runs a real Linux kernel next to Windows. Docker Desktop uses it as its engine.
Terraform and the Azure CLI are separate tools: Terraform declares the desired state; `az` queries and operates.

## 2. Which subscription am I using? (no IDs printed)

```powershell
az login            # only if not already signed in; opens a browser
az account list --query "[].{name:name, state:state, isDefault:isDefault}" -o table
az rest --method get --url "https://management.azure.com/subscriptions/{subscriptionId}?api-version=2022-12-01" `
  --query "{state:state, quotaId:subscriptionPolicies.quotaId, spendingLimit:subscriptionPolicies.spendingLimit}" -o table
```

`{subscriptionId}` is filled in by `az rest` from your current subscription, so the ID is never printed.

**What you are learning:** a **tenant** (Microsoft Entra ID) holds identities; a **subscription** is a billing and
access boundary inside it; **resource groups** are folders of resources inside a subscription. `quotaId` reveals
the offer type (for example a value containing `Students`). `spendingLimit = On` means the subscription is
disabled when the credit runs out, instead of charging a card.

## 3. Remaining credit and expiry (portal)

1. Azure portal → search **Education** → **Overview**: note the remaining credit / usage and the renewal countdown.
2. **View cost details** → Cost Management → **Cost analysis**, scope = your subscription.

Record in `docs/cost-model.md`: remaining credit (US$), expiry/renewal date.

## 4. Region restrictions

```powershell
az policy assignment list --disable-scope-strict-match `
  --query "[].{name:displayName, enforcement:enforcementMode}" -o table
```

Student subscriptions can also restrict regions in a way that only appears as an error at deployment time.
**Question for you:** do you remember why the PayRail demo ended up in Spain Central while the Terraform says
France Central? (For example a `RequestDisallowedByAzure` or quota error.) That answer drives the region choice.

## 5. Your role on the subscription (IDs masked)

```powershell
$me = az ad signed-in-user show --query id -o tsv
az role assignment list --assignee $me --all --query "[].{role:roleDefinitionName, scope:scope}" -o tsv |
  ForEach-Object { $_ -replace '/subscriptions/[0-9a-fA-F-]+', '/subscriptions/<sub-id>' }
```

If `az ad signed-in-user show` is blocked, use the portal: Subscription → **Access control (IAM)** → **Check access**.
AzureBoat's bootstrap (AB3/AB4) needs **Owner** or **User Access Administrator** to create role assignments.

## 6. Resource providers (needed later)

```powershell
"Microsoft.App","Microsoft.OperationalInsights","Microsoft.ManagedIdentity","Microsoft.Storage","Microsoft.Network","Microsoft.DBforPostgreSQL" |
  ForEach-Object { "{0,-32} {1}" -f $_, (az provider show -n $_ --query registrationState -o tsv) }
```

**What you are learning:** a subscription must be registered with a resource provider (`Microsoft.App` for
Container Apps) before it can create that type of resource. AzureRM provider 5.x no longer registers them
automatically.

## 7. Leftover resources (PayRail) and whether they still cost credit

```powershell
az group list --query "[].{name:name, location:location}" -o table
az resource list --query "[].{name:name, type:type, rg:resourceGroup, location:location}" -o table
az containerapp list --query "[].{name:name, rg:resourceGroup, location:location, status:properties.runningStatus, minReplicas:properties.template.scale.minReplicas}" -o table
az containerapp env list --query "[].{name:name, rg:resourceGroup, location:location}" -o table
az postgres flexible-server list --query "[].{name:name, rg:resourceGroup, state:state, sku:sku.name}" -o table
az monitor log-analytics workspace list --query "[].{name:name, rg:resourceGroup, retentionDays:retentionInDays, dailyCapGb:workspaceCapping.dailyQuotaGb}" -o table
az network public-ip list --query "[].{name:name, rg:resourceGroup, sku:sku.name}" -o table
```

Then in the portal: **Cost analysis** → view **Cost by resource**, period **Last 30 days**, and again for
**This month**. For each leftover resource, note whether cost is still accruing.

**What you are learning:** "stopped" is not "deleted". A stopped container app costs nothing for compute, but
its environment, a Log Analytics workspace (ingestion) or a database can still accrue charges.
**Do not delete anything in AB0.** Share the sanitized tables and we decide per resource.

## 8. Fill in

- `docs/status.md`: tool versions table.
- `docs/cost-model.md`: offer, remaining credit, expiry, spending limit, region, leftover-resource table.

## Explain back (AB0 definition of done)

Answer in your own words (out loud or in a few lines):

1. Tenant vs subscription vs resource group.
2. Why US$100 of credit doesn't mean "free", and what happens when it runs out with the spending limit on.
3. Roughly how many hours a month a 0.25 vCPU / 0.5 GiB container app can run inside the free grant, and why
   scaling to zero matters.
4. Why a budget alert is not a spending cap.
5. Why the PayRail Terraform didn't match the recorded demo, and why that matters for AzureBoat.
