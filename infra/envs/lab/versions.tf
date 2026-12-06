# Lab environment root. State lives in the bootstrap storage account (backend.tf).
terraform {
  required_version = "~> 1.17"

  required_providers {
    azapi = {
      source  = "Azure/azapi"
      version = "2.14.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.7"
    }
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 5.0"
    }
  }
}

provider "azurerm" {
  features {}
  # Subscription from ARM_SUBSCRIPTION_ID. The pipeline identities are scoped to resource groups and
  # cannot list or register subscription resource providers (done once by the owner).
  resource_provider_registrations = "none"
}

# Used only for the Container Apps subnet (modules/network). Authenticates with the same ARM_*
# variables as azurerm.
provider "azapi" {
  skip_provider_registration = true
}
