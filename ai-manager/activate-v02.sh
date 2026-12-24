#!/usr/bin/env bash
# Run from the reviewed, pinned mini-tools checkout in Google Cloud Shell.
set -euo pipefail
PROJECT=kitchen-designer-9d437
REGION=europe-west1
SERVICE=ned-ai-manager
SA="ned-ai-manager@$PROJECT.iam.gserviceaccount.com"
SECRET=ned-ai-manager-openai-planner-key
: "${JOURNAL_ISSUE:?Set JOURNAL_ISSUE to the private NED Manager journal issue number}"
[[ "$JOURNAL_ISSUE" =~ ^[1-9][0-9]*$ ]]
cd "$(dirname "$0")"
# Existing pilot start and enable flags are preserved. No budget or expiry extension.
if ! gcloud secrets describe "$SECRET" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud secrets create "$SECRET" --replication-policy=automatic --project="$PROJECT"
fi
if ! gcloud secrets versions list "$SECRET" --project="$PROJECT" --filter='state=ENABLED' --format='value(name)' | grep -q .; then
  printf 'OpenAI planner API key (hidden input; not saved in history): ' >&2
  read -rs KEY; printf '\n' >&2
  test -n "$KEY"
  printf '%s' "$KEY" | gcloud secrets versions add "$SECRET" --data-file=- --project="$PROJECT"
  unset KEY
fi
gcloud secrets add-iam-policy-binding "$SECRET" --project="$PROJECT" --member="serviceAccount:$SA" --role=roles/secretmanager.secretAccessor >/dev/null
# Deploy source from pinned version, preserve GitHub secret and other config.
gcloud run deploy "$SERVICE" --source=. --project="$PROJECT" --region="$REGION" \
  --service-account="$SA" --min-instances=0 --max-instances=1 --concurrency=1 --timeout=120 \
  --update-env-vars="NED_AI_JOURNAL_ISSUE=$JOURNAL_ISSUE,NED_AI_REVIEW_ENABLED=1,NED_AI_MERGE_ENABLED=0" \
  --update-secrets="OPENAI_PLANNER_KEY=$SECRET:latest" --allow-unauthenticated
printf '\nBackend deployed. No worker or planner call was started.\n'
