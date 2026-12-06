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
  enable_pg_subnet     = var.payrail_mode == "private"
  tags                 = local.tags
}

# Created with azapi to set environmentMode explicitly (API 2026-07-01; azurerm 5.x cannot): without it this
# subscription creates Express environments, which reject multiple revision mode. An environment's mode and
# network type cannot change: changing either, or enable_vnet, replaces it and its apps.
resource "azapi_resource" "environment" {
  type      = "Microsoft.App/managedEnvironments@2026-07-01"
  name      = "cae-azureboat-lab-frc"
  parent_id = data.azurerm_resource_group.lab.id
  location  = data.azurerm_resource_group.lab.location
  tags      = local.tags

  body = {
    properties = {
      environmentMode = "WorkloadProfiles"
      appLogsConfiguration = {
        destination               = "log-analytics"
        logAnalyticsConfiguration = { customerId = azurerm_log_analytics_workspace.lab.workspace_id }
      }
      # Serverless Consumption profile only: billed per use, no Dedicated profiles (no management fee).
      workloadProfiles = [{ name = "Consumption", workloadProfileType = "Consumption" }]
      # With a VNet the platform creates the named group for the load balancer and public IPs it manages
      # (billed); it is named so that teardown can prove it is gone (scripts/teardown-check.sh).
      vnetConfiguration           = var.enable_vnet ? { infrastructureSubnetId = module.network[0].aca_subnet_id } : null
      infrastructureResourceGroup = var.enable_vnet ? "rg-azureboat-lab-infra-frc" : null
    }
  }
  ignore_null_property = true

  # Write-only: the workspace key is sent but never stored in state or shown in plans.
  sensitive_body = {
    properties = {
      appLogsConfiguration = {
        logAnalyticsConfiguration = {
          sharedKey = azurerm_log_analytics_workspace.lab.primary_shared_key
        }
      }
    }
  }
  sensitive_body_version = {
    "properties.appLogsConfiguration.logAnalyticsConfiguration.sharedKey" = "1"
  }
}

module "smoke" {
  source = "../../modules/container_app"

  name                = "ca-azureboat-smoke"
  resource_group_name = data.azurerm_resource_group.lab.name
  environment_id      = azapi_resource.environment.id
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
