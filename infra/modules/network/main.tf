terraform {
  required_providers {
    azapi = {
      source = "Azure/azapi"
    }
    azurerm = {
      source = "hashicorp/azurerm"
    }
  }
}

variable "vnet_name" {
  type = string
}

variable "nsg_name" {
  type = string
}

variable "resource_group_name" {
  type = string
}

variable "location" {
  type = string
}

variable "address_space" {
  type    = string
  default = "10.70.0.0/16"
}

variable "aca_subnet_prefix" {
  description = "Container Apps infrastructure subnet. /27 is the minimum; it cannot be resized once an environment uses it."
  type        = string
  default     = "10.70.0.0/27"
}

variable "enable_pg_subnet" {
  description = "Add snet-pg, delegated to PostgreSQL flexible servers (AB6)."
  type        = bool
  default     = false
}

variable "pg_subnet_prefix" {
  description = "PostgreSQL subnet. /28 is the minimum for a flexible server."
  type        = string
  default     = "10.70.0.32/28"
}

variable "block_outbound_https" {
  description = "Fault drill: deny outbound TCP 443 from the subnet to the internet. Platform allows keep priority."
  type        = bool
  default     = false
}

variable "tags" {
  type    = map(string)
  default = {}
}

resource "azurerm_virtual_network" "this" {
  name                = var.vnet_name
  resource_group_name = var.resource_group_name
  location            = var.location
  address_space       = [var.address_space]
  tags                = var.tags
}

# Rules Microsoft documents for a workload profiles environment. The default NSG rules stay in place
# (there is no catch-all deny), so pulls from ghcr.io keep working. Public ingress of an external
# environment does not pass through this subnet and cannot be restricted here.
resource "azurerm_network_security_group" "aca" {
  name                = var.nsg_name
  resource_group_name = var.resource_group_name
  location            = var.location
  tags                = var.tags

  security_rule {
    name                       = "AllowLoadBalancerProbes"
    description                = "Azure Load Balancer health probes"
    priority                   = 100
    direction                  = "Inbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_address_prefix      = "AzureLoadBalancer"
    source_port_range          = "*"
    destination_address_prefix = var.aca_subnet_prefix
    destination_port_range     = "30000-32767"
  }

  security_rule {
    name                       = "AllowSubnetInternal"
    description                = "Traffic between components inside the environment subnet"
    priority                   = 100
    direction                  = "Outbound"
    access                     = "Allow"
    protocol                   = "*"
    source_address_prefix      = var.aca_subnet_prefix
    source_port_range          = "*"
    destination_address_prefix = var.aca_subnet_prefix
    destination_port_range     = "*"
  }

  security_rule {
    name                       = "AllowMicrosoftContainerRegistry"
    description                = "Platform system images"
    priority                   = 110
    direction                  = "Outbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_address_prefix      = var.aca_subnet_prefix
    source_port_range          = "*"
    destination_address_prefix = "MicrosoftContainerRegistry"
    destination_port_range     = "443"
  }

  security_rule {
    name                       = "AllowFrontDoorFirstParty"
    description                = "Dependency of Microsoft Container Registry"
    priority                   = 120
    direction                  = "Outbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_address_prefix      = var.aca_subnet_prefix
    source_port_range          = "*"
    destination_address_prefix = "AzureFrontDoor.FirstParty"
    destination_port_range     = "443"
  }

  security_rule {
    name                       = "AllowAzureDns"
    description                = "Azure-provided DNS"
    priority                   = 130
    direction                  = "Outbound"
    access                     = "Allow"
    protocol                   = "*"
    source_address_prefix      = var.aca_subnet_prefix
    source_port_range          = "*"
    destination_address_prefix = "168.63.129.16"
    destination_port_range     = "53"
  }

  dynamic "security_rule" {
    for_each = var.block_outbound_https ? [1] : []

    content {
      name                       = "DrillDenyOutboundHttps"
      description                = "Fault drill only"
      priority                   = 200
      direction                  = "Outbound"
      access                     = "Deny"
      protocol                   = "Tcp"
      source_address_prefix      = var.aca_subnet_prefix
      source_port_range          = "*"
      destination_address_prefix = "Internet"
      destination_port_range     = "443"
    }
  }
}

# azapi keeps the singular "addressPrefix"; azurerm 5.x only sends "addressPrefixes".
resource "azapi_resource" "aca_subnet" {
  type      = "Microsoft.Network/virtualNetworks/subnets@2024-05-01"
  name      = "snet-aca"
  parent_id = azurerm_virtual_network.this.id

  body = {
    properties = {
      addressPrefix = var.aca_subnet_prefix
      delegations = [{
        name       = "container-apps"
        properties = { serviceName = "Microsoft.App/environments" }
      }]
      networkSecurityGroup = { id = azurerm_network_security_group.aca.id }
    }
  }
}

output "aca_subnet_id" {
  description = "ID of the delegated subnet, with the NSG attached."
  value       = azapi_resource.aca_subnet.id
}

# Delegated subnet for the PostgreSQL flexible server (private access, no public endpoint).
resource "azapi_resource" "pg_subnet" {
  count     = var.enable_pg_subnet ? 1 : 0
  type      = "Microsoft.Network/virtualNetworks/subnets@2024-05-01"
  name      = "snet-pg"
  parent_id = azurerm_virtual_network.this.id

  body = {
    properties = {
      addressPrefix = var.pg_subnet_prefix
      delegations = [{
        name       = "postgres"
        properties = { serviceName = "Microsoft.DBforPostgreSQL/flexibleServers" }
      }]
    }
  }

  # Subnets of one VNet are written one at a time; a parallel write fails with AnotherOperationInProgress.
  depends_on = [azapi_resource.aca_subnet]
}

output "vnet_id" {
  value = azurerm_virtual_network.this.id
}

output "pg_subnet_id" {
  description = "ID of the PostgreSQL subnet, or null when it is not enabled."
  value       = one(azapi_resource.pg_subnet[*].id)
}
