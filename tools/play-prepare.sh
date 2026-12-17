#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
# Copyright 2026 Bipe contributors
#
# What Bipe adds to the house Play release (store-release.yml, job play; michellzappa/factory
# standards/release.md): the version (tools/version.mjs, ADR 0088) and the store push values.
# It writes to $GITHUB_ENV. REPO_VARS holds the variables of the environment play-release as JSON.
set -euo pipefail

props=""
missing=""
for pair in bipeFirebaseAppId=STORE_FIREBASE_APP_ID bipeFirebaseProjectId=STORE_FIREBASE_PROJECT_ID \
  bipeFirebaseApiKey=STORE_FIREBASE_API_KEY bipeFirebaseSenderId=STORE_FIREBASE_SENDER_ID; do
  value=$(printf '%s' "$REPO_VARS" | jq -r --arg name "${pair#*=}" '.[$name] // ""')
  [ -n "$value" ] || missing="$missing ${pair#*=}"
  props="$props${props:+$'\n'}ORG_GRADLE_PROJECT_${pair%%=*}=$value"
done
if [ -n "$missing" ]; then
  # A store build without push must not reach Play.
  echo "::error::Not set in the environment play-release:$missing"
  exit 1
fi

# --gradle prints: -PbipeVersionName=X -PbipeBuildNumber=N -PbipeCommit=SHA
version=""
number=""
for arg in $(node tools/version.mjs --gradle); do
  name=${arg#-P}
  case "$name" in
    bipeVersionName=*) version=${name#*=} ;;
    bipeBuildNumber=*) number=${name#*=} ;;
  esac
  props="$props"$'\n'"ORG_GRADLE_PROJECT_$name"
done
[ -n "$version" ] && [ -n "$number" ] || { echo "::error::tools/version.mjs gave no version"; exit 1; }

printf '%s\nVERSION=%s\nBUILD_NUMBER=%s\n' "$props" "$version" "$number" >> "$GITHUB_ENV"
echo "Bipe $version ($number)"
