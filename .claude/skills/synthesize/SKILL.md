---
name: synthesize
description: Write the synthesis of the literature - themes, agreements, disagreements, gaps - with every claim cited as [@ITEMKEY], and check the citations against Zotero. Use when the user asks to write up, synthesise, draft the review or a section of it, or check a draft's citations.
---

# Synthesise

## Before writing
- Read `notes/00_project_brief.md` (question, audience, format) and the paper notes in `notes/papers/`.
- Build the synthesis from papers marked `read-full`. Papers only read as abstracts may be mentioned only as such ("according to its abstract, ..."), and only if the user agrees.
- Scoping and systematic reviews: run `zotero extraction-table` first (see the extract-data skill). `notes/extraction.csv` is the basis for the table of included studies and for counts ("12 of the 30 studies are surveys"); count from it, not from memory. Include `notes/prisma.svg` (`zotero prisma`, see the screen skill) as the flow diagram.

## Write
A new numbered file (`notes/03_synthesis.md`, then `04_...` for a new version; keep the old ones and record the current file in `notes/STATUS.md`).
- Organise by theme or argument, not paper by paper.
- For each claim: the evidence, its strength (design, sample, consistency across studies) and what it means for the question.
- Say where studies disagree and why they might (methods, samples, definitions, time).
- End with gaps (what has not been studied, or not well) and open questions for the user.
- **Cite every source as `[@ITEMKEY]`**, with pages where useful: `[@ABCD2345, p. 12]`, several: `[@ABCD2345; @EFGH6789]`. Item keys come from `zotero list` or the paper notes. Never cite anything not in the library.

## Check
Run `zotero check notes/03_synthesis.md`. Each cited key is reported as:
- `OK (read in full)`
- `ABSTRACT ONLY` / `NOT READ (to-pull)` / `NO READ STATUS`: the claim rests on a paper that was not read. Read it (read-paper skill), soften the claim, or tell the user.
- `NOT IN LIBRARY`: a wrong key or a source that was never added. Fix it; never leave it.
- `RETRACTED` (after the summary): OpenAlex marks the paper as retracted. Tell the user at once, with the link to the retraction notice. Do not use it as evidence; cite it only to discuss the retraction, and say so in the text. If the check says "Retractions not checked", say that too.
Report the summary lines to the user. Then offer the cite-and-export skill for the reference list.
