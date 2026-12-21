#!/bin/bash
# Once, by the owner of the Google project: what previews need there (docs/PREVIEWS.md). Safe to run again.
#   bash scripts/preview/setup.sh          says what it would do
#   bash scripts/preview/setup.sh --do     does it
set -euo pipefail
P=bold-d7ff2; N=555050367135; L=europe-west2; REPO=bold-lab-ai/bold-os; REPO_ID=1365679408
DO=${1:-}; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
sa(){ echo "$1@$P.iam.gserviceaccount.com"; }
step(){ echo; echo "# $1"; }
run(){ if [ "$DO" = --do ]; then "$@" >/dev/null; else printf '  '; printf '%q ' "$@"; echo; fi; }
new(){ if [ "$DO" = --do ] && "${CHECK[@]}" >/dev/null 2>&1; then echo "  (already there)"; else run "$@"; fi; }
# A permission that holds only where the name starts with one of these. A digit always follows "pr", so that
# projectWorkspace and the like never match.
only(){ local f="$T/$1.yaml" e="" s; shift; for s in "$@"; do e="$e${e:+ || }resource.name.startsWith(\"$s\")"; done
  printf 'title: previews-only\nexpression: %s\n' "'$e'" > "$f"; echo "$f"; }
prs(){ for i in 1 2 3 4 5 6 7 8 9; do echo "$1$i"; done; }
grant(){ run gcloud projects add-iam-policy-binding $P --quiet --format=none --member="serviceAccount:$(sa "$1")" --role="$2" "$3"; }

step "Signing in from GitHub needs Google's token service"
run gcloud services enable sts.googleapis.com --project=$P

step "Three accounts: the workflow's, the one that builds functions, the one they run as"
for a in deployer build runtime; do
  CHECK=(gcloud iam service-accounts describe "$(sa preview-$a)" --project=$P)
  new gcloud iam service-accounts create preview-$a --project=$P --display-name="Previews: $a"
done
[ "$DO" = --do ] && sleep 20

step "Where previews' functions are kept once built, apart from the live site's"
CHECK=(gcloud artifacts repositories describe previews --location=$L --project=$P)
new gcloud artifacts repositories create previews --repository-format=docker --location=$L --project=$P --quiet

step "preview-build: builds functions"
grant preview-build roles/logging.logWriter --condition=None
run gcloud artifacts repositories add-iam-policy-binding previews --location=$L --project=$P --member="serviceAccount:$(sa preview-build)" --role=roles/artifactregistry.writer
B=gcf-v2-sources-$N-$L
run gcloud storage buckets add-iam-policy-binding gs://$B --member="serviceAccount:$(sa preview-build)" --role=roles/storage.objectViewer --condition-from-file="$(only src $(prs projects/_/buckets/$B/objects/pr))"

step "preview-runtime: what previews' functions may reach: databases named pr-…"
grant preview-runtime roles/datastore.user --condition-from-file="$(only db projects/$P/databases/pr-)"
grant preview-runtime roles/eventarc.eventReceiver --condition=None
grant preview-runtime roles/run.invoker --condition-from-file="$(only svc $(prs projects/$P/locations/$L/services/pr))"

step "preview-deployer: databases and functions named pr…, and rules (which can't be limited by name)"
grant preview-deployer roles/datastore.owner --condition-from-file="$(only db projects/$P/databases/pr-)"
grant preview-deployer roles/cloudfunctions.admin --condition-from-file="$(only fn $(prs projects/$P/locations/$L/functions/pr))"
grant preview-deployer roles/cloudfunctions.admin --condition-from-file="$(only svc $(prs projects/$P/locations/$L/services/pr))"
grant preview-deployer roles/firebaserules.admin --condition=None
CHECK=(gcloud iam roles describe previewDeployer --project=$P)
new gcloud iam roles create previewDeployer --project=$P --title="Previews: list and upload" --permissions=cloudfunctions.functions.list,cloudfunctions.functions.generateUploadUrl,cloudfunctions.operations.get,cloudfunctions.operations.list,cloudfunctions.locations.list,cloudbuild.builds.get,run.services.list,serviceusage.services.get,serviceusage.services.use,firebase.projects.get,resourcemanager.projects.get
grant preview-deployer projects/$P/roles/previewDeployer --condition=None
# Who may call a function is set on its Cloud Run service, and Cloud Run isn't among the services whose names a
# condition can check (2026-12-11: every callable's deploy ended in a 403). So this holds for every service, the live
# site's too: only these two permissions, and only for our two workflows, which never run a pull request's code.
CHECK=(gcloud iam roles describe previewPublisher --project=$P)
new gcloud iam roles create previewPublisher --project=$P --title="Previews: who may call a function" --permissions=run.services.getIamPolicy,run.services.setIamPolicy
grant preview-deployer projects/$P/roles/previewPublisher --condition=None
# Copying the live database checks the permission on it too (since 2026-12-17), not only on the copy: clone, nothing
# else, and only there.
CHECK=(gcloud iam roles describe previewCloner --project=$P)
new gcloud iam roles create previewCloner --project=$P --title="Previews: copy the live database" --permissions=datastore.databases.clone
live="$T/live.yaml"; printf 'title: live-database-only\nexpression: %s\n' "'resource.name == \"projects/$P/databases/(default)\"'" > "$live"
grant preview-deployer projects/$P/roles/previewCloner --condition-from-file="$live"
for a in build runtime; do
  run gcloud iam service-accounts add-iam-policy-binding "$(sa preview-$a)" --project=$P --member="serviceAccount:$(sa preview-deployer)" --role=roles/iam.serviceAccountUser
done

step "Only our two workflows, as they are on main, may act as preview-deployer (no key)"
CHECK=(gcloud iam workload-identity-pools describe github --location=global --project=$P)
new gcloud iam workload-identity-pools create github --location=global --project=$P --display-name="GitHub"
W="$REPO/.github/workflows"
CHECK=(gcloud iam workload-identity-pools providers describe previews --workload-identity-pool=github --location=global --project=$P)
new gcloud iam workload-identity-pools providers create-oidc previews --workload-identity-pool=github --location=global --project=$P \
  --issuer-uri=https://token.actions.githubusercontent.com --attribute-mapping=google.subject=assertion.sub \
  --attribute-condition="assertion.repository_id == '$REPO_ID' && assertion.workflow_ref in ['$W/preview-publish.yml@refs/heads/main', '$W/preview-close.yml@refs/heads/main']"
run gcloud iam service-accounts add-iam-policy-binding "$(sa preview-deployer)" --project=$P --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$N/locations/global/workloadIdentityPools/github/*"

step "Tell the workflows where to sign in"
run gh variable set PREVIEW_IDENTITY_PROVIDER -R $REPO --body "projects/$N/locations/global/workloadIdentityPools/github/providers/previews"
echo; [ "$DO" = --do ] && echo "Done. Previews stay off until: gh variable set PREVIEWS -R $REPO --body on" || echo "Nothing done. Add --do to do it."
