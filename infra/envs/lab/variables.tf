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

variable "enable_payrail" {
  description = "AB6: deploy PayRail (backend, frontend, private PostgreSQL). Needs enable_vnet. Billed: PostgreSQL, private DNS zone."
  type        = bool
  default     = false

  validation {
    condition     = !var.enable_payrail || var.enable_vnet
    error_message = "enable_payrail needs enable_vnet = true (PostgreSQL is private-access only)."
  }
}

variable "payrail_backend_image" {
  description = "PayRail backend image pinned by digest (registry/repo@sha256:<64 hex>). Required with enable_payrail."
  type        = string
  default     = ""

  validation {
    condition     = !var.enable_payrail || can(regex("^[a-z0-9./_-]+@sha256:[a-f0-9]{64}$", var.payrail_backend_image))
    error_message = "payrail_backend_image must be pinned by digest when enable_payrail is true."
  }
}

variable "payrail_frontend_image" {
  description = "PayRail frontend image pinned by digest. Required with enable_payrail."
  type        = string
  default     = ""

  validation {
    condition     = !var.enable_payrail || can(regex("^[a-z0-9./_-]+@sha256:[a-f0-9]{64}$", var.payrail_frontend_image))
    error_message = "payrail_frontend_image must be pinned by digest when enable_payrail is true."
  }
}
