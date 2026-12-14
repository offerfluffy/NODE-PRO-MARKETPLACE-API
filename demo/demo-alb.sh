#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
mkdir -p evidence
touch evidence/demos.txt

R="${AWS_REGION:-eu-north-1}"
ALB_DNS="$(cd infra/demo && pulumi stack output albDnsName)"
TG_ARN="$(cd infra/demo && pulumi stack output targetGroupArn)"

echo "[demo:alb] ALB DNS: $ALB_DNS"
echo "[demo:alb] Waiting for target health to become 'healthy'..."

TARGET_STATE="unknown"
for i in $(seq 1 36); do
  TARGET_STATE="$(aws elbv2 describe-target-health --region "$R" \
    --target-group-arn "$TG_ARN" \
    --query 'TargetHealthDescriptions[0].TargetHealth.State' \
    --output text 2>/dev/null || echo "unknown")"
  echo "[demo:alb] Attempt $i/36: target-state=$TARGET_STATE"
  if [[ "$TARGET_STATE" == "healthy" ]]; then
    break
  fi
  sleep 5
done

HTTP_CODE="$(curl -s -o /tmp/alb-health.body -w '%{http_code}' "http://${ALB_DNS}/health" || echo "000")"
echo "[demo:alb] GET http://${ALB_DNS}/health -> HTTP $HTTP_CODE"
cat /tmp/alb-health.body 2>/dev/null || true
echo ""

upsert_kv() {
  local key="$1" val="$2" file="evidence/demos.txt"
  grep -vE "^${key}=" "$file" > "${file}.tmp" || true
  printf '%s=%s\n' "$key" "$val" >> "${file}.tmp"
  mv "${file}.tmp" "$file"
}

upsert_kv "alb-dns" "$ALB_DNS"
upsert_kv "http-code" "$HTTP_CODE"
upsert_kv "target-state" "$TARGET_STATE"

echo "[demo:alb] Saved to evidence/demos.txt:"
grep -E '^(alb-dns|http-code|target-state)=' evidence/demos.txt
