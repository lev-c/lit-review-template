#!/bin/sh
# Runs the Zotero helper. Usage:  ./zotero.sh test   |   ./zotero.sh collections   |   ./zotero.sh help
# Mac: uses only what comes with macOS (JavaScript for Automation, curl, the Keychain).
# Windows, in Git Bash: runs the Windows helper (tools/zotero.ps1) directly, without cmd.exe and without Git Bash's
# rewriting of path-like arguments, so names with & | < > ^ % " or a leading / reach it unchanged.
dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*)
    ZOTERO_VIA=zotero.sh MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' \
      exec powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w "$dir/tools/zotero.ps1")" "$@" ;;
esac
exec /usr/bin/osascript -l JavaScript "$dir/tools/zotero-mac.js" "$dir" "$@"
