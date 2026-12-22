---
name: screen
description: Screen candidate papers against the review's inclusion and exclusion criteria, with a recorded decision and reason for each, and keep PRISMA counts. Use for scoping and systematic reviews, or when the user asks to screen, sift or apply criteria to a list of papers.
---

# Screen papers

Screening decides which candidates are in the review. For a narrative review a short "keep / drop, why" list in the candidates file is enough; the rest of this skill is for scoping and systematic reviews.

## Rules
- Use only the criteria in `notes/00_project_brief.md`. If a paper does not fit the criteria cleanly, mark it **unsure** and ask; do not stretch or invent criteria. If the criteria need changing, propose the change to the user and record it (date and reason) in the brief.
- Never drop a paper silently. Every decision has a reason, taken from the criteria.
- Title and abstract screening is done from the abstract. Say so; it does not count as reading the paper (its reading status stays as it is).
- The user makes the final decisions. In a systematic review, a second person should screen too; your decisions are a first pass for them to check.

## Record
`notes/screening.md`, one table per stage:

| Item (key or DOI) | Author, year | Decision (include / exclude / unsure) | Reason (criterion) |
|---|---|---|---|

Stages: 1. title and abstract; 2. full text (only for those included at stage 1, after reading them; see the read-paper skill).

## PRISMA counts
Keep the numbers in a section `## PRISMA counts` in `notes/search_log.md`, in exactly this form (the helper reads it), and update it after each stage. Numbers in brackets are the parts (per source, per reason), separated by `;`:

```
## PRISMA counts
- Records identified from databases: 1,234 (OpenAlex 1,000; Scopus 234)
- Records identified from other sources: 6 (citation searching 6)
- Duplicates removed: 40
- Records screened: 1,200
- Records excluded: 1,100
- Reports sought for retrieval: 100
- Reports not retrieved: 5
- Reports assessed for eligibility: 95
- Reports excluded: 65 (not empirical 30; wrong population 30; not in English 5)
- Studies included in review: 30
```

- Take the database numbers from `notes/searches.md` (OpenAlex) and from the user's exports of other databases. Leave out the line for other sources if there were none.
- Never invent or estimate a number. If one is not known yet, leave its line out; the helper lists it as missing.

Then run `zotero prisma`. It draws the PRISMA 2020 flow diagram as `notes/prisma.svg` (open it in a browser, or insert it in Word with Insert, Pictures) and checks the arithmetic: each stage must follow from the one before, and the parts must add up to their total. Report every `MISSING` and `DOES NOT ADD UP` line to the user and fix the counts with them; do not adjust a number to make the sums work.

Update `notes/STATUS.md` after each screening session.
