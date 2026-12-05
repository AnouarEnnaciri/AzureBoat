variable "location" {
  type    = string
  default = "francecentral"
}

variable "expires" {
  description = "Review date for the bootstrap resources (YYYY-MM-DD)."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{4}-[0-9]{2}-[0-9]{2}$", var.expires))
    error_message = "expires must be YYYY-MM-DD."
  }
}

variable "github_subject_prefix" {
  description = <<-EOT
    OIDC subject prefix of this repository, copied from the real token claim printed by the
    deploy workflow (everything before ":environment:"). Classic form "repo:<owner>/<repo>",
    immutable form "repo:<owner>@<owner_id>/<repo>@<repo_id>".
  EOT
  type        = string

  validation {
    condition     = can(regex("^repo:[^:]+$", var.github_subject_prefix))
    error_message = "github_subject_prefix must look like repo:<owner>/<repo> and must not contain ':environment:'."
  }
}

variable "plan_extra_read_actions" {
  description = <<-EOT
    Read-only control-plane actions the plan identity needs beyond Reader to refresh state.
    Add an action only after a real AuthorizationFailed names it (S8); keep it empty otherwise.
  EOT
  type        = list(string)
  default     = []
}
