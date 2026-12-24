#!/usr/bin/env bash
# Run only from the reviewed, merged version in Google Cloud Shell.
set -euo pipefail
PROJECT=kitchen-designer-9d437
REGION=europe-west1
SERVICE=ned-ai-manager
: "${ENABLE_CLAUDE:=0}"
[[ "$ENABLE_CLAUDE" == 0 || "$ENABLE_CLAUDE" == 1 ]]
# ENABLE_CLAUDE=1 confirms the companion worker PR is merged, OAuth secret
# and repo variable are configured, and extra paid usage is disabled.
cd "$(dirname "$0")"
gcloud run deploy "$SERVICE" --source=. --project="$PROJECT" --region="$REGION" \
  --min-instances=0 --max-instances=1 --concurrency=1 --timeout=120 \
  --update-env-vars="NED_AI_CLAUDE_ENABLED=$ENABLE_CLAUDE"
printf '\nBackend deployed; pilot, keys and existing authorization flags were preserved. No AI task was started.\n'
