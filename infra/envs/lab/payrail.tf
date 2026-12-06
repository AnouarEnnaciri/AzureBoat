# PayRail (backend + frontend + PostgreSQL). Off by default (payrail_mode = "off"), so the smoke baseline keeps
# deploying from main.
#   demo    non-VNet environment, external Neon Free PostgreSQL (TLS verify-full), nothing billed beyond the
#           Container Apps free grants. This is the on-demand deployment.
#   private Azure PostgreSQL flexible server, private DNS, bootstrap job; needs enable_vnet (blocked in this tenant,
#           cloud validation pending).
# Every database credential reaches the apps only as a Container Apps secret. Passwords are Terraform-generated or
# sensitive variables and live in the access-controlled state; nothing prints them (Key Vault is the V2 answer).
locals {
  payrail_on      = var.payrail_mode != "off" ? 1 : 0
  payrail_private = var.payrail_mode == "private" ? 1 : 0
  payrail_demo    = var.payrail_mode == "demo" ? 1 : 0

  # postgres:17 pinned by digest (not updated by Dependabot: bump deliberately).
  psql_image = "docker.io/library/postgres@sha256:97fb53376be3e4fb1a8a61421daa69dcc3bf2fa39bda3259f5245f9a455af1a9"

  # Database settings as the backend needs them. Demo: Neon over TLS with certificate and host name verification
  # against the JVM trust store (sslfactory: the driver's own verify-full ignores it; Neon's Let's Encrypt chain ends
  # in ISRG Root X1, present in the JRE). Private: Azure PostgreSQL (sslmode=require until its CA chain is verified).
  db_url = (
    var.payrail_mode == "demo"
    ? "jdbc:postgresql://${trimprefix(var.neon_host, "@")}:5432/${var.neon_database}?sslmode=verify-full&sslfactory=org.postgresql.ssl.DefaultJavaSSLFactory"
    : var.payrail_mode == "private"
    ? "jdbc:postgresql://${one(module.postgres[*].fqdn)}:5432/payrail?sslmode=require"
    : ""
  )
  db_name     = var.payrail_mode == "demo" ? var.neon_database : "payrail"
  db_user     = var.payrail_mode == "demo" ? var.neon_user : "payrail_app"
  db_password = var.payrail_mode == "demo" ? var.neon_password : one(random_password.app_db[*].result)
}

# Demo user passwords (synthetic accounts): random per environment, read by the owner from the container app
# secrets, and by the verification step through a masked terraform output.
resource "random_password" "demo_alpha" {
  count   = local.payrail_on
  length  = 24
  special = false
}

resource "random_password" "demo_beta" {
  count   = local.payrail_on
  length  = 24
  special = false
}

resource "random_password" "demo_ops" {
  count   = local.payrail_on
  length  = 24
  special = false
}

# --- private mode only ---

resource "random_password" "pg_admin" {
  count   = local.payrail_private
  length  = 32
  special = false
}

resource "random_password" "app_db" {
  count   = local.payrail_private
  length  = 32
  special = false
}

module "postgres" {
  source = "../../modules/postgres"
  count  = local.payrail_private

  name                   = "pg-azureboat-lab-frc"
  resource_group_name    = data.azurerm_resource_group.lab.name
  location               = data.azurerm_resource_group.lab.location
  vnet_id                = module.network[0].vnet_id
  delegated_subnet_id    = module.network[0].pg_subnet_id
  administrator_password = random_password.pg_admin[0].result
  tags                   = local.tags
}

# One-off job inside the VNet: creates the payrail_app role and database (ops/payrail/bootstrap-db.sql).
# Not started by Terraform. The owner runs it once after the server exists:
#   az containerapp job start -g rg-azureboat-lab-frc -n caj-azureboat-pg-bootstrap
resource "azurerm_container_app_job" "db_bootstrap" {
  count = local.payrail_private

  name                         = "caj-azureboat-pg-bootstrap"
  resource_group_name          = data.azurerm_resource_group.lab.name
  location                     = data.azurerm_resource_group.lab.location
  container_app_environment_id = azapi_resource.environment.id
  workload_profile_name        = "Consumption"
  replica_timeout_in_seconds   = 300
  replica_retry_limit          = 0
  tags                         = local.tags

  manual_trigger_config {
    parallelism              = 1
    replica_completion_count = 1
  }

  secret {
    name  = "pg-admin-password"
    value = random_password.pg_admin[0].result
  }

  secret {
    name  = "app-db-password"
    value = random_password.app_db[0].result
  }

  template {
    container {
      name    = "psql"
      image   = local.psql_image
      cpu     = 0.25
      memory  = "0.5Gi"
      command = ["/bin/sh", "-c"]
      args = [<<-EOT
        set -eu
        psql -v ON_ERROR_STOP=1 -v app_password="$APP_DB_PASSWORD" -d postgres <<'SQL'
        ${file("${path.module}/../../../ops/payrail/bootstrap-db.sql")}
        SQL
      EOT
      ]

      env {
        name  = "PGHOST"
        value = module.postgres[0].fqdn
      }
      env {
        name  = "PGUSER"
        value = "pgadmin"
      }
      env {
        name  = "PGSSLMODE"
        value = "require"
      }
      env {
        name        = "PGPASSWORD"
        secret_name = "pg-admin-password"
      }
      env {
        name        = "APP_DB_PASSWORD"
        secret_name = "app-db-password"
      }
    }
  }
}

# --- both modes ---

module "payrail_backend" {
  source = "../../modules/container_app"
  count  = local.payrail_on

  name                = "ca-azureboat-payrail-api"
  resource_group_name = data.azurerm_resource_group.lab.name
  environment_id      = azapi_resource.environment.id
  image               = var.payrail_backend_image
  tags                = local.tags

  target_port      = 8080
  external_ingress = false
  cpu              = 0.5
  memory           = "1Gi"
  # 0 = scale to zero outside a demo (the first request pays a JVM start and a Neon wake-up); 1 during a demo.
  min_replicas = var.payrail_min_replicas
  # Spring permits only the exact path /actuator/health without a login (sub-paths return 401, checked by
  # scripts/payrail-local.sh), so all probes use it. A slow JVM start is covered by the startup probe.
  startup_path   = "/actuator/health"
  liveness_path  = "/actuator/health"
  readiness_path = "/actuator/health"

  env = {
    SPRING_PROFILES_ACTIVE       = "demo"
    SPRINGDOC_API_DOCS_ENABLED   = "false"
    SPRINGDOC_SWAGGER_UI_ENABLED = "false"
    IMAGE_DIGEST                 = split("@", var.payrail_backend_image)[1]
  }

  # Connection URL, database, role and password are all secrets: host and user names must not show in plan output
  # (public repository).
  secrets = {
    "db-url"      = local.db_url
    "db-name"     = local.db_name
    "db-user"     = local.db_user
    "db-password" = local.db_password
    "demo-alpha"  = random_password.demo_alpha[0].result
    "demo-beta"   = random_password.demo_beta[0].result
    "demo-ops"    = random_password.demo_ops[0].result
  }
  secret_env = { for pair in [
    ["SPRING_DATASOURCE_URL", "db-url"],
    ["PAYRAIL_DB_NAME", "db-name"],
    ["PAYRAIL_DB_USER", "db-user"],
    ["PAYRAIL_DB_PASSWORD", "db-password"],
    ["PAYRAIL_DEMO_CLIENT_ALPHA_PASSWORD", "demo-alpha"],
    ["PAYRAIL_DEMO_CLIENT_BETA_PASSWORD", "demo-beta"],
    ["PAYRAIL_DEMO_OPS_PASSWORD", "demo-ops"],
  ] : pair[0] => pair[1] }
}

# The published frontend image hard-codes an old backend host in /etc/nginx/conf.d/default.conf. The same
# template the local rehearsal uses is mounted over it as an app secret volume (secret names cannot contain dots: the
# volume file is copied into place at start). Unverified on Azure: file name and permissions of secret volumes (see docs).
module "payrail_frontend" {
  source = "../../modules/container_app"
  count  = local.payrail_on

  name                = "ca-azureboat-payrail-web"
  resource_group_name = data.azurerm_resource_group.lab.name
  environment_id      = azapi_resource.environment.id
  image               = var.payrail_frontend_image
  tags                = local.tags

  target_port    = 8080
  min_replicas   = var.payrail_min_replicas
  liveness_path  = "/"
  readiness_path = "/"

  env = {
    IMAGE_DIGEST = split("@", var.payrail_frontend_image)[1]
  }

  secrets = {
    "nginx-conf" = templatefile("${path.module}/../../../ops/payrail/frontend.nginx.conf.tpl", {
      BACKEND_URL  = "https://${module.payrail_backend[0].fqdn}"
      BACKEND_HOST = module.payrail_backend[0].fqdn
    })
  }
  secret_volume_path = "/etc/nginx/custom"
  # Secret names cannot contain dots, so the file is mounted as /etc/nginx/custom/nginx-conf and copied over the
  # image's conf.d/default.conf (directory owned by the nginx user) before nginx starts.
  command = [
    "/bin/sh", "-c",
    "cp -f /etc/nginx/custom/nginx-conf /etc/nginx/conf.d/default.conf && exec nginx -g 'daemon off;'",
  ]
}
