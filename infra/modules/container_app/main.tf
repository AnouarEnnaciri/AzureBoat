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

  template {
    min_replicas = 0
    max_replicas = 1

    http_scale_rule {
      name                = "http-scaler"
      concurrent_requests = "10"
    }

    container {
      name   = "app"
      image  = var.image
      cpu    = 0.25
      memory = "0.5Gi"

      dynamic "env" {
        for_each = var.env
        content {
          name  = env.key
          value = env.value
        }
      }

      liveness_probe {
        transport = "HTTP"
        port      = var.target_port
        path      = "/healthz"
      }

      readiness_probe {
        transport = "HTTP"
        port      = var.target_port
        path      = "/readyz"
      }
    }
  }

  ingress {
    external_enabled = true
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
