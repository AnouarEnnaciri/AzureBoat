# Owner-run, local state (git-ignored, backed up privately). Owns everything the pipeline must not:
# both resource groups, the state storage, the GitHub identities and every role assignment.
terraform {
  required_version = "~> 1.17"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 5.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.7"
    }
  }
}

provider "azurerm" {
  features {}
  # Subscription comes from ARM_SUBSCRIPTION_ID (never committed).
  # Shared keys are disabled on the state account, so data-plane calls must use Entra ID.
  storage_use_azuread = true
}

data "azurerm_client_config" "current" {}

locals {
  tags = {
    project    = "azureboat"
    env        = "lab"
    managed_by = "terraform-bootstrap"
    expires    = var.expires
  }
}

resource "azurerm_resource_group" "lab" {
  name     = "rg-azureboat-lab-frc"
  location = var.location
  tags     = local.tags
}

resource "azurerm_resource_group" "tfstate" {
  name     = "rg-azureboat-tfstate-frc"
  location = var.location
  tags     = local.tags
}
