#!/usr/bin/env bash
# Removes retired Supabase Edge webhook/send functions from the remote project.
# The canonical Meta webhook is https://wa.alazab.com/webhooks/meta/whatsapp (Nitro app).
# Dry-run by default; pass --apply to actually delete. Source code stays in the repo for contract tests.
set -Eeuo pipefail

PROJECT_REF="${SUPABASE_PROJECT_REF:-}"
APPLY=false
for arg in "$@"; do
  case "$arg" in
    --apply) APPLY=true ;;
    --project-ref=*) PROJECT_REF="${arg#*=}" ;;
    -h|--help) echo "Usage: $0 [--apply] [--project-ref=<ref>]"; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 64 ;;
  esac
done

LEGACY_FUNCTIONS=(wa-webhook wa_webhook_inbound whatsapp-webhook whatsapp_webhook wa-send whatsapp-send)

[[ -n "$PROJECT_REF" ]] || { echo "Set --project-ref=<ref> or SUPABASE_PROJECT_REF explicitly" >&2; exit 64; }
command -v supabase >/dev/null 2>&1 || { echo "supabase CLI is required" >&2; exit 1; }

echo "Project: $PROJECT_REF"
echo "Before deleting, confirm in Meta App Dashboard -> WhatsApp -> Configuration that the"
echo "Callback URL is https://wa.alazab.com/webhooks/meta/whatsapp and NOT a supabase.co/functions URL."

deployed="$(supabase functions list --project-ref "$PROJECT_REF" 2>/dev/null || true)"
for fn in "${LEGACY_FUNCTIONS[@]}"; do
  if ! grep -qE "(^|[[:space:]|])${fn}([[:space:]|]|$)" <<<"$deployed"; then
    echo "skip   $fn (not deployed)"
    continue
  fi
  if [[ "$APPLY" == true ]]; then
    supabase functions delete "$fn" --project-ref "$PROJECT_REF"
    echo "delete $fn"
  else
    echo "would delete $fn (dry-run; re-run with --apply)"
  fi
done
