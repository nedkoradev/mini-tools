#!/usr/bin/env bash
# Explicitly run only when the owner wants scheduled, background coordination.
set -euo pipefail
PROJECT=kitchen-designer-9d437
REGION=europe-west1
SERVICE=ned-ai-manager
JOB=ned-ai-manager-tick
SA="ned-ai-manager-scheduler@$PROJECT.iam.gserviceaccount.com"
# Dedicated scheduler identity has no Secret Manager or repository access.
if ! gcloud iam service-accounts describe "$SA" --project="$PROJECT" >/dev/null 2>&1; then
 gcloud iam service-accounts create ned-ai-manager-scheduler --project="$PROJECT" --display-name="NED AI Manager Scheduler"
fi
gcloud run services describe "$SERVICE" --project="$PROJECT" --region="$REGION" >/dev/null
BASE=https://ned-ai-manager-579302190437.europe-west1.run.app
URI="$BASE/api/scheduled-tick"
gcloud services enable cloudscheduler.googleapis.com --project="$PROJECT"
gcloud run services update "$SERVICE" --project="$PROJECT" --region="$REGION" \
 --update-env-vars="NED_AI_SCHEDULER_EMAIL=$SA,NED_AI_SCHEDULER_AUDIENCE=$URI"
if gcloud scheduler jobs describe "$JOB" --project="$PROJECT" --location="$REGION" >/dev/null 2>&1; then
  CMD=update
else
  CMD=create
fi
gcloud scheduler jobs "$CMD" http "$JOB" --project="$PROJECT" --location="$REGION" --schedule='*/30 8-20 * * *' \
 --time-zone=Europe/Sofia --uri="$URI" --http-method=POST --oidc-service-account-email="$SA" \
 --oidc-token-audience="$URI" --max-retry-attempts=0 --attempt-deadline=120s
printf '\nScheduler configured. It only acts on explicitly approved plans within the active pilot.\n'
