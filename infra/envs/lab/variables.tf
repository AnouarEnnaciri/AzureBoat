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
