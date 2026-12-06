# Replica restart alert (crash loops, failed startups). Off unless an address is set: the action group
# and the alert rule are billed (alert rule ≈ US$0.10 per month at list price, email notifications
# within the free monthly allowance).
locals {
  alerts_enabled = var.alert_email != ""
}

resource "azurerm_monitor_action_group" "lab" {
  count               = local.alerts_enabled ? 1 : 0
  name                = "ag-azureboat-lab"
  resource_group_name = data.azurerm_resource_group.lab.name
  short_name          = "azboatlab"
  tags                = local.tags

  email_receiver {
    name                    = "owner"
    email_address           = var.alert_email
    use_common_alert_schema = true
  }
}

resource "azurerm_monitor_metric_alert" "smoke_restarts" {
  count               = local.alerts_enabled ? 1 : 0
  name                = "alert-azureboat-smoke-restarts"
  resource_group_name = data.azurerm_resource_group.lab.name
  scopes              = [module.smoke.id]
  description         = "A replica of the smoke app restarted (crash loop or failed startup)."
  severity            = 2
  frequency           = "PT5M"
  window_size         = "PT5M"
  tags                = local.tags

  criteria {
    metric_namespace = "Microsoft.App/containerApps"
    metric_name      = "RestartCount"
    aggregation      = "Maximum"
    operator         = "GreaterThan"
    threshold        = 0
  }

  action {
    action_group_id = azurerm_monitor_action_group.lab[0].id
  }
}
