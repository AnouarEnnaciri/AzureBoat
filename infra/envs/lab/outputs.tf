output "smoke_url" {
  value = "https://${module.smoke.fqdn}"
}

output "smoke_revision" {
  value = module.smoke.latest_revision_name
}

output "payrail_url" {
  description = "Public URL of the PayRail frontend; null while enable_payrail is false."
  value       = one(module.payrail_frontend[*].fqdn) == null ? null : "https://${one(module.payrail_frontend[*].fqdn)}"
}
