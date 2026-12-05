# Remote state for infra/envs/lab, and a private container for saved plans awaiting approval.
# Entra ID only: Shared Key authorization is disabled, which also blocks account-key-signed SAS
# (account and service SAS). User delegation SAS still works: any principal holding a blob data role
# (Storage Blob Data Contributor includes generateUserDelegationKey) can mint one, valid at most 7 days
# and never broader than that principal's own access. Blobs are never public.

resource "random_string" "state_suffix" {
  length  = 6
  special = false
  upper   = false
}

#trivy:ignore:AVD-AZU-0012 GitHub-hosted runners have no fixed IP range; access needs Entra ID (no shared key, no account-key SAS) with a data role scoped to two containers.
resource "azurerm_storage_account" "tfstate" {
  name                = "stazboattf${random_string.state_suffix.result}"
  resource_group_name = azurerm_resource_group.tfstate.name
  location            = azurerm_resource_group.tfstate.location
  tags                = local.tags

  account_kind             = "StorageV2"
  account_tier             = "Standard"
  account_replication_type = "LRS"
  access_tier              = "Hot"

  min_tls_version                  = "TLS1_2"
  https_traffic_only_enabled       = true
  shared_access_key_enabled        = false
  default_to_oauth_authentication  = true
  allow_nested_items_to_be_public  = false
  cross_tenant_replication_enabled = false
  local_user_enabled               = false
  sftp_enabled                     = false
  # Second layer of platform-managed encryption, free; can only be set at creation.
  infrastructure_encryption_enabled = true

  network_rules {
    default_action = "Allow"
    bypass         = ["AzureServices"]
  }

  blob_properties {
    # A bad apply or a corrupted state can be recovered from an earlier version.
    versioning_enabled = true

    delete_retention_policy {
      days = 7
    }

    container_delete_retention_policy {
      days = 7
    }
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "azurerm_storage_container" "tfstate" {
  name                  = "tfstate"
  storage_account_id    = azurerm_storage_account.tfstate.id
  container_access_type = "private"

  lifecycle {
    prevent_destroy = true
  }
}

resource "azurerm_storage_container" "plans" {
  name                  = "plans"
  storage_account_id    = azurerm_storage_account.tfstate.id
  container_access_type = "private"
}

# Backstop: a plan that was never approved (or whose apply failed) is deleted after a day.
# Old state versions are kept for 30 days.
resource "azurerm_storage_management_policy" "tfstate" {
  storage_account_id = azurerm_storage_account.tfstate.id

  rule {
    name    = "expire-saved-plans"
    enabled = true

    filters {
      blob_types   = ["blockBlob"]
      prefix_match = ["plans/"]
    }

    actions {
      base_blob {
        delete_after_days_since_modification_greater_than = 1
      }
      version {
        delete_after_days_since_creation = 1
      }
    }
  }

  rule {
    name    = "expire-old-state-versions"
    enabled = true

    filters {
      blob_types   = ["blockBlob"]
      prefix_match = ["tfstate/"]
    }

    actions {
      version {
        delete_after_days_since_creation = 30
      }
    }
  }
}
