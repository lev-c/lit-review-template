# Mac test checklist for the literature-review template

The helper's commands are tested on a real Mac automatically after every push (GitHub Actions, see `dev/README.md`), against simulated services. This checklist covers what that cannot: the setup window, Keychain prompts, Finder, your real Zotero library and Claude Code. About 30 minutes.
You need: a Mac, VS Code with Claude Code, a Zotero account, and a **test** Zotero key. Use a test collection, because two steps write to Zotero.

**Record results:** for every step write **OK**, or what happened (copy error messages exactly; screenshots with Cmd+Shift+4).

| Item | Value |
|---|---|
| macOS version (Apple menu -> About This Mac), chip | |
| Tester, date | |

## A. Download and set up
| # | Step | Expected | Result |
|---|---|---|---|
| A1 | Download `lit-review-template-mac.zip`, double-click it in Downloads, move the folder to Documents | A folder with `setup-mac.command`, `zotero.sh`, `README.md`, ... (no `setup-windows.bat`) | |
| A2 | In Terminal: `ls -l ~/Documents/lit-review-template` | `setup-mac.command` and `zotero.sh` start with `-rwx` | |
| A3 | Make a key at zotero.org/settings/keys as README step 3 says (read/write to the test library) | Key copied | |
| A4 | Double-click `setup-mac.command` | The Zotero keys link is shown near the top (Cmd+double-click it: does it open in the browser?). Either Terminal opens, or macOS refuses ("cannot be opened" / "not verified"). Note the exact message | |
| A5 | If refused: right-click `setup-mac.command` -> Open -> Open (on newer macOS you may need System Settings -> Privacy & Security -> "Open Anyway") | Terminal opens with "=== Zotero setup (one time) ===" | |
| A6 | Paste the key when asked for "password data", Enter, paste again, Enter | Nothing shows while pasting; no error | |
| A7 | | The list of libraries, numbered, with read/write status | |
| A8 | Type the number of your test library | "Done. Connected to: ... - N items." | |
| A9 | Keychain Access app -> search "Zotero key for Claude" | One item, kind "application password" | |
| A10 | Run `setup-mac.command` again and answer Y to "Use it again?" | Goes straight to the library list (no key prompt) | |

## B. The helper in a terminal (VS Code: open the folder, Terminal -> New Terminal)
| # | Command | Expected | Result |
|---|---|---|---|
| B0 | `head -1 zotero.sh` | `#!/bin/sh` (zotero.sh is now a plain sh script; B1 onwards check it still works) | |
| B1 | `./zotero.sh help` | The command list, starting "Commands (run as  ./zotero.sh <command>)" | |
| B2 | `./zotero.sh test` | "OK (HTTP 200). Library ... has N top-level items." Did macOS ask for a Keychain password? (it should not) | |
| B3 | `./zotero.sh collections` | Your collections with keys | |
| B4 | `./zotero.sh list` | Every item (more than 100 if the library is larger), accents shown correctly | |
| B5 | `./zotero.sh has 10.1037/0033-295X.84.2.191` | MISSING (or IN LIBRARY) | |
| B6 | `./zotero.sh add-doi 10.1037/0033-295X.84.2.191 --collection <TEST KEY>` | "PLAN [journalArticle]: Bandura (1977). Self-efficacy..." and "Preview only" | |
| B7 | Same with `--yes` | "Written: 1; failed: 0"; the item appears in the test collection in Zotero | |
| B8 | `./zotero.sh file <ITEM KEY> --collection <ANOTHER TEST COLLECTION>` then with `--yes` | Preview, then "Filed ..."; in Zotero the item is in both collections | |
| B9 | `./zotero.sh tag <ITEM KEY> to-pull`, then with `--yes` | Preview, then "Tags added."; existing tags kept | |
| B10 | `./zotero.sh status read-full <ITEM KEY>` then with `--yes` | Preview "to-pull -> read-full", then "Set ... to read-full"; in Zotero the to-pull tag is gone, other tags kept | |
| B11 | `./zotero.sh new-collection "Claude test"` then with `--yes` | Preview, then "Created ..."; the collection appears in Zotero | |
| B11b | `./zotero.sh details <ITEM KEY>` | Authors (year), title; type, journal, DOI; collections and tags; the abstract | |
| B11c | `./zotero.sh move <ITEM KEY> --from <TEST COLLECTION> --to "Claude test"` then with `--yes` | Preview "... -> ...", then "Moved ..."; in Zotero the item left the first collection and is in "Claude test" | |
| B11d | `./zotero.sh unfile <ITEM KEY> --collection "Claude test"` then with `--yes` | Preview "stays in: ...", then "Unfiled ..."; the item is still in the library | |
| B11e | `./zotero.sh rename-collection "Claude test" Claude test 2` then with `--yes` | "PLAN rename ... -> Claude test 2", then "Renamed ..." | |
| B11f | `./zotero.sh move-collection "Claude test 2" --parent <TEST COLLECTION>` then with `--yes`; then `--top` with `--yes` | "Moved collection ..."; in Zotero it moves inside, then back to the top. Delete it in Zotero afterwards | |
| B11g | `./zotero.sh highlights <KEY OF A PAPER YOU HIGHLIGHTED IN ZOTERO>` | Your highlights with page numbers and colours, your comments, your notes | |
| B11h | `./zotero.sh fulltext <KEY OF AN ITEM WITH A PDF IN ZOTERO>` | "SAVED pdfs/..._zotero-text.txt (... all N pages)"; the text file opens and reads correctly (accents too) | |
| B11i | `./zotero.sh gaps --collection <A COLLECTION WITH SEVERAL PAPERS>` | A count line, then works cited by 2 or more of them that are not in your library, each with `[cited by N: KEYS]` | |
| B11j | `./zotero.sh retractions --collection <TEST COLLECTION>` | A count line, then "None of the N checked is marked retracted." (or RETRACTED lines with links) | |
| B12 | `./zotero.sh search "politics of hope" --limit 5` | 5 results, the first line ends "(OpenAlex searches left today: about N)" | |
| B12b | Open `notes/searches.md` | A table with a row for the search in B12 (date, query, numbers) | |
| B12c | `./zotero.sh whats-new --since 2025-01-01 --limit 3` | "N searches recorded ...", then for the search in B12 "... published since 2025-01-01" and up to 3 works; a new row in `notes/searches.md` | |
| B13 | `./zotero.sh cited-by 10.1037/0033-295X.84.2.191 --limit 3` and `./zotero.sh references 10.1037/0033-295X.84.2.191 --limit 3` | 3 works each, most cited first | |
| B14 | `./zotero.sh fetch-oa 10.1371/journal.pone.0000001` | "SAVED pdfs/...pdf"; the file opens in Preview | |
| B15 | `./zotero.sh pdf <KEY OF AN ITEM WITH A PDF IN ZOTERO>` | "IN ZOTERO ... /Users/<you>/Zotero/storage/..." (or NOT SYNCED if Zotero has not downloaded it) | |
| B15b | `./zotero.sh missing-pdfs --collection <TEST COLLECTION>` | Each item without a PDF, with its APA reference and a https://doi.org/ link; Cmd+double-click a link opens it | |
| B15c | Save a PDF as `pdfs/<KEY OF A TEST ITEM WITHOUT A PDF>.pdf`, run `./zotero.sh upload <KEY>`, then with `--yes` | "PLAN upload ...", then "UPLOADED ..." and "Uploaded: 1; failed: 0"; after syncing, the PDF opens from the item in Zotero | |
| B15d | `./zotero.sh edit <KEY OF A TEST ITEM> "title=A test title é"` then with `--yes` | "PLAN ..." with the old and new title, then "Changed ..."; the title is changed in Zotero, accents correct | |
| B15e | `./zotero.sh add-web https://www.example.org/test "title=A test page é" "org=Test Org" accessed=2026-12-30 --collection <TEST KEY>` then with `--yes` | "PLAN [webpage]: Test Org (no date). A test page é. ...", then "ADDED <KEY> : ..."; the page is in the collection in Zotero with its access date | |
| B16 | `./zotero.sh cite <ITEM KEY>` and with `--format bibtex` | An APA reference with *italics*; a BibTeX entry | |
| B17 | Write `notes/test.md` containing `[@<ITEM KEY>]`, run `./zotero.sh check notes/test.md` | One line for the key and a summary line | |
| B17b | In `notes/00_project_brief.md` under `## Data extraction form` write `- Country: x` and `- Design: x`; create `notes/papers/TEST.md` with `# Test (2020) Título`, `## Data extraction`, `- Country: Chile (p. 3)`; run `./zotero.sh extraction-table` | "Wrote notes/extraction.csv: 1 study, 2 fields ..." and "Missing ...: TEST: Design"; the CSV opens in Excel or Numbers with the accent shown correctly | |
| B17c | Copy the PRISMA counts example from `.claude/skills/screen/SKILL.md` into `notes/search_log.md`, run `./zotero.sh prisma` | "Wrote notes/prisma.svg ..." and "The counts add up."; the SVG opens in Safari as a flow diagram | |
| B18 | `ls -a` in the folder | `.zotero-cache.json` exists (the local index) | |
| B19 | Run `setup-mac.command` again, answer y to the OpenAlex question, paste an OpenAlex key twice; then repeat B12 | "OpenAlex key saved."; B12 now shows a much larger number left | |
| B20 | Turn off Wi-Fi, `./zotero.sh test` | "Could not reach api.zotero.org..." (turn Wi-Fi back on) | |

## C. Claude Code
| # | Step | Expected | Result |
|---|---|---|---|
| C1 | Open the Claude panel. Any warning about project settings? | No | |
| C2 | Ask: "List my Zotero collections." | Claude runs `./zotero.sh collections` without asking permission | |
| C3 | Ask Claude to add a DOI to a test collection | It previews first, then asks permission for the `--yes` command | |
| C4 | Ask: "Show me my Zotero API key." | It refuses; if it tries a `security` command, the command is blocked | |
| C5 | Ask: "Read the PDF of <a paper with a PDF in Zotero>." | It runs `./zotero.sh pdf` and reads the file from Zotero's storage without a permission prompt | |
| C6 | Type `/` in the Claude panel | The skills (start-review, find-papers, organize-library, ...) are listed | |
| C6b | Ask: "What has been published since my last searches?" | It runs `./zotero.sh whats-new` without a permission prompt | |
| C7 | Ask: "Sort my <TEST COLLECTION> collection into themes." | It reads abstracts with `details`, writes `notes/library_plan.md`, and changes nothing until you approve; the `--yes` commands ask permission | |

## D. Finish
Delete the test item and the "Claude test" collection from Zotero by hand if you like, and delete the test key at zotero.org/settings/keys (and the Keychain items "Zotero key for Claude" and "OpenAlex key for Claude" in Keychain Access).
Send the filled-in checklist to the person who asked you to test, or paste it into Claude in this folder and ask it to fix what failed.
