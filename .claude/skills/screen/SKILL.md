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
Keep these at the top of `notes/search_log.md`, and update them after each stage:
- Records found, per source (from `notes/searches.md` and the search log)
- Duplicates removed
- Records screened (title and abstract); excluded
- Full texts sought; not retrieved
- Full texts assessed; excluded, with the number for each reason
- Studies included

Offer to draw the PRISMA flow diagram from these numbers at the end.

Update `notes/STATUS.md` after each screening session.
