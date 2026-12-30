# Changelog: literature-review template

## Unreleased (upload PDFs to Zotero, correct records, add web pages)
- New command `add-web URL title=... accessed=... | FILE [--collection C] [--yes]` in both helpers: adds web pages and blog posts from the
  details given (the page is not opened). Preview first; skips addresses already in the library (compared without http(s), www, a final
  slash or case); refuses entries without a title or access date. Prints the new item keys. 3 new scenarios (60 in all).
- New command `edit ITEMKEY FIELD=VALUE [...] | FILE [--yes]` in both helpers: corrects fields of items, their type and the names of
  authors (`author2`). Fields are checked against Zotero's list for the item type. Preview with old and new values; refuses to empty a
  field, and a type change that would lose a filled-in field. 3 new scenarios.
- New command `upload ITEMKEY [...] | --collection C [--yes]` in both helpers: attaches the PDFs in `pdfs/` (`KEY.pdf`, `KEY_*.pdf`) to their
  items as stored files (Zotero Web API v3 file upload: attachment record, permission, storage, register). Preview first. Skips items that
  have a PDF in Zotero, files that are not PDFs, and keys with several files; `If-None-Match: *`, so no file is ever replaced. The Zotero
  key is not sent to the storage address. A record left without its file is reported and finished by the next run. 403 and 413 stop.
- CLAUDE.md, README.md, the read-paper, find-papers and cite-and-export skills and the Mac checklist updated; 5 new scenarios for `upload`;
  the mock server simulates the storage.

## 2026-12-22 (a shorter start; writing only on request, in APA style)
- start-review asks one question (the research question or guiding topic; papers and a collection optional) instead of a
  seven-part interview. Type of review, scope, criteria and audience are asked only when the user wants a scoping or systematic review,
  or a written text. The search plan is no longer written by default. The brief template is shortened to match.
- CLAUDE.md: Claude is the user's assistant for finding and organising literature; it writes a review only when asked.
- synthesize: formal academic prose in APA 7 (paragraphs, APA heading levels, hedged claims, APA tense, no lists, bold or chat
  phrasing; a truthful account of how the literature was found). cite-and-export: the rules for turning `[@KEY]` into APA 7 in-text
  citations (parenthetical and narrative), the reference list under "References", and APA 7 formatting for the Word version.

## 2026-12-22 (Windows: awkward names)
- `.\zotero.cmd` goes through cmd.exe, which cuts an argument at `& | < > ^` when it has no spaces (`R&D` ran "D" as a command),
  expands `%NAME%`, and (from PowerShell 5.1) loses `"` inside arguments; Git Bash also rewrote path-like arguments (`/Methods`). None
  of this can be fixed inside a .cmd file. `zotero.sh` is now POSIX sh and is in both downloads: on Windows (Git Bash) it starts
  `powershell.exe -File tools\zotero.ps1` directly, with `MSYS_NO_PATHCONV=1` and `MSYS2_ARG_CONV_EXCL='*'`, and every argument
  arrives as typed (only a trailing double backslash loses one). Help then says `./zotero.sh` (`ZOTERO_VIA`). A root `zotero.ps1` run
  in-process was rejected: PowerShell turns `007`, `1e3`, `234567KB` (a valid item key) into numbers and `A,B` into a list.
- `--collection`, `--parent`, `--from`, `--to`: when no name matches exactly (ignoring case), names are compared without accents,
  punctuation or spacing (as titles are), so curly and straight apostrophes, double spaces and `R D` for `R&D` all match; several
  matches stop with "Several collections match ...". Fixed on the way: PowerShell 5.1 has no `.Count` on a single object.
- CLAUDE.md: prefer `./zotero.sh` on Windows; the PowerShell rules (no `& | < > ^ % "`, collections by key, straight quotes; what the
  "is not recognized" error means). Skills point to it. New `dev/test-wrappers.js` (also in the Windows CI job); 1 new scenario (49).

## 2026-12-22 (data extraction, what's new, PRISMA diagram)
- New command `extraction-table` in both helpers (no Zotero needed): reads the brief's "## Data extraction form" bullets (field names,
  in order) and each `notes/papers/*.md` "## Data extraction" section ("- Field: value"; indented lines continue a value; a repeated field
  is joined with "; "; `###` subheadings stay in the section), and writes `notes/extraction.csv` (UTF-8 with BOM, CRLF, for Excel):
  Item key, Study (the note's first "# " line), the form's fields, then fields not in the form. Reports missing values per paper and the
  extra fields. Field names match case-insensitively.
- New command `whats-new [--since YYYY-MM-DD] [--limit N]`: reads the `search` and `cited-by` rows of `notes/searches.md` (one per
  distinct query and filters; last run = latest date, "new since" rows included), runs each again (at most the 25 most recent) with
  `from_publication_date` (cited-by: `cites:W...`, newest first), skips a search whose `--to` year is past, and records each run as
  "OpenAlex search, new since DATE". `from_created_date` would be better but is premium-only in OpenAlex.
- New command `prisma`: reads the "## PRISMA counts" section of `notes/search_log.md` (fixed labels, "Label: 1,234 (part 1,000; part
  234)") and writes `notes/prisma.svg`, a PRISMA 2020 flow diagram (plain SVG, whole-number coordinates, wraps text, keeps "(n = N)"
  together); reports missing counts, stages that do not follow from the one before, and parts that do not add up to their total.
- New skill extract-data (form agreed with the user and recorded in the brief, pilot on 2-3 papers, full text only, page numbers, NR,
  never guess, second checker). find-papers (whats-new), screen (the exact counts form, `prisma`), synthesize, CLAUDE.md, README,
  settings and the brief template (an empty "Data extraction form" section) updated.
- The Mac test job runs on `macos-26-intel`: on `macos-latest` (Apple Silicon) GitHub twice found no free machine and cancelled the
  job unrun after 15 minutes in the queue.
- Tests: scenario files may be in subfolders; files written by a command are compared byte for byte between the helpers; 10 new
  scenarios (48 in all).

## 2026-12-22 (retractions, search record, automatic releases)
- New command `retractions --collection C | KEY ...` in both helpers: OpenAlex's `is_retracted` for each item with a DOI (shared lookup
  `worksForDois` / `Works-ForDois`: 50 DOIs per request, a DOI with `,` or `|` on its own; also used by `gaps`). `check FILE` now ends
  with "Retractions (OpenAlex): ..." and a RETRACTED line per retracted source; if OpenAlex fails it says "Retractions not checked: ..." and
  the rest of the check still stands (soft OpenAlex calls).
- Search record: `search`, `cited-by`, `references` and `gaps` add a row to `notes/searches.md` (date and time, source, query as sent,
  filters, results, shown), creating it with a header; errors add nothing. Only the helper writes it; `search_log.md` keeps notes and other
  databases. Skills (find-papers, screen, start-review, synthesize), CLAUDE.md, README, settings updated.
- `.github/workflows/release.yml` (Actions -> release -> Run workflow): runs the tests workflow (now also `workflow_call`), checks
  `VERSION` (a date, optionally with a letter; not yet released), builds the zips and publishes release `v<VERSION>` with both attached.
- Tests: the test runner also requires identical `notes/searches.md` from both helpers (times masked); mock: `is_retracted` (W3) and
  `/__oa429`; 2 new scenarios (38 in all).

## 2026-12-22 (gaps, highlights, tests on a real Mac)
- New command `gaps --collection C | KEY ... [--min 2] [--limit 20]` in both helpers: looks up the papers in OpenAlex (filter `doi:`, 50
  per request; a DOI with `,` or `|` on its own), counts the works they cite, and lists those cited by at least N of them that are not in
  the library (by DOI or title), ranked by how many cite them, with the citing keys. At most 200 candidates are checked.
- New command `highlights KEY ... | --collection C`: the user's annotations from Zotero's PDF reader (children of each attachment: type,
  colour name, page label, text, comment; in reading order) and child notes as plain text.
- New command `fulltext KEY ...`: Zotero's full-text index of the item's PDF (`/items/ATT/fulltext`) saved as
  `pdfs/KEY_zotero-text.txt`, with the pages covered. `pdf` suggests it for NOT SYNCED; `pdf` and `missing-pdfs` count only `.pdf` files
  in `pdfs/`. The Windows helper reads that response with a JSON reader without the 2 MB limit.
- Skills: find-papers (gaps), read-paper (fulltext; highlights kept apart from the paper's content in the note). CLAUDE.md, README, settings.
- Tests moved into the template repository as `dev/` (left out of the downloads). New `.github/workflows/tests.yml`: on GitHub's Mac the
  real Mac helper runs every scenario against the mock and must agree with the stand-in (`REAL_MAC=1`, temporary keychain); on Windows the
  Windows helper against the stand-in. 3 new scenarios (36 in all).

## 2026-12-22 (sorting the library)
- New commands in both helpers: `unfile KEY ... --collection C` (out of one collection; stays in the library), `move KEY ... --from A --to B`,
  `rename-collection C NEW NAME`, `move-collection C --parent P | --top` (refuses a collection inside itself or its own sub-collections, and
  same-named siblings), `details KEY ... | --collection C` (abstract, type, publication, DOI, collections, tags). All writes preview first.
  Still no delete command, for items or collections.
- Faster bulk changes: `file`, `unfile`, `move` and `status` send up to 50 items per request (Zotero's batch `POST /items` with each item's
  key and version and only the changed field); a stale item is reported as `FAILED KEY : ... (it changed in the meantime; run the command again)`
  and the others still go through. The write token is now sent only when creating (`add-doi`, `new-collection`).
- New skill organize-library: reads abstracts, writes `notes/library_plan.md` with a reason per paper, applies only the approved parts, leaves
  empty collections for the user to delete. CLAUDE.md, README and settings (new commands allowed; `--yes` still asks) updated.
- Tests: the mock takes batch updates with per-object version checks (and `/__stale` to force a 412); 7 new scenarios (33 in all, both
  helpers agree), including 60 items in two requests with one stale item. Mac checklist: B11b-B11f, C7.

## 2026-12-22 (paywalled papers)
- New command `missing-pdfs [--collection C] [--style S]` in both helpers: the items with no PDF in Zotero (any PDF attachment except web
  links, found with one paged `items?itemType=attachment` request) or in `pdfs/`, each with its full reference (Zotero's `include=bib,data`,
  batches of 50) and a link: the DOI (only characters that break links encoded), else the item's web address. Optional `"proxy"` prefix in
  `zotero.json` (e.g. EZproxy `.../login?url=`) for off-campus institutional access; setup keeps it (and `zoteroDataDir`).
- Behaviour: paywalled papers Claude finds are listed with DOI links and added to Zotero only if the user asks; `to-pull` only with the user's
  agreement (find-papers, read-paper, CLAUDE.md, README).
- Tests: 2 new scenarios (26 in all, both helpers agree); the Mac-layer and Windows setup checks keep `proxy`.

## 2026-12-22 (version 2026-12-22: research features)
- New commands in both helpers: `search`, `cited-by`, `references` (OpenAlex), `fetch-oa` (legal open-access PDFs into `pdfs/`, kept only if
  they are PDFs), `pdf` (where each PDF is: `pdfs/` or Zotero's storage; `zoteroDataDir` in `zotero.json` overrides `~/Zotero`), `status`
  (swaps the reading-status tag, keeps the others and their types), `new-collection`, `cite` (Zotero's own styles; text, BibTeX, RIS; batches of
  50), `check` (`[@ITEMKEY]` citations in a note against the library and reading status).
- `has` also matches titles (case, accents and punctuation ignored; "SIMILAR" for one title inside another); `add-doi` skips identical titles.
  `--collection`/`--parent` take a name or a key (ambiguous names refused). Search arguments with spaces are exact phrases (quotes added by the
  helper, because PowerShell drops them).
- Read-only keys: setup records `write` in `zotero.json`; previews say so and `--yes` stops with the manual route (DOIs for Zotero's magic wand).
- Local index `.zotero-cache.json`: full download once, then `format=versions` and only changed items. Zotero 429: waits (Retry-After, at most
  30 s) and retries twice. Optional OpenAlex key: setup offers it (Windows `openalex.dat`, DPAPI; Mac Keychain account `openalex-api-key`); sent as
  `Authorization: Bearer` to OpenAlex only. Message with https://openalex.org/settings/api when the free allowance is used up.
- Windows helper rewritten around `HttpWebRequest` (status codes and headers without exceptions); setup reports a refused key clearly.
- Skills in `.claude/skills/`: start-review (incl. narrative/scoping/systematic), find-papers, screen (criteria, reasons, PRISMA counts),
  read-paper (per-paper notes `notes/papers/KEY.md`), synthesize, cite-and-export, update-template. `CLAUDE.md` shortened to rules + skill map.
  New `notes/STATUS.md` (kept up to date each session; tracked in git), brief has type of review, criteria and where to search; `VERSION`.
- README: can/cannot table, example session, OpenAlex key, privacy of notes, updating, new troubleshooting rows (all links full https).
- Settings: the new commands allowed (`--yes` still asks), `Read(~/Zotero/storage/**)`, deny `*openalex-api-key*`.
- Tests: new `test-commands.js` (both helpers, 24 scenarios, identical output and requests), `mock-server.js` (Zotero, OpenAlex, Crossref,
  downloads), `mac-shim.js`; `test-core.js` reduced to real Crossref; `test-mac-layer.js` rewritten.
- Verified: all tests pass on Windows; real OpenAlex search, references and fetch-oa from the Windows helper; Windows setup with scripted
  answers (typed key, read-only library, OpenAlex key saved, wrong key refused). Real-world finding: `--sort cited` on broad words returns
  unrelated famous papers, so the find-papers skill recommends relevance order and phrases.
- Not verified: real Zotero writes of the new commands (`status`, `new-collection`), `pdf` against a real Zotero storage folder, and anything on a
  real Mac (see `mac-test-checklist.md`, section B).

## 2026-12-22 (Mac support)
- Both setups show the Zotero keys page (https://www.zotero.org/settings/keys) near the top, before any question; every message gives the full, clickable link.
- Setup files named by system so users know which to double-click: `setup-windows.bat` (was `setup.bat`) and `setup-mac.command`; all messages, docs, tests and packaging updated.
- Mac helper with nothing to install: `zotero.sh` -> `tools/zotero-mac.js` (macOS's built-in JavaScript for Automation) with the logic in
  `tools/zotero-core.js`; web requests with `curl`; the key in the Keychain (service `zotero-claude`, account `zotero-api-key`), piped from
  `security` into curl's configuration so it never appears in a command line. Same commands, messages and preview/`--yes` rules as `zotero.ps1`.
- `setup-mac.command` (double-click): saves the key with `security add-generic-password ... -w` (the Mac asks for it, hidden), lists the reachable
  libraries, writes `zotero.json`; clears the quarantine flag and makes the scripts executable.
- `.claude/settings.json`: `./zotero.sh` commands (allow; `--yes` asks); deny rules for the Keychain item, `find-generic-password`, `dump-keychain`,
  `osascript` and running `zotero-mac.js` directly. `CLAUDE.md` and `README.md` cover both systems. `.gitattributes` keeps Mac scripts LF.
- `zotero.ps1` setup text pointed to a nonexistent `START_HERE.md`; now `README.md`.
- New development folder `lit-review-dev/` (tests, packaging into a Windows and a Mac zip, Mac checklist).
- Verified on Windows: `test-core.js` (Crossref records identical to `zotero.ps1` for 7 DOIs: article, preprint, 2 books, edited book, chapter,
  conference paper; help text identical; all commands against a simulated library incl. paging, `file`, `tag` types, errors);
  `test-mac-layer.js` (all commands through real curl/bash with stand-ins for macOS; key never in a command line; temp files removed);
  both zips list and extract correctly with the Mac scripts executable.
- Not verified: anything on a real Mac (JXA, Keychain prompts, `setup-mac.command`, Gatekeeper); real writes to Zotero from either helper's
  `file` command. See `mac-test-checklist.md`.

## 2026-12-22 (`file` command)
- `zotero.ps1 file ITEMKEY ... --collection KEY [--yes]`: puts existing items into a collection (keeps other collections, no copies, refuses
  notes/attachments, version check). `add-doi` points to it for DOIs already in the library. `CLAUDE.md`, `README.md`, settings updated.
