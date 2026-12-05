# Lab environment root. State is local for now (git-ignored); remote state comes with CD.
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
  # No subscription_id here: nothing is planned or applied in CI.
}
