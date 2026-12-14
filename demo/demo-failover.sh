#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
mkdir -p evidence
touch evidence/demos.txt

R="${AWS_REGION:-eu-north-1}"
DB_ID="$(cd infra/demo && pulumi stack output dbInstanceId)"

echo "[demo:failover] DB Instance: $DB_ID (region: $R)"
echo "[demo:failover] Waiting for DB status=available before failover..."

for i in $(seq 1 60); do
  STATUS="$(aws rds describe-db-instances --region "$R" \
    --db-instance-identifier "$DB_ID" \
    --query 'DBInstances[0].DBInstanceStatus' --output text)"
  if [[ "$STATUS" == "available" ]]; then
    break
  fi
  echo "[demo:failover] status=$STATUS (waiting 10s...)"
  sleep 10
done

AZ_BEFORE="$(aws rds describe-db-instances --region "$R" \
  --db-instance-identifier "$DB_ID" \
  --query 'DBInstances[0].AvailabilityZone' --output text)"
echo "[demo:failover] az-before=$AZ_BEFORE"

START_TS="$(date +%s)"
echo "[demo:failover] Triggering aws rds reboot-db-instance --force-failover..."
aws rds reboot-db-instance --region "$R" \
  --db-instance-identifier "$DB_ID" \
  --force-failover >/dev/null

AZ_AFTER="$AZ_BEFORE"
for i in $(seq 1 120); do
  sleep 5
  INFO="$(aws rds describe-db-instances --region "$R" \
    --db-instance-identifier "$DB_ID" \
    --query 'DBInstances[0].[DBInstanceStatus,AvailabilityZone]' --output text)"
  STATUS="$(echo "$INFO" | awk '{print $1}')"
  AZ_NOW="$(echo "$INFO" | awk '{print $2}')"
  ELAPSED="$(( $(date +%s) - START_TS ))"
  echo "[demo:failover] t=${ELAPSED}s status=${STATUS} az=${AZ_NOW}"
  if [[ "$STATUS" == "available" && "$AZ_NOW" != "$AZ_BEFORE" ]]; then
    AZ_AFTER="$AZ_NOW"
    break
  fi
done

END_TS="$(date +%s)"
FAILOVER_SECONDS="$(( END_TS - START_TS ))"

EVENT_MSG="$(aws rds describe-events --region "$R" \
  --source-type db-instance \
  --source-identifier "$DB_ID" \
  --duration 30 \
  --output json | jq -r '[.Events[] | select(.Message | test("failover|Multi-AZ"; "i")) | .Message] | last // (.Events[-1].Message // "Multi-AZ failover completed")' | tr '\n' ' ')"

upsert_kv() {
  local key="$1" val="$2" file="evidence/demos.txt"
  grep -vE "^${key}=" "$file" > "${file}.tmp" || true
  printf '%s=%s\n' "$key" "$val" >> "${file}.tmp"
  mv "${file}.tmp" "$file"
}

upsert_kv "az-before" "$AZ_BEFORE"
upsert_kv "az-after" "$AZ_AFTER"
upsert_kv "failover-seconds" "$FAILOVER_SECONDS"
upsert_kv "event" "$EVENT_MSG"

echo "[demo:failover] Saved to evidence/demos.txt:"
grep -E '^(az-before|az-after|failover-seconds|event)=' evidence/demos.txt
