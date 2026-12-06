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

resource "azurerm_subnet" "aca" {
  name                 = "snet-aca"
  resource_group_name  = var.resource_group_name
  virtual_network_name = azurerm_virtual_network.this.name
  address_prefixes     = [var.aca_subnet_prefix]

  delegation {
    name = "container-apps"

    service_delegation {
      name    = "Microsoft.App/environments"
      actions = ["Microsoft.Network/virtualNetworks/subnets/join/action"]
    }
  }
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

resource "azurerm_subnet_network_security_group_association" "aca" {
  subnet_id                 = azurerm_subnet.aca.id
  network_security_group_id = azurerm_network_security_group.aca.id
}

output "aca_subnet_id" {
  description = "Subnet ID, available only once the NSG is associated."
  value       = azurerm_subnet_network_security_group_association.aca.subnet_id
}
