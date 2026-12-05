# GitHub Actions identities. No secrets: each identity trusts exactly one GitHub Environment of this
# repository through a federated credential. Neither can create role assignments; only this
# owner-run configuration can.

locals {
  github_issuer   = "https://token.actions.githubusercontent.com"
  github_audience = "api://AzureADTokenExchange"

  state_containers = {
    tfstate = azurerm_storage_container.tfstate.id
    plans   = azurerm_storage_container.plans.id
  }
}

# --- Plan identity: Environment lab-plan (main only, no reviewer).
# Read-only on infrastructure (Reader) but NOT on state: Storage Blob Data Contributor lets it write and
# delete state and saved plans. Required for the state lock (blob lease) and the plan upload. Mitigated by
# blob versioning/soft delete and by the apply job's SHA-256 check of the saved plan (see README).
resource "azurerm_user_assigned_identity" "plan" {
  name                = "id-azureboat-plan"
  resource_group_name = azurerm_resource_group.tfstate.name
  location            = azurerm_resource_group.tfstate.location
  tags                = local.tags
}

resource "azurerm_federated_identity_credential" "plan" {
  name                      = "github-environment-lab-plan"
  user_assigned_identity_id = azurerm_user_assigned_identity.plan.id
  issuer                    = local.github_issuer
  audience                  = [local.github_audience]
  subject                   = "${var.github_subject_prefix}:environment:lab-plan"
}

resource "azurerm_role_assignment" "plan_reader_lab" {
  scope                = azurerm_resource_group.lab.id
  role_definition_name = "Reader"
  principal_id         = azurerm_user_assigned_identity.plan.principal_id
  principal_type       = "ServicePrincipal"
}

# Created only once a real AuthorizationFailed has shown which read action is missing (S8).
resource "azurerm_role_definition" "plan_refresh" {
  count = length(var.plan_extra_read_actions) > 0 ? 1 : 0

  name              = "AzureBoat Terraform plan refresh"
  description       = "Read-only actions the Terraform plan identity needs beyond Reader."
  scope             = azurerm_resource_group.lab.id
  assignable_scopes = [azurerm_resource_group.lab.id]

  permissions {
    actions = var.plan_extra_read_actions
  }
}

resource "azurerm_role_assignment" "plan_refresh_lab" {
  count = length(var.plan_extra_read_actions) > 0 ? 1 : 0

  scope              = azurerm_resource_group.lab.id
  role_definition_id = azurerm_role_definition.plan_refresh[0].role_definition_resource_id
  principal_id       = azurerm_user_assigned_identity.plan.principal_id
  principal_type     = "ServicePrincipal"
}

resource "azurerm_role_assignment" "plan_blob" {
  for_each = local.state_containers

  scope                = each.value
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = azurerm_user_assigned_identity.plan.principal_id
  principal_type       = "ServicePrincipal"
}

# --- Deploy identity: Environment lab (main only, owner approval). Changes the lab, nothing else.
resource "azurerm_user_assigned_identity" "deploy" {
  name                = "id-azureboat-deploy"
  resource_group_name = azurerm_resource_group.tfstate.name
  location            = azurerm_resource_group.tfstate.location
  tags                = local.tags
}

resource "azurerm_federated_identity_credential" "deploy" {
  name                      = "github-environment-lab"
  user_assigned_identity_id = azurerm_user_assigned_identity.deploy.id
  issuer                    = local.github_issuer
  audience                  = [local.github_audience]
  subject                   = "${var.github_subject_prefix}:environment:lab"
}

# Contributor has no Microsoft.Authorization/*/write: the pipeline can never grant itself more.
resource "azurerm_role_assignment" "deploy_contributor_lab" {
  scope                = azurerm_resource_group.lab.id
  role_definition_name = "Contributor"
  principal_id         = azurerm_user_assigned_identity.deploy.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_role_assignment" "deploy_blob" {
  for_each = local.state_containers

  scope                = each.value
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = azurerm_user_assigned_identity.deploy.principal_id
  principal_type       = "ServicePrincipal"
}

# --- Owner: subscription Owner is a control-plane role and grants no blob data access.
# Needed for local plans, drills (S9) and lock recovery.
resource "azurerm_role_assignment" "owner_state_blob" {
  scope                = azurerm_storage_container.tfstate.id
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = data.azurerm_client_config.current.object_id
}
