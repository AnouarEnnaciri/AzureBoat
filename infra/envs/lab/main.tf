# Lab environment. The resource group comes from infra/bootstrap and is only read here.
locals {
  tags = {
    project    = "azureboat"
    env        = "lab"
    managed_by = "terraform"
    expires    = var.expires
  }
}

data "azurerm_resource_group" "lab" {
  name = var.resource_group_name
}

resource "azurerm_log_analytics_workspace" "lab" {
  name                = "log-azureboat-lab-frc"
  resource_group_name = data.azurerm_resource_group.lab.name
  location            = data.azurerm_resource_group.lab.location
  sku                 = "PerGB2018"
  retention_in_days   = 30
  daily_quota_gb      = 0.1
  tags                = local.tags
}

module "network" {
  source = "../../modules/network"
  count  = var.enable_vnet ? 1 : 0

  vnet_name            = "vnet-azureboat-lab-frc"
  nsg_name             = "nsg-azureboat-lab-aca-frc"
  resource_group_name  = data.azurerm_resource_group.lab.name
  location             = data.azurerm_resource_group.lab.location
  block_outbound_https = var.block_outbound_https
  tags                 = local.tags
}

# An environment's network type cannot change: toggling enable_vnet replaces it and its apps.
resource "azurerm_container_app_environment" "lab" {
  name                       = "cae-azureboat-lab-frc"
  resource_group_name        = data.azurerm_resource_group.lab.name
  location                   = data.azurerm_resource_group.lab.location
  logs_destination           = "log-analytics"
  log_analytics_workspace_id = azurerm_log_analytics_workspace.lab.id
  infrastructure_subnet_id   = var.enable_vnet ? module.network[0].aca_subnet_id : null
  tags                       = local.tags

  # With a VNet the platform creates this group for the load balancer and public IPs it manages (billed).
  # It is named here so that teardown can prove it is gone (scripts/teardown-check.sh).
  infrastructure_resource_group_name = var.enable_vnet ? "rg-azureboat-lab-infra-frc" : null

  # Serverless Consumption profile only: billed per use, no Dedicated profiles (no management fee).
  workload_profile {
    name                  = "Consumption"
    workload_profile_type = "Consumption"
  }
}

module "smoke" {
  source = "../../modules/container_app"

  name                = "ca-azureboat-smoke"
  resource_group_name = data.azurerm_resource_group.lab.name
  environment_id      = azurerm_container_app_environment.lab.id
  image               = var.image
  tags                = local.tags

  target_port = var.target_port

  env = merge(
    var.app_env == "" ? {} : { APP_ENV = var.app_env },
    { IMAGE_DIGEST = split("@", var.image)[1] },
    var.dependency_host == "" ? {} : {
      DEPENDENCY_HOST = var.dependency_host
      DEPENDENCY_PORT = tostring(var.dependency_port)
    },
  )
}
