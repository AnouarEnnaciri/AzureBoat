# Owner-run, local state. Creates only the lab resource group; workloads never create or delete it.
terraform {
  required_version = "~> 1.17"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 5.0"
    }
  }
}

provider "azurerm" {
  features {}
  # Subscription comes from ARM_SUBSCRIPTION_ID (never committed).
}

variable "location" {
  type    = string
  default = "francecentral"
}

variable "expires" {
  description = "Review date for this resource group (YYYY-MM-DD)."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{4}-[0-9]{2}-[0-9]{2}$", var.expires))
    error_message = "expires must be YYYY-MM-DD."
  }
}

resource "azurerm_resource_group" "lab" {
  name     = "rg-azureboat-lab-frc"
  location = var.location

  tags = {
    project    = "azureboat"
    env        = "lab"
    managed_by = "terraform-bootstrap"
    expires    = var.expires
  }
}

output "lab_resource_group_name" {
  value = azurerm_resource_group.lab.name
}
