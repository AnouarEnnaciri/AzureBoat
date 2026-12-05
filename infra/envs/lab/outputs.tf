output "smoke_url" {
  value = "https://${module.smoke.fqdn}"
}

output "smoke_revision" {
  value = module.smoke.latest_revision_name
}
