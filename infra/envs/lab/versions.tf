# Minimal Terraform root so CI can run fmt/validate. Real resources arrive in AB3.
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
