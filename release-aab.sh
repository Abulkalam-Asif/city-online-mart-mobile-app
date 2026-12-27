#!/usr/bin/env bash
# Builds the release bundle (AAB) for the Play Store. Run from the app/ folder.
# Needs your upload key (never commit it). It asks for the password; nothing is saved.
# Defaults: key file ~/abcmart-upload.jks, alias "upload", key password = store password.
# Override with UPLOAD_STORE_FILE, UPLOAD_KEY_ALIAS, UPLOAD_STORE_PASSWORD, UPLOAD_KEY_PASSWORD.
# Run `npx expo prebuild --platform android` first if app.json, icons or native packages changed.
# Raise android.versionCode in app.json (and prebuild) before every new upload.
set -eu

UPLOAD_STORE_FILE="${UPLOAD_STORE_FILE:-$(cygpath -m "$HOME/abcmart-upload.jks" 2>/dev/null || echo "$HOME/abcmart-upload.jks")}"
UPLOAD_KEY_ALIAS="${UPLOAD_KEY_ALIAS:-upload}"
[ -f "$UPLOAD_STORE_FILE" ] || { echo "Error: key file not found: $UPLOAD_STORE_FILE" >&2; exit 1; }
if [ -z "${UPLOAD_STORE_PASSWORD:-}" ]; then
  read -rsp "Upload key password: " UPLOAD_STORE_PASSWORD
  echo
fi
UPLOAD_KEY_PASSWORD="${UPLOAD_KEY_PASSWORD:-$UPLOAD_STORE_PASSWORD}"

AAB="android/app/build/outputs/bundle/release/app-release.aab"
rm -f "$AAB"

cd android
# These properties make Gradle sign with the upload key instead of the debug key
./gradlew :app:bundleRelease \
  -Pandroid.injected.signing.store.file="$UPLOAD_STORE_FILE" \
  -Pandroid.injected.signing.store.password="$UPLOAD_STORE_PASSWORD" \
  -Pandroid.injected.signing.key.alias="$UPLOAD_KEY_ALIAS" \
  -Pandroid.injected.signing.key.password="$UPLOAD_KEY_PASSWORD"
cd ..

[ -f "$AAB" ] || { echo "Error: bundle not found at $AAB" >&2; exit 1; }
echo "Bundle built: $(pwd)/$AAB"
