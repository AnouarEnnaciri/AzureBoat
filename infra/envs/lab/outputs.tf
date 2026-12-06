output "smoke_url" {
  value = "https://${module.smoke.fqdn}"
}

output "smoke_revision" {
  value = module.smoke.latest_revision_name
}

output "payrail_url" {
  description = "Public URL of the PayRail frontend; null while payrail_mode is off."
  value       = one(module.payrail_frontend[*].fqdn) == null ? null : "https://${one(module.payrail_frontend[*].fqdn)}"
}

# Synthetic demo credentials (random per environment). Sensitive: read only through `terraform output -json` in the
# verification step, which masks them first.
output "payrail_demo_alpha_password" {
  value     = one(random_password.demo_alpha[*].result)
  sensitive = true
}

output "payrail_demo_ops_password" {
  value     = one(random_password.demo_ops[*].result)
  sensitive = true
}
