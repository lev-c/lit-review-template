---
name: synthesize
description: Write a literature review, or a section of one, in formal academic prose in APA 7 style, with every claim cited as [@ITEMKEY] and the citations checked against Zotero. Use only when the user asks for written text - to write up, synthesise, or draft the review or a section of it - or to check a draft's citations.
---

# Write the review (only when asked)

Writing is not assumed: this skill runs only when the user asks for text. The result is scholarly writing in APA 7 style that the user can put in a thesis or an article. It is not a chat answer, a summary card or a web page.

## Before writing
- Read `notes/00_project_brief.md` and the paper notes in `notes/papers/`.
- If the user has not said what the text is for (a thesis chapter, an article's literature review, a grant's background) or roughly how long it should be, ask once, in one short question. Otherwise write a literature review section of about 1,500 to 2,500 words.
- Build it from papers marked `read-full`. A paper read only as an abstract may appear only as such ("according to its abstract"), and only if the user agrees.
- Scoping and systematic reviews: run `zotero extraction-table` first (see the extract-data skill). `notes/extraction.csv` is the basis for the table of included studies and for counts ("12 of the 30 studies are surveys"); count from it, not from memory. Include `notes/prisma.svg` (`zotero prisma`, see the screen skill) as the flow diagram.

## Style: formal academic prose, APA 7
- **Paragraphs, not lists.** Continuous prose in a formal, impersonal register. No bullet points, bold phrases, emoji, "key takeaways", summary boxes, rhetorical questions, or conversational openings and closings ("In this section, we will explore..."). Each paragraph opens with its point, develops it from the studies, and links to the next.
- **Headings in APA 7 levels:** the title, then Level 1 (centred, bold), Level 2 (flush left, bold) and Level 3 (flush left, bold italic). In Markdown use `#`, `##`, `###`; the Word version applies the formats. Usual parts: an introduction (the topic, why it matters, the question and how the review is organised), the body organised by theme or argument (never paper by paper), a discussion of gaps and directions, and a conclusion.
- **Claims to the strength of the evidence.** Say what each study did and found, with its design and sample where it matters, and how consistent the findings are. Hedge where the evidence is thin ("suggests", "is consistent with"). No praise or hype ("groundbreaking", "crucial", "delve").
- **Tense and voice, as APA recommends:** past tense for what a study did or found ("Lindroth (2019) found..."), present tense for conclusions that still hold and for the review's own statements.
- **Disagreements:** say where studies disagree and why they might (methods, samples, definitions, time or place).
- **How the literature was found:** if the text describes it, describe it truthfully from `notes/searches.md` and `notes/search_log.md` (sources, search terms, dates). Never invent a method or a number.
- **Abbreviations:** spell out at first use. Numbers as APA 7 does (words for one to nine, figures for 10 and above, figures for statistics).
- Questions for the user go in your message and in `notes/STATUS.md`, never in the text.

## Citations
- In the draft, cite every source as `[@ITEMKEY]`, with pages for quotes and specific claims: `[@ABCD2345, p. 12]`; several: `[@ABCD2345; @EFGH6789]`. For a narrative citation write the author's name in the sentence and the key right after it: `Lindroth [@ABCD2345] found ...`. Item keys come from `zotero list` or the paper notes. Never cite anything that is not in the library.
- The final version has APA 7 in-text citations, made by the cite-and-export skill from the keys: parenthetical (Lindroth, 2019; Smith & Jones, 2020) or narrative Lindroth (2019); "et al." from three authors on; page numbers for direct quotes (p. 12); several works in one parenthesis in alphabetical order, separated by semicolons. The reference list comes from `zotero cite --style apa`, under the heading "References". Never type a reference by hand.

## Write
A new numbered file (`notes/03_synthesis.md`, then `04_...` for a new version; keep the old ones and record the current file in `notes/STATUS.md`). Offer the Word version (cite-and-export) when the text is done.

## Check
Run `zotero check notes/03_synthesis.md`. Each cited key is reported as:
- `OK (read in full)`
- `ABSTRACT ONLY` / `NOT READ (to-pull)` / `NO READ STATUS`: the claim rests on a paper that was not read. Read it (read-paper skill), soften the claim, or tell the user.
- `NOT IN LIBRARY`: a wrong key or a source that was never added. Fix it; never leave it.
- `RETRACTED` (after the summary): OpenAlex marks the paper as retracted. Tell the user at once, with the link to the retraction notice. Do not use it as evidence; cite it only to discuss the retraction, and say so in the text. If the check says "Retractions not checked", say that too.
Report the summary lines to the user. Then offer the cite-and-export skill for the APA version and the reference list.
