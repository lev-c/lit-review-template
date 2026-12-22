---
name: extract-data
description: Extract the same set of facts (design, sample, country, measures, findings...) from each included paper into its note, and collect them into one table (notes/extraction.csv) for the synthesis. Use for scoping and systematic reviews, or when the user asks for a data extraction form, an extraction table, a summary table of studies, or a comparison table.
---

# Extract data

`zotero` below means `./zotero.sh` (Mac; Windows in Git Bash) or `.\zotero.cmd` (Windows PowerShell; see CLAUDE.md for which characters to avoid there). The extraction lives in the paper notes; the table is made from them by the helper, so the two never disagree.

## 1. Agree the form (once, with the user)
Propose the fields from the research question and the type of review. Typical fields: country or setting, design, sample (size and who), dates of data collection, measures or concepts, main findings, limitations. Keep it short: every field is read in every paper.

Record the agreed form in `notes/00_project_brief.md`, in a section of its own, one field per line, with what to record:

```markdown
## Data extraction form
- Country: where the data come from
- Design: e.g. survey, experiment, interviews, case study
- Sample: size and who (n = ...)
- Main finding: one sentence, on our question
```

Field names are the table's column names: keep them short and do not rename them later (a renamed field becomes a new column).

## 2. Pilot on 2 or 3 papers
Extract from two or three varied papers first and show the user the result. Change the form now if fields are unclear, missing or never reported. Record changes (date and reason) in the brief.

## 3. Extract, paper by paper
Only from papers read in full (see the read-paper skill), and only from the paper's text: never from the abstract, from memory or from another paper. Add a section to the paper's note `notes/papers/ITEMKEY.md`, one line per field of the form, in the same order and with the same names:

```markdown
## Data extraction
- Country: Chile (p. 3)
- Design: panel survey, 3 waves (p. 4)
- Sample: n = 1,204 adults (p. 5)
- Main finding: hope predicts turnout, not protest (p. 9)
```

- A page number (or section) for every value.
- `NR` (not reported) when the paper does not say. Never guess or fill in from what is typical. If the paper is ambiguous, give what it says and add "(unclear)".
- One value per field. A longer value may continue on indented lines below it; a repeated field is joined with "; ".
- Your own judgements (for example a quality rating) are marked as yours.

## 4. Make the table
`zotero extraction-table` collects the sections into `notes/extraction.csv` (opens in Excel; one row per paper, columns Item key, Study, then the form's fields). It needs no Zotero connection. It reports:
- **Missing**: fields with no line or no value in a paper. Fill each one, with `NR` if the paper does not report it.
- **Not in the brief's form**: field names that are not in the form (often a typo or a renamed field). Correct the note, or add the field to the form with the user.

Run it again after every change; it replaces the CSV each time. The notes are the record; the CSV is made from them. Do not edit the CSV by hand.

## 5. Check
In a systematic review a second person should check the extraction (all papers, or a sample). Offer the user the table and the notes for that, and record who checked what in `notes/search_log.md`.

Update `notes/STATUS.md` (papers extracted, papers left, what is waiting on the user) when done.
