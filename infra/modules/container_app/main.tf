variable "name" {
  type = string
}

variable "resource_group_name" {
  type = string
}

variable "environment_id" {
  type = string
}

variable "image" {
  description = "Image pinned by digest: registry/repo@sha256:<64 hex>."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9./_-]+@sha256:[a-f0-9]{64}$", var.image))
    error_message = "image must be pinned by digest (…@sha256:<64 hex>)."
  }
}

variable "target_port" {
  type    = number
  default = 8000
}

variable "env" {
  description = "Plain (non-secret) environment variables."
  type        = map(string)
  default     = {}
}

variable "external_ingress" {
  description = "false = reachable only from inside the environment (internal FQDN)."
  type        = bool
  default     = true
}

variable "min_replicas" {
  description = "0 = scale to zero."
  type        = number
  default     = 0
}

variable "cpu" {
  type    = number
  default = 0.25
}

variable "memory" {
  type    = string
  default = "0.5Gi"
}

variable "liveness_path" {
  type    = string
  default = "/healthz"
}

variable "readiness_path" {
  type    = string
  default = "/readyz"
}

variable "startup_path" {
  description = "Optional startup probe path for slow starters (JVM). null = none."
  type        = string
  default     = null
}

variable "secrets" {
  description = "App secrets by name. Values never leave state/plan: sensitive."
  type        = map(string)
  default     = {}
  sensitive   = true
}

variable "secret_env" {
  description = "Environment variable name -> secret name."
  type        = map(string)
  default     = {}
}

variable "command" {
  description = "Override the container entrypoint (null = image default)."
  type        = list(string)
  default     = null
}

variable "secret_volume_path" {
  description = "Mount every app secret as a file in this directory (one file per secret). null = no volume."
  type        = string
  default     = null
}

variable "tags" {
  type    = map(string)
  default = {}
}

resource "azurerm_container_app" "this" {
  name                         = var.name
  resource_group_name          = var.resource_group_name
  container_app_environment_id = var.environment_id
  # Multiple: earlier revisions stay active with 0 % traffic (scaled to zero, no cost), so rollback.yml
  # can move traffic back to one in seconds.
  revision_mode         = "Multiple"
  workload_profile_name = "Consumption"
  tags                  = var.tags

  dynamic "secret" {
    for_each = nonsensitive(toset(keys(var.secrets)))
    content {
      name  = secret.value
      value = var.secrets[secret.value]
    }
  }

  template {
    min_replicas = var.min_replicas
    max_replicas = 1

    http_scale_rule {
      name                = "http-scaler"
      concurrent_requests = "10"
    }

    container {
      name   = "app"
      image  = var.image
      cpu    = var.cpu
      memory = var.memory

      dynamic "env" {
        for_each = var.env
        content {
          name  = env.key
          value = env.value
        }
      }

      # Container Apps does not create a revision when only a secret changes, so a running replica would keep the
      # old value. A short fingerprint of all secrets as a plain env var makes a secret change a template change
      # (new revision). Not reversible: the secrets include high-entropy passwords.
      dynamic "env" {
        for_each = length(var.secrets) == 0 ? [] : [1]
        content {
          name  = "SECRETS_FINGERPRINT"
          value = substr(nonsensitive(sha256(jsonencode(var.secrets))), 0, 12)
        }
      }

      dynamic "env" {
        for_each = var.secret_env
        content {
          name        = env.key
          secret_name = env.value
        }
      }

      command = var.command

      dynamic "startup_probe" {
        for_each = var.startup_path == null ? [] : [var.startup_path]
        content {
          transport               = "HTTP"
          port                    = var.target_port
          path                    = startup_probe.value
          interval_seconds        = 5
          failure_count_threshold = 30
        }
      }

      liveness_probe {
        transport = "HTTP"
        port      = var.target_port
        path      = var.liveness_path
      }

      readiness_probe {
        transport = "HTTP"
        port      = var.target_port
        path      = var.readiness_path
      }

      dynamic "volume_mounts" {
        for_each = var.secret_volume_path == null ? [] : [var.secret_volume_path]
        content {
          name = "secrets"
          path = volume_mounts.value
        }
      }
    }

    dynamic "volume" {
      for_each = var.secret_volume_path == null ? [] : [1]
      content {
        name         = "secrets"
        storage_type = "Secret"
      }
    }
  }

  ingress {
    external_enabled = var.external_ingress
    target_port      = var.target_port
    transport        = "http"

    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  # traffic_weight is managed: after an emergency traffic shift the next release restores "latest
  # revision 100 %". The API returns the two scale timings empty although they are applied.
  lifecycle {
    ignore_changes = [
      template[0].cooldown_period_in_seconds,
      template[0].polling_interval_in_seconds,
    ]
  }
}

output "id" {
  value = azurerm_container_app.this.id
}

output "fqdn" {
  value = azurerm_container_app.this.ingress[0].fqdn
}

output "latest_revision_name" {
  value = azurerm_container_app.this.latest_revision_name
}
