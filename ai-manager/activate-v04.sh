#!/usr/bin/env bash
# Run only from the reviewed, merged commit in Google Cloud Shell.
# 1) without PILOT_START: deploys the coordinator, the old pilot window stays expired.
# 2) PILOT_START=YYYY-MM-DD ENABLE_CLAUDE=1: opens ONE new approved 7-day window.
# The same date must be set as GitHub variable NED_AI_PILOT_START.
set -euo pipefail
PROJECT=kitchen-designer-9d437
REGION=europe-west1
SERVICE=ned-ai-manager
: "${ENABLE_CLAUDE:=0}"
: "${PILOT_START:=}"
[[ "$ENABLE_CLAUDE" == 0 || "$ENABLE_CLAUDE" == 1 ]]
vars="NED_AI_CLAUDE_ENABLED=$ENABLE_CLAUDE"
if [[ -n "$PILOT_START" ]]; then
  [[ "$PILOT_START" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]
  vars="$vars,NED_AI_PILOT_START=$PILOT_START"
fi
if [[ "$ENABLE_CLAUDE" == 1 ]]; then
  gcloud run jobs describe ned-ai-claude-worker --project="$PROJECT" --region="$REGION" >/dev/null
fi
cd "$(dirname "$0")"
gcloud run deploy "$SERVICE" --source=. --project="$PROJECT" --region="$REGION" \
  --min-instances=0 --max-instances=1 --concurrency=1 --timeout=120 \
  --update-env-vars="$vars"
printf '\nCoordinator deployed. Secrets and other flags were preserved. No AI task was started.\n'
