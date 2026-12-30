---
name: cite-and-export
description: Make reference lists in a citation style (APA by default) from Zotero, export BibTeX or RIS, and turn a note into a Word document. Use when the user asks for references, a bibliography, a citation style, BibTeX, RIS, or a Word version of a draft.
---

# Cite and export

`zotero` below means `./zotero.sh` (Mac; Windows in Git Bash) or `.\zotero.cmd` (Windows PowerShell; see CLAUDE.md for which characters to avoid there). The references are formatted by Zotero itself, from the user's own records: do not retype or "fix" them by hand. If a reference looks wrong, the record in Zotero needs correcting: tell the user which field, and offer to correct it with `zotero edit` (values from Crossref or the paper itself; preview, then `--yes`).

## Reference lists
- Specific items: `zotero cite ITEMKEY ITEMKEY ...`
- A whole collection: `zotero cite --collection "NAME"`
- The keys cited in a draft: collect the `[@ITEMKEY]` keys from the file (run `zotero check FILE` first, so that every key exists), then `zotero cite` with those keys.
- Style: `--style apa` (default), `chicago-author-date`, `modern-language-association`, `harvard-cite-them-right`, `american-sociological-association`, ... Any style ID from https://www.zotero.org/styles works. Ask the user which their field, journal or university requires.
- The output uses `*...*` for italics (Markdown).

## Files for other tools
- BibTeX (LaTeX, Overleaf): `zotero cite ... --format bibtex`, saved as `notes/references.bib`.
- RIS (EndNote, Mendeley, other reference managers): `--format ris`, saved as `notes/references.ris`.

## The final text, with APA citations
When a draft is done (and `zotero check` is clean), make the final version as a new file (`notes/03_synthesis_apa.md`, keeping the draft):
- Replace each `[@ITEMKEY]` with an APA 7 in-text citation, using the authors and year from `zotero cite` for that key (never from memory):
  - parenthetical: `[@KEY]` -> (Lindroth, 2019); two authors (Smith & Jones, 2020); three or more (Smith et al., 2021); with a page (Lindroth, 2019, p. 12); several in one parenthesis in alphabetical order, separated by semicolons;
  - narrative: `Lindroth [@KEY]` -> Lindroth (2019); in narrative text "and", not "&" (Smith and Jones (2020)).
  - Two works by the same author and year: 2019a, 2019b, as the reference list from `zotero cite` has them.
- Add the reference list from `zotero cite KEY ... --style apa` (every key cited, nothing else) under the Level 1 heading "References". Zotero sorts and formats it.
- Other styles: the same, with the style the user names.

## A Word document
From the final text, make the .docx with the docx skill (if it is available in this Claude), keeping italics and headings. Format it as APA 7 unless the user's own template says otherwise: 12-point Times New Roman (or 11-point Calibri or Arial), double-spaced, 1-inch (2.54 cm) margins, a 0.5-inch first-line indent for paragraphs, headings in the APA levels (Level 1 centred bold; Level 2 flush left bold; Level 3 flush left bold italic), page numbers top right, and the references with a 0.5-inch hanging indent. A section for the user's own document needs no title page. Tell the user that the citations in the Word file are plain text: for live Zotero citations, they can use the Zotero Word plugin on the final text.
