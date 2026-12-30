---
name: find-papers
description: Search for papers with OpenAlex, follow citations from key papers, check what is already in Zotero, and add new papers after the user approves a preview. Use when the user asks to find, search for or add papers, or to "snowball" from a paper.
---

# Find papers

`zotero` below means `./zotero.sh` (Mac; Windows in Git Bash) or `.\zotero.cmd` (Windows PowerShell; see CLAUDE.md for which characters to avoid there).

## Search (OpenAlex, free, read only)
- `zotero search WORDS [--from YEAR] [--to YEAR] [--type article|book|book-chapter|preprint|review] [--sort relevance|cited|newest] [--limit N]`
- Keep the default order (relevance). `--sort cited` on a broad query returns famous papers from other fields; use it only after narrowing with a phrase and years.
- An argument with spaces is searched as an exact phrase: `zotero search "politics of hope" democracy`.
- Each result line ends with `doi:...` (or `openalex:W...` when it has no DOI) and `[IN LIBRARY KEY]` when the user already has it.
- Without an OpenAlex key, everyone on the user's network shares about 100 searches a day (the first line shows how many are left). Search with purpose: a few well-built queries, not many small ones. If the allowance runs out, the message says how to get a free key; the user adds it by running setup again. Never ask for the key in chat.

## Snowball from key papers
- `zotero references DOI`: what a paper cites (older work it builds on), most cited first.
- `zotero cited-by DOI`: newer work citing it, most cited first. Good for "what happened since".

## Gaps: what the user's reading points to
`zotero gaps --collection "NAME"` (or `zotero gaps KEY KEY ...`) looks up what those papers cite (OpenAlex) and lists the works cited by at least 2 of them (`--min N` to change) that are **not** in the library, most cited by these papers first. Each line ends with `[cited by N: KEYS]`, the user's papers that cite it.
- Best on a collection of papers already judged relevant: what several of them cite is likely to matter. Say which papers cite each one.
- It costs about one OpenAlex search per 50 papers looked up, plus up to 4 to check the works found. Items without a DOI, or not in OpenAlex, are listed and left out: say so.
- The results are candidates like any search result: record them, check them with `has`, and add them only when the user asks (paywalled ones as below).

## What is new since the last search: `whats-new`
`zotero whats-new` runs every `search` and `cited-by` recorded in `notes/searches.md` again, for works published since that search was last run (each has its own date; `--since YYYY-MM-DD` sets one date for all). It shows up to 10 per search (`--limit N`, at most 50) and records each run in `searches.md`.
- Use it when the user returns to a review after weeks or months, or before finishing a draft, to catch new work.
- Each search costs one OpenAlex search, and at most the 25 most recent are run: with the free allowance, say how many it will run before you start.
- A search limited to earlier years (`--to`) is skipped, because it can have nothing new. `references` and `gaps` are not run again.
- "Published since" is the publication date OpenAlex records; works added to OpenAlex late with an older date are not shown. For a systematic review's update, run the full searches again instead.
- The results are candidates like any search result: record them (below), and add them only when the user asks.

## Record candidates
Write `notes/02_candidates.md` (or the next number): one line per paper with author, year, title, DOI or OpenAlex ID, and one line on why it might matter for the question. Group by theme. Mark the ones already in the library.

**The search record is kept for you.** Every `search`, `cited-by`, `references` and `gaps` run adds a row to `notes/searches.md` (date, query exactly as sent, filters, results found and shown). Only the helper writes that file: never edit it.

Scoping and systematic reviews: `notes/search_log.md` holds the rest of the record: why each search was run and what was taken from it (refer to the row in `searches.md` by date), and searches the user runs in other databases (they export the results as RIS or CSV into this folder; read the file from there):

| Date | Source | Query (exactly as run) | Filters | Results | Notes |
|---|---|---|---|---|---|

## Check before adding
- `zotero has DOI-or-title ...`: "IN LIBRARY", "SIMILAR" (probably the same paper with a slightly different title: ask), or "MISSING".
- **Never fabricate.** OpenAlex and Crossref records are what exists; do not "complete" a citation from memory. If a paper the user mentions cannot be found, say so.
- Works without a DOI (`openalex:W...`): `add-doi` cannot add them. Give the user the details to add by hand in Zotero, or look for a DOI on the publisher's page. For a web page or blog post: `add-web` (details taken from the page itself; preview, then `--yes`).

## Paywalled papers
Search results without ", open access" are probably paywalled. Do **not** add them to Zotero unless the user asks. List them in the candidates file and in chat with the full details and a clickable DOI link (`https://doi.org/DOI`), so the user can open them with their institution's access and decide.

## Add (only when the user asks, and with their approval of the preview)
1. `zotero add-doi DOI [DOI ...] --collection "NAME"`: a preview. It skips papers already in the library (by DOI or identical title) and says how to file them instead.
2. Show the preview; compare it with what the user expects (title, authors, year, journal).
3. After a clear yes: the same command with `--yes`. Then `zotero has` to confirm.
4. Papers already in the library but not in the collection: `zotero file ITEMKEY ... --collection "NAME"` (preview, then `--yes`).
5. New papers have no reading status yet. Offer to mark those without a PDF `to-pull` (`zotero status to-pull KEY ...`, preview, then `--yes`); `zotero missing-pdfs --collection "NAME"` later lists them with links for downloading.

To reorganize collections (move papers between them, rename or nest collections), use the organize-library skill.

If the key is read-only, the preview says so and lists the DOIs for Zotero's magic wand (Add Item by Identifier): give the user that list.

Update `notes/STATUS.md` (numbers, next steps) when done.
