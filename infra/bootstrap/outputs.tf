# Identifiers, not secrets. They go into GitHub Actions secrets anyway, so they are masked in
# public run logs (see README, "Deploy from GitHub Actions").
output "lab_resource_group_name" {
  value = azurerm_resource_group.lab.name
}

output "tfstate_storage_account" {
  value = azurerm_storage_account.tfstate.name
}

output "plan_client_id" {
  value = azurerm_user_assigned_identity.plan.client_id
}

output "deploy_client_id" {
  value = azurerm_user_assigned_identity.deploy.client_id
}

output "plan_principal_id" {
  value = azurerm_user_assigned_identity.plan.principal_id
}

output "deploy_principal_id" {
  value = azurerm_user_assigned_identity.deploy.principal_id
}
