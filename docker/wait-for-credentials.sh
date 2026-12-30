#!/bin/sh
set -eu
FILE=/freqtrade/user_data/credentials.json
echo "Waiting for Bybit Demo API credentials..."
while ! python -c 'import json,sys; d=json.load(open(sys.argv[1])); e=d.get("exchange",{}); sys.exit(0 if e.get("key") and e.get("secret") else 1)' "$FILE" 2>/dev/null; do
  sleep 3
done
# Credentials are supplied by the private config file, never by inherited env vars.
unset FREQTRADE__EXCHANGE__KEY
unset FREQTRADE__EXCHANGE__SECRET
echo "Bybit Demo credentials found; starting Freqtrade."
exec freqtrade "$@"
