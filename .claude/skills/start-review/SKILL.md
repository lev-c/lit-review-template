---
name: start-review
description: Start a new literature review in this folder - check the Zotero connection, interview the user, choose the type of review, and write the project brief, the status file and a search plan. Use when notes/00_project_brief.md is still the blank template, or the user says "start a literature review" or similar.
---

# Start a review

## 1. Check the connection
Run `zotero test` (`./zotero.sh test` on a Mac, and on Windows in Git Bash; `.\zotero.cmd test` in Windows PowerShell).
- "No Zotero key" or "No library chosen": ask the user to double-click `setup-windows.bat` (Windows) or `setup-mac.command` (Mac; first time: right-click, Open), then test again.
- Run `zotero collections` and keep the list for the interview.

## 2. Interview (a few questions at a time, not all at once)
1. The research question(s), in their words.
2. Who will read the result, and in what form (thesis chapter, article section, grant background, report). Deadline.
3. **Type of review.** Explain briefly and let them choose:
   - **Narrative:** an expert overview. Flexible searching; the user's judgement decides what goes in. Most thesis chapters and article introductions.
   - **Scoping:** maps what exists on a broad topic (what has been studied, how, where the gaps are). Searches are recorded; every paper is screened against stated criteria; results are counted (PRISMA-ScR).
   - **Systematic:** answers a focused question from all eligible studies, with a protocol, recorded searches in several databases, screening with reasons, and quality assessment (PRISMA). Say honestly: this needs databases the user searches themselves (Claude cannot log in to Web of Science, Scopus or PsycINFO), usually a second screener, and much more time.
4. Scope: what is in and what is out (topics, populations, methods, years, languages, kinds of sources).
5. For scoping and systematic: inclusion and exclusion criteria, written so that two people would decide the same way.
6. Which Zotero collection to use. If none fits, offer to create one: `zotero new-collection "NAME"` (preview), then with `--yes` after they agree. Sub-collections with `--parent`.
7. What they already know: key papers, authors, debates. Check those papers with `zotero has` (DOIs or titles).

## 3. Write the files
- `notes/00_project_brief.md`: fill in every field from the answers; read it back to the user and correct it until they agree.
- `notes/STATUS.md`: stage "brief", the collection, the next steps.
- `notes/01_search_plan.md`: themes, search terms (synonyms, related concepts, key authors), year limits, where to search (OpenAlex through Claude; anything the user searches themselves), and how to snowball from key papers (`cited-by`, `references`).
- Scoping or systematic: also start `notes/search_log.md` (see the find-papers skill; OpenAlex searches are recorded automatically in `notes/searches.md`).

Then suggest the next step: finding papers (the find-papers skill).
