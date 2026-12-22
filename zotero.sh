#!/bin/zsh
# Runs the Zotero helper on a Mac. Usage:  ./zotero.sh test   |   ./zotero.sh collections   |   ./zotero.sh help
# Uses only what comes with macOS (JavaScript for Automation, curl, the Keychain).
dir="${0:A:h}"
exec /usr/bin/osascript -l JavaScript "$dir/tools/zotero-mac.js" "$dir" "$@"
