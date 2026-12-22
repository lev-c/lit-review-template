---
name: update-template
description: Update this project's tools, instructions and skills to a newer version of the literature review template, without touching the user's own notes, PDFs or settings. Use when the user asks to update the template, or has downloaded a newer version.
---

# Update the template

The version is in `VERSION` (a date). The latest release is at https://github.com/lev-c/lit-review-template/releases (one download for Windows, one for Mac).

1. Ask the user to download the newer version for their system and unzip it somewhere **outside** this folder (for example Downloads). Ask for that folder's path. Compare its `VERSION` with this one; read its README for what changed and tell the user.
2. **Replace** these with the new versions (they belong to the template, not to the user): `tools/`, `zotero.cmd` / `zotero.sh`, `setup-windows.bat` / `setup-mac.command`, `.claude/skills/`, `.claude/settings.json`, `CLAUDE.md`, `README.md`, `VERSION`, `.gitignore`, `.gitattributes`.
   - If the user changed `CLAUDE.md` or `.claude/settings.json` themselves, show them the differences first and ask what to keep.
3. **Never touch:** `notes/` (including the brief and the status file), `pdfs/`, `zotero.json`, `.zotero-cache.json`, `.claude/settings.local.json`. The saved keys are outside this folder and stay as they are.
4. Mac: run `chmod +x zotero.sh setup-mac.command` afterwards.
5. Run `zotero test` and `zotero help` to check that the new helper works. If a new setting needs the user (for example an optional new key), tell them to run setup again.
