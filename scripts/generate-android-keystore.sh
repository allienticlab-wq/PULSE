#!/usr/bin/env bash
set -euo pipefail

KEYSTORE_FILE="${1:-pulse-upload.jks}"
KEY_ALIAS="${2:-pulse-upload}"

if [ -f "$KEYSTORE_FILE" ]; then
  echo "Error: $KEYSTORE_FILE already exists. Move or rename it first so you never overwrite your Play Store upload key."
  exit 1
fi

echo "Generating Google Play Upload Keystore: $KEYSTORE_FILE (alias: $KEY_ALIAS)"
keytool -genkeypair -v \
  -keystore "$KEYSTORE_FILE" \
  -alias "$KEY_ALIAS" \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000

echo ""
echo "==================================================================="
echo "1) SHA-256 Certificate Fingerprint (for ANDROID_SHA256_FINGERPRINTS):"
echo "==================================================================="
keytool -list -v -keystore "$KEYSTORE_FILE" -alias "$KEY_ALIAS" | grep -E "SHA256:" || true

echo ""
echo "==================================================================="
echo "2) Base64 Keystore String (paste into GitHub Secret ANDROID_KEYSTORE_BASE64):"
echo "==================================================================="
base64 -w 0 "$KEYSTORE_FILE" 2>/dev/null || base64 "$KEYSTORE_FILE" | tr -d '\n'
echo ""
echo ""
echo "IMPORTANT: Keep $KEYSTORE_FILE backed up safely offline and NEVER commit it to Git."
