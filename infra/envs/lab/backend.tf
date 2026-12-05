# Remote state in the private bootstrap storage account, Entra ID auth only (no account keys).
# The account name is not committed: pass it at init time, e.g.
#   terraform init -backend-config="storage_account_name=<name from the bootstrap output>"
# Locally this uses your Azure CLI sign-in; in GitHub Actions it uses OIDC (ARM_USE_OIDC=true).
terraform {
  backend "azurerm" {
    container_name   = "tfstate"
    key              = "lab.tfstate"
    use_azuread_auth = true
  }
}
