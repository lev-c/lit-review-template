---
name: read-paper
description: Find a paper's PDF, read it in full, write a structured note for it, and set its reading status in Zotero. Use when the user asks to read, summarise or take notes on specific papers, or to find their PDFs.
---

# Read a paper

`zotero` below means `.\zotero.cmd` (Windows) or `./zotero.sh` (Mac).

## 1. Find the PDF
`zotero pdf ITEMKEY ...` says, for each item:
- `IN PROJECT` (in `pdfs/`) or `IN ZOTERO` (with a path in Zotero's storage folder): read it from that path.
- `NOT SYNCED`: Zotero has a PDF, but not on this computer yet. Ask the user to open Zotero and let it sync, then try again. If they say it is there, their Zotero data folder may be elsewhere: ask them to look in Zotero (Settings, Advanced, Files and Folders, "Data Directory Location") and add `"zoteroDataDir": "THAT/FOLDER"` to `zotero.json` (forward slashes).
- `NO PDF`: try `zotero fetch-oa ITEMKEY ...`. It downloads only legal open-access copies (found by OpenAlex) into `pdfs/`, named `KEY_AuthorYear.pdf`, and checks that each really is a PDF.
- Still nothing (paywalled): the user downloads it through their library into `pdfs/`, named `KEY_AuthorYear.pdf` if they can. Never ask for their university login. Set the status `to-pull` and list it under "Waiting on you" in `notes/STATUS.md`.

Reading a PDF: use the Read tool with page ranges for long papers. If the text cannot be read (a scan without text), say so.

## 2. Read only what was asked
When the user names papers, read only those. Read the whole paper before writing the note.

## 3. Write the note
`notes/papers/ITEMKEY.md` (one file per paper; this file is kept up to date rather than numbered):

```markdown
# Author (Year). Title
- **Item key:** ITEMKEY   **DOI:**
- **Reading status:** read in full on YYYY-MM-DD (or: abstract only)
- **Question / aim:**
- **Design, data and sample:**
- **Main findings:** (with page numbers)
- **Limitations** (the authors' and yours):
- **Relevance to our question:**
- **Key quotes:** "..." (p. X)
- **Links:** agrees with / disputes / builds on [@ITEMKEY] ...
```
Get the reference line from `zotero cite ITEMKEY` if useful. Page numbers for every finding and quote; mark your own interpretation as yours.

## 4. Set the reading status (after the user's yes)
- Read in full: `zotero status read-full ITEMKEY --yes`
- Only the abstract or publisher page: `zotero status abstract-only ITEMKEY --yes`, and say clearly in the note and in chat that only the abstract was read. Never summarise a paper from its abstract as if it had been read.
`status` replaces the other two status tags and keeps every other tag.

Update `notes/STATUS.md` (numbers, what is waiting) when done.
