#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
mkdir -p evidence
touch evidence/demos.txt

R="${AWS_REGION:-eu-north-1}"
START_TS="$(date +%s)"

echo "[demo:nat] Enabling temporary NAT Gateway (hw31:withNat=true)..."
(cd infra/demo && pulumi stack select demo && pulumi up --yes -c hw31:withNat=true)

NAT_COUNT="$(aws ec2 describe-nat-gateways --region "$R" \
  --filter Name=state,Values=available \
  --query 'length(NatGateways)' --output text)"
echo "[demo:nat] Active NAT Gateways: $NAT_COUNT"

echo "[demo:nat] Immediately tearing down NAT Gateway & releasing EIP (hw31:withNat=false)..."
(cd infra/demo && pulumi stack select demo && pulumi up --yes -c hw31:withNat=false)

END_TS="$(date +%s)"
ELAPSED_SEC="$(( END_TS - START_TS ))"
NAT_MINUTES="$(( (ELAPSED_SEC + 59) / 60 ))"
if [[ "$NAT_MINUTES" -lt 1 ]]; then
  NAT_MINUTES=1
fi
# AWS bills every partial NAT Gateway-hour as a full hour
NAT_BILLED_HOURS="$(( (NAT_MINUTES + 59) / 60 ))"

upsert_kv() {
  local key="$1" val="$2" file="evidence/demos.txt"
  grep -vE "^${key}=" "$file" > "${file}.tmp" || true
  printf '%s=%s\n' "$key" "$val" >> "${file}.tmp"
  mv "${file}.tmp" "$file"
}

upsert_kv "nat-minutes" "$NAT_MINUTES"
upsert_kv "nat-billed-hours" "$NAT_BILLED_HOURS"

echo "[demo:nat] Saved to evidence/demos.txt:"
grep -E '^(nat-minutes|nat-billed-hours)=' evidence/demos.txt
