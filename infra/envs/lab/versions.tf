# Lab environment root. State lives in the bootstrap storage account (backend.tf).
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
  # Subscription from ARM_SUBSCRIPTION_ID. The pipeline identities are scoped to resource groups and
  # cannot list or register subscription resource providers (done once by the owner).
  resource_provider_registrations = "none"
}
