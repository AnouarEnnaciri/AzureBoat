#!/usr/bin/env bash
# stdin -> stdout filter that removes Azure subscription IDs from Terraform output. GitHub masks the
# full ID (a secret) but not the truncated form in progress lines such as
# "Still destroying... [id=/subscriptions/1a2b3c4d-5e6f-4a1b-8c2d-...". Two passes:
#  1. anything hexadecimal after "subscriptions/" (also URL-encoded), so it works without the ID;
#  2. if ARM_SUBSCRIPTION_ID is set, any run starting with its first 8 characters (bare or quoted IDs).
set -euo pipefail

expr='s#(subscriptions(/|%2F))[0-9a-f-]+#\1***#Ig'
prefix=${ARM_SUBSCRIPTION_ID:-}
prefix=${prefix:0:8}
if [[ $prefix =~ ^[0-9A-Fa-f]{8}$ ]]; then
  expr+=";s#${prefix}[0-9a-f-]*#***#Ig"
fi
exec sed -u -E "$expr"
