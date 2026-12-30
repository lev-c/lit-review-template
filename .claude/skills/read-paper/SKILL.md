---
name: read-paper
description: Find a paper's PDF, read it in full, write a structured note for it, and set its reading status in Zotero. Use when the user asks to read, summarise or take notes on specific papers, or to find their PDFs.
---

# Read a paper

`zotero` below means `./zotero.sh` (Mac; Windows in Git Bash) or `.\zotero.cmd` (Windows PowerShell; see CLAUDE.md for which characters to avoid there).

## 1. Find the PDF
`zotero pdf ITEMKEY ...` says, for each item:
- `IN PROJECT` (in `pdfs/`) or `IN ZOTERO` (with a path in Zotero's storage folder): read it from that path.
- `NOT SYNCED`: Zotero has a PDF, but not on this computer yet. Try `zotero fulltext ITEMKEY` (below), or ask the user to open Zotero and let it sync, then try again. If they say it is there, their Zotero data folder may be elsewhere: ask them to look in Zotero (Settings, Advanced, Files and Folders, "Data Directory Location") and add `"zoteroDataDir": "THAT/FOLDER"` to `zotero.json` (forward slashes).
- `NO PDF`: try `zotero fetch-oa ITEMKEY ...`. It downloads only legal open-access copies (found by OpenAlex) into `pdfs/`, named `KEY_AuthorYear.pdf`, and checks that each really is a PDF.
- Still nothing (paywalled): the user downloads it with their institution's access. Never ask for their university login. Give them the reference and link (below), and list it under "Waiting on you" in `notes/STATUS.md`. Offer to set the status `to-pull`; do it only if they agree.

## Many papers without PDFs: `missing-pdfs`
`zotero missing-pdfs --collection "NAME"` (or without `--collection`: the whole library) lists every item that has no PDF in Zotero or in `pdfs/`, each with its full reference (`--style` as in `cite`) and a link (its DOI, or its web address).
- Give the user the list with the links clickable. If they want it kept, save it as `notes/to_download.md`, one checklist line per paper (`- [ ] reference  link`).
- How to add each PDF: open the link on campus or signed in to the library, download the PDF, and drag it onto the item in Zotero (it becomes that item's attachment and syncs). Or save it in `pdfs/` as `KEY_Author.pdf`. Afterwards run `missing-pdfs` or `pdf` again to see what is still missing.
- **Off campus:** if the user's library has a proxy address (EZproxy or similar, often called "off-campus access"), the links can open through it. Ask the user for the address from their library's website; never guess it. It must be a prefix that goes in front of a web address, such as `https://proxy.example.edu/login?url=`. Add it to `zotero.json` as `"proxy": "..."`, run `missing-pdfs` again, and ask the user to try one link. If their library uses a different kind of address (for example `doi-org.proxy.example.edu`), say that this is not supported and leave the links plain.

**Putting PDFs from `pdfs/` into Zotero** (only when the user asks): `zotero upload ITEMKEY ...` or `zotero upload --collection "NAME"` shows which files would be attached to which items; show the preview, and after a clear yes repeat it with `--yes`. It takes files named `KEY.pdf` or `KEY_anything.pdf`, never replaces a PDF Zotero already has, and uses the storage of the library's owner. In a group library every member can open the files: say so. If it stops with HTTP 403 or 413, tell the user what it says.

Reading a PDF: use the Read tool with page ranges for long papers. If the text cannot be read (a scan without text), say so.

## Zotero's text, when the PDF is not on this computer: `fulltext`
`zotero fulltext ITEMKEY ...` saves the text Zotero extracted from the item's PDF (synced from the user's other computers) as `pdfs/ITEMKEY_zotero-text.txt`, and says how many pages it covers.
- "all N pages": you can read the paper from it; say it was read from Zotero's text (figures and tables are missing or jumbled, and there are no page numbers: cite sections instead).
- "only X of N pages": part of the paper only. It does not count as read in full.
- `NO TEXT`: Zotero has not indexed that PDF. Ask the user to open it once in Zotero, or to let Zotero sync.

## The user's own highlights and notes: `highlights`
`zotero highlights ITEMKEY ...` (or `--collection "NAME"`) prints what the user marked in Zotero's PDF reader (highlights, underlines, comments, page numbers, colours) and their notes on the item.
- Run it before writing a note on a paper the user has worked on. Their highlights show what they found important; their comments are their views.
- In the note, keep them apart from the paper's content, under **"Your highlights"**, and mark their comments as theirs. Do not present their comments as the authors' claims.
- If the user has a colour scheme (for example yellow = finding, red = disagree), ask once and record it in `notes/00_project_brief.md`.
- Only annotations in Zotero's own database are listed. Highlights saved inside the PDF by another app are not, until the user imports them in Zotero (see https://www.zotero.org/support/pdf_reader).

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
- **Your highlights:** (from `zotero highlights`; your comments marked as yours)
- **Links:** agrees with / disputes / builds on [@ITEMKEY] ...
```
Get the reference line from `zotero cite ITEMKEY` if useful. Page numbers for every finding and quote; mark your own interpretation as yours.

## 4. Set the reading status (after the user's yes)
- Read in full: `zotero status read-full ITEMKEY --yes`
- Only the abstract or publisher page: `zotero status abstract-only ITEMKEY --yes`, and say clearly in the note and in chat that only the abstract was read. Never summarise a paper from its abstract as if it had been read.
`status` replaces the other two status tags and keeps every other tag.

Update `notes/STATUS.md` (numbers, what is waiting) when done.
