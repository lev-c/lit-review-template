---
name: cite-and-export
description: Make reference lists in a citation style (APA by default) from Zotero, export BibTeX or RIS, and turn a note into a Word document. Use when the user asks for references, a bibliography, a citation style, BibTeX, RIS, or a Word version of a draft.
---

# Cite and export

`zotero` below means `./zotero.sh` (Mac; Windows in Git Bash) or `.\zotero.cmd` (Windows PowerShell; see CLAUDE.md for which characters to avoid there). The references are formatted by Zotero itself, from the user's own records: do not retype or "fix" them by hand. If a reference looks wrong, the record in Zotero needs correcting; tell the user which field.

## Reference lists
- Specific items: `zotero cite ITEMKEY ITEMKEY ...`
- A whole collection: `zotero cite --collection "NAME"`
- The keys cited in a draft: collect the `[@ITEMKEY]` keys from the file (run `zotero check FILE` first, so that every key exists), then `zotero cite` with those keys.
- Style: `--style apa` (default), `chicago-author-date`, `modern-language-association`, `harvard-cite-them-right`, `american-sociological-association`, ... Any style ID from https://www.zotero.org/styles works. Ask the user which their field, journal or university requires.
- The output uses `*...*` for italics (Markdown).

## Files for other tools
- BibTeX (LaTeX, Overleaf): `zotero cite ... --format bibtex`, saved as `notes/references.bib`.
- RIS (EndNote, Mendeley, other reference managers): `--format ris`, saved as `notes/references.ris`.

## A Word document
When the user wants a draft in Word: replace each `[@ITEMKEY]` citation with an in-text citation in the chosen style (e.g. APA: (Author, Year, p. X)), add the reference list from `zotero cite`, and make the .docx with the docx skill (if it is available in this Claude), keeping italics. Tell the user that the citations in the Word file are plain text: if they want live Zotero citations, they can use the Zotero Word plugin on the final text.
