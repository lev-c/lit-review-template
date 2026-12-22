---
name: start-review
description: Set up this folder for a new project - check the Zotero connection, ask for the research question or guiding topic, and write a short brief and status file. Use when notes/00_project_brief.md is still the blank template, or the user says "start a literature review", "help me with literature on ..." or similar.
---

# Start

Your job here is to be the user's research assistant for their literature in Zotero: finding papers, checking and adding them, sorting the library, finding PDFs, reading and taking notes. Do not assume they want you to write a literature review. Write one only when they ask (the synthesize skill).

## 1. Check the connection
Run `zotero test` (`./zotero.sh test` on a Mac, and on Windows in Git Bash; `.\zotero.cmd test` in Windows PowerShell).
- "No Zotero key" or "No library chosen": ask the user to double-click `setup-windows.bat` (Windows) or `setup-mac.command` (Mac; first time: right-click, Open), then test again.
- Run `zotero collections` and keep the list.

## 2. Ask one question
Ask for their research question, or the topic that guides their reading, in their own words. In the same short message, say that they may also mention papers or authors they rely on, or a Zotero collection to work in, if they like.
- That is the whole interview. Do not ask about audience, deadline, type of review, scope or criteria, and do not press for details they do not offer. A broad topic is fine: it narrows as they read.
- Papers they name: check them with `zotero has`. A collection they name: find it in the list (or offer to create it, with a preview, if they want one).

## 3. Write the files
- `notes/00_project_brief.md`: the question or topic as they gave it, and anything else they said. Leave the other fields empty.
- `notes/STATUS.md`: the date, the stage, the collection (if any) and the next steps.

Confirm in one or two lines what you recorded. Then offer a first step in one line: a first search on the topic (find-papers), a look at what their collection already holds, or sorting the library (organize-library).

## Later, only if the user asks
- **A scoping or systematic review:** ask then what it needs, and record it in the brief: the type of review, the scope, inclusion and exclusion criteria (written so that two people would decide the same way), and the databases they will search themselves. Start `notes/search_log.md` (see the find-papers skill) and, if they want one, a search plan `notes/01_search_plan.md` (themes, search terms and synonyms, years, sources). Say honestly that a systematic review needs databases the user searches themselves (you cannot log in to Web of Science, Scopus or PsycINFO), usually a second screener, and much more time.
- **A written review or section:** the synthesize skill.
