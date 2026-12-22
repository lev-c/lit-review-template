#!/bin/zsh
# One-time setup on a Mac: save your Zotero key in the Mac's Keychain (hidden) and choose the library for this project.
# Double-click this file in Finder. The first time, macOS may refuse to open it: right-click it, choose Open, then Open.
cd "${0:A:h}" || exit 1
# Clear macOS's "downloaded from the internet" flag on the files in this folder.
/usr/bin/xattr -dr com.apple.quarantine . 2>/dev/null
chmod +x zotero.sh setup-mac.command 2>/dev/null

SERVICE=zotero-claude
ACCOUNT=zotero-api-key
finish() { echo; read -k1 "?Press any key to close this window."; echo; exit "$1"; }

echo
echo "=== Zotero setup (one time) ==="
echo "Your key is hidden as you type. It is saved in this Mac's Keychain, for your user account only."
echo
echo "Your Zotero API keys are here (create or edit a key; see README.md, step 3):"
echo "    https://www.zotero.org/settings/keys      (Cmd+double-click to open it)"
echo

use_saved=""
if /usr/bin/security find-generic-password -s "$SERVICE" -a "$ACCOUNT" >/dev/null 2>&1; then
  read "answer?A saved Zotero key was found. Use it again? (Y/n) "
  [[ "$answer" == [nN]* ]] || use_saved=yes
fi
if [[ -z "$use_saved" ]]; then
  echo "No key yet? Create one on the page shown above."
  echo "The Mac now asks twice for \"password data\": paste your Zotero key each time and press Enter."
  echo "(Nothing shows as you paste. That is normal.)"
  if ! /usr/bin/security add-generic-password -U -s "$SERVICE" -a "$ACCOUNT" -l "Zotero key for Claude" -w; then
    echo "The key was not saved (the two entries may not have matched). Please run setup again."
    finish 1
  fi
fi

./zotero.sh setup-libraries || finish 1
echo
read "pick?Which library is this project for? (type the number) "
./zotero.sh setup-choose "$pick" || finish 1
finish 0
