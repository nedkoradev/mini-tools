#!/usr/bin/env bash
# Run only from the reviewed, merged commit in Google Cloud Shell.
# Creates/updates ONE Cloud Run Job. Does not call a model or create tokens.
set -euo pipefail
PROJECT=kitchen-designer-9d437
REGION=europe-west1
JOB=ned-ai-claude-worker
SA="ned-ai-manager@$PROJECT.iam.gserviceaccount.com"
CLAUDE_SECRET=ned-ai-manager-claude-oauth-token
GITHUB_SECRET=ned-ai-manager-github-token
: "${CLAUDE_SECRET_VERSION:=2}"
[[ "$CLAUDE_SECRET_VERSION" =~ ^[1-9][0-9]*$ ]]
cd "$(dirname "$0")"
state="$(gcloud secrets versions describe "$CLAUDE_SECRET_VERSION" --secret="$CLAUDE_SECRET" --project="$PROJECT" --format='value(state)')"
[[ "${state^^}" == ENABLED ]] || { echo "Claude secret version is not enabled" >&2; exit 1; }
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
cp claude-worker.Dockerfile "$stage/Dockerfile"
cp claude-worker.mjs projects.mjs logic.mjs worker-protocol.mjs package.json "$stage/"
gcloud run jobs deploy "$JOB" --source="$stage" --project="$PROJECT" --region="$REGION" \
  --service-account="$SA" --tasks=1 --parallelism=1 --max-retries=0 --task-timeout=25m \
  --cpu=1 --memory=1Gi --set-env-vars=NED_AI_PROJECT=nediq \
  --set-secrets="CLAUDE_CODE_OAUTH_TOKEN=$CLAUDE_SECRET:$CLAUDE_SECRET_VERSION,GITHUB_TOKEN=$GITHUB_SECRET:latest"
# The only new permission: the coordinator may start this one job, without overrides.
gcloud run jobs add-iam-policy-binding "$JOB" --project="$PROJECT" --region="$REGION" \
  --member="serviceAccount:$SA" --role=roles/run.invoker >/dev/null
# With no approved task waiting, this checks image, secrets and GitHub access only.
gcloud run jobs execute "$JOB" --project="$PROJECT" --region="$REGION" --wait
printf '\nWorker job is ready. Without a waiting approved task, no model call was made.\n'
