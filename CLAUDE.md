# CLAUDE.md: Literature review project

This file is the hand-off for every Claude session in this folder. Read it first, then `notes/00_project_brief.md`.

## 1. Project (filled in at the start; see section 6)

Read `notes/00_project_brief.md` for the research question, audience, scope and source rules. If that file is still the blank template, do the first-run interview in section 6 before anything else.

## 2. Zotero access

The literature lives in the user's own Zotero library. Use the helper `zotero.cmd` in this folder (Windows). Run it from the project root as `.\zotero.cmd <command>`, or `./zotero.cmd <command>` in Git Bash.

| Command | What it does |
|---|---|
| `test` | Check the connection (read only). |
| `collections` | List collections and their keys. |
| `list [--collection KEY] [--tag NAME]` | List items. |
| `has DOI [DOI ...]` | Say which DOIs are already in the library. |
| `add-doi DOI [DOI ...] [--collection KEY] [--yes]` | Look up on Crossref and preview; adds only with `--yes`. Handles journal articles, book chapters, conference papers, preprints and books; anything else is added by hand in Zotero. |
| `tag ITEMKEY tag [tag ...] [--yes]` | Add tags (never removes). Preview unless `--yes`. |

**Key handling (strict)**
- The API key is stored encrypted on the user's computer and read by the helper. You never need it.
- Never ask the user to paste the key into chat. Never try to read, print, search for or copy the key file (`~/.zotero-claude/`).
- If `test` says no key or no library is set, tell the user to **double-click `setup.bat`** in this folder, then try again.
- If the helper reports HTTP 403 (blocked), stop and say so. Do not look for a workaround. Offer to work from a Zotero export file (CSL JSON or BibTeX) the user saves into this folder.
- There is no delete command. Never delete or edit existing Zotero items by any other route.

**Writing to Zotero**
- Write only when the user asks for a specific change. First show the preview (run without `--yes`), get a clear yes, then repeat with `--yes`.
- After writing, run `has` or `list` to confirm the items are there.
- Pick the collection from `collections`; ask if unsure which one.

## 3. Literature rules

- **Never fabricate citations.** Before adding a paper, check title, authors, journal, volume, pages and DOI against Crossref or the publisher page. `add-doi` does the Crossref check; still compare it with what the user expects.
- **Mark what has been read, using Zotero tags:**
  - `read-full` = the full text was read.
  - `abstract-only` = only the abstract or publisher page was seen.
  - `to-pull` = paywalled or not yet obtained.
- **Never summarize a paper from its abstract as if it had been read.** If you only have the abstract, say so and tag it `abstract-only`.
- **Paywalled papers:** you cannot open them and must never ask for the user's university login. Add the citation with the tag `to-pull`. The user downloads the PDF through their own library into `pdfs/`; then you read it and re-tag it `read-full`.
- **Source rules** (date cutoff, what counts as filling a gap) come from the brief. Follow them exactly.
- Give each claim with its evidence and say what it means for the question being asked.

## 4. Working rules

- Do not modify, move or delete existing files in this folder unless asked. Write new notes as new numbered files (`notes/01_...`, `notes/02_...`). Keep older versions and say which file is current.
- Record open questions for the user at the end of the working file instead of guessing.
- Privacy: do not send the user's name, email, institution or project details to outside services. If a service wants contact details, use a generic client name or ask the user.
- When the user says "read in full", read only the papers named.

## 5. Suggested workflow

1. **Brief** (`notes/00_project_brief.md`): question, scope, audience, source rules.
2. **Search plan** (`notes/01_search_plan.md`): themes, search terms, where to look.
3. **Candidates** (`notes/02_candidates.md`): papers worth considering, each with a one-line reason. Use `has` to see what is already in the library.
4. **Verify and add**: check each citation, preview, get the user's approval, add with `--collection`.
5. **Pull**: list `to-pull` items for the user to download into `pdfs/`.
6. **Read and tag**: read the PDFs; tag `read-full`.
7. **Synthesis** (`notes/03_synthesis.md`): what the literature says, gaps, open questions.

## 6. First run

If `notes/00_project_brief.md` is blank: run `.\zotero.cmd test`; then interview the user, a few questions at a time: research question, who will read the result, scope (what is in and out), date or quality limits for sources, which Zotero collections to use, and what the user already knows. Write the answers into the brief and confirm it with them.
