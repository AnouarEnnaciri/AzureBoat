variable "resource_group_name" {
  type    = string
  default = "rg-azureboat-lab-frc"
}

variable "image" {
  description = "Smoke image pinned by digest, from the CI publish job."
  type        = string
}

variable "expires" {
  description = "Review date for these resources (YYYY-MM-DD)."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{4}-[0-9]{2}-[0-9]{2}$", var.expires))
    error_message = "expires must be YYYY-MM-DD."
  }
}

variable "app_env" {
  description = "Value of APP_ENV. An empty string omits it (fault drill: the app must refuse to start)."
  type        = string
  default     = "lab"
}

variable "target_port" {
  description = "Ingress and probe port. The app listens on 8000; another value is a fault drill."
  type        = number
  default     = 8000
}

variable "dependency_host" {
  description = "Optional TCP dependency checked by /readyz. An empty string disables the check."
  type        = string
  default     = ""
}

variable "dependency_port" {
  type    = number
  default = 443
}

variable "alert_email" {
  description = "Address for the replica restart alert; empty disables alerting (no billed alert resources)."
  type        = string
  default     = ""
  sensitive   = true
}

variable "enable_vnet" {
  description = "Place the Container Apps environment in the lab VNet (billed load balancer and public IPs)."
  type        = bool
  default     = false
}

variable "block_outbound_https" {
  description = "Network fault drill: the NSG denies outbound TCP 443 to the internet."
  type        = bool
  default     = false

  validation {
    condition     = !var.block_outbound_https || var.enable_vnet
    error_message = "block_outbound_https needs enable_vnet = true."
  }
}

variable "payrail_mode" {
  description = "PayRail deployment: off (default), demo (non-VNet, external Neon Free PostgreSQL) or private (Azure PostgreSQL in the VNet; needs enable_vnet)."
  type        = string
  default     = "off"

  validation {
    condition     = contains(["off", "demo", "private"], var.payrail_mode)
    error_message = "payrail_mode must be off, demo or private."
  }

  validation {
    condition     = var.payrail_mode != "private" || var.enable_vnet
    error_message = "payrail_mode = private needs enable_vnet = true (PostgreSQL is private-access only)."
  }
}

variable "payrail_backend_image" {
  description = "PayRail backend image pinned by digest (registry/repo@sha256:<64 hex>). Required unless payrail_mode is off."
  type        = string
  default     = ""

  validation {
    condition     = var.payrail_mode == "off" || can(regex("^[a-z0-9./_-]+@sha256:[a-f0-9]{64}$", var.payrail_backend_image))
    error_message = "payrail_backend_image must be pinned by digest when PayRail is enabled."
  }
}

variable "payrail_frontend_image" {
  description = "PayRail frontend image pinned by digest. Required unless payrail_mode is off."
  type        = string
  default     = ""

  validation {
    condition     = var.payrail_mode == "off" || can(regex("^[a-z0-9./_-]+@sha256:[a-f0-9]{64}$", var.payrail_frontend_image))
    error_message = "payrail_frontend_image must be pinned by digest when PayRail is enabled."
  }
}

variable "payrail_min_replicas" {
  description = "Minimum replicas of both PayRail apps: 0 (scale to zero, default) or 1 (active demo, no cold start)."
  type        = number
  default     = 0

  validation {
    condition     = contains([0, 1], var.payrail_min_replicas)
    error_message = "payrail_min_replicas must be 0 or 1."
  }
}

# Neon (demo mode). All four are sensitive and come from GitHub secrets, never from a tfvars file.
variable "neon_host" {
  description = "Neon direct (non-pooled) endpoint host of the demo branch."
  type        = string
  default     = ""
  sensitive   = true

  validation {
    condition     = var.payrail_mode != "demo" || can(regex("^[A-Za-z0-9][A-Za-z0-9.-]*[.]neon[.]tech$", trimprefix(var.neon_host, "@")))
    error_message = "neon_host must be a plain *.neon.tech host name (no scheme, user, port or path) when payrail_mode is demo."
  }
}

variable "neon_database" {
  type      = string
  default   = ""
  sensitive = true

  validation {
    condition     = var.payrail_mode != "demo" || length(var.neon_database) > 0
    error_message = "neon_database is required when payrail_mode is demo."
  }
}

variable "neon_user" {
  type      = string
  default   = ""
  sensitive = true

  validation {
    condition     = var.payrail_mode != "demo" || length(var.neon_user) > 0
    error_message = "neon_user is required when payrail_mode is demo."
  }
}

variable "neon_password" {
  type      = string
  default   = ""
  sensitive = true

  validation {
    condition     = var.payrail_mode != "demo" || length(var.neon_password) > 0
    error_message = "neon_password is required when payrail_mode is demo."
  }
}
