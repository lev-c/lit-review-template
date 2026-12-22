---
name: organize-library
description: Sort the user's Zotero library into collections. Read the papers, propose a structure with a reason for each paper, and after the user approves, create collections and file, move or unfile papers, and rename or rearrange collections. Use when the user asks to organize, sort, group, tidy or restructure their library or a collection.
---

# Organize the library

The user's library is theirs. Nothing changes until they have seen the whole plan and said yes.

## Rules
- **Propose first, write after approval.** Write the proposal to a file, show it, and make changes only for the parts the user approves.
- **Every write command runs twice:** first without `--yes` (a preview); show the preview; then run it again with `--yes`. A batch of changes the user has already approved in the plan file still gets its preview.
- **Nothing is deleted.** There is no command to delete a collection or an item, and you must never delete anything by another route. If a collection becomes empty or redundant, list it under "Left for you to delete" in the plan; the user deletes it in Zotero if they want to.
- Taking a paper out of a collection (`unfile`) never removes it from the library. A paper in no collection stays under *Unfiled Items*.
- Group papers by what they **say**, so read before sorting: use `details` for each paper's abstract. A paper whose only record is its title gets **unsure** and a question, not a guess.
- Use the user's names and categories when they have them. Ask before inventing a scheme for a large library.
- A paper can be in several collections. Say when you put one in more than one, and why.

## Steps
1. **See what is there.**
   - `zotero collections`: the existing structure, with item counts.
   - `zotero list --collection C` (or `zotero list` for the whole library): the papers.
   - `zotero details --collection C` or `zotero details KEY ...`: abstract, collections and tags for each paper.
2. **Ask** what the structure is for (chapters of the review, themes, methods, a reading order?) and whether existing collections should stay as they are.
3. **Write the plan** to `notes/library_plan.md` (a new numbered file if one exists, e.g. `library_plan_2.md`):
   - The proposed collections, as a tree, with new ones marked *(new)* and renamed or moved ones marked *(was: ...)*.
   - For each paper: key, author (year), short title, from where to where, and a one-line reason drawn from its abstract.
   - **Unsure**: papers that need the user's call, with the question.
   - **Left for you to delete**: collections that would end up empty or redundant.
4. **Show the plan** in a short summary (how many collections created, renamed, moved; how many papers filed, moved, unfiled) and ask which parts to apply.
5. **Apply** the approved parts in this order, each as preview then `--yes`:
   1. `zotero new-collection NAME [--parent C]`: new collections (sub-collections after their parent).
   2. `zotero rename-collection C NEW NAME` and `zotero move-collection C --parent P` (or `--top`).
   3. `zotero file KEY ... --collection C`: papers into a collection (they stay in their other collections).
   4. `zotero move KEY ... --from A --to B`: out of one collection and into another.
   5. `zotero unfile KEY ... --collection C`: out of a collection only.
   Many keys can go in one command; the helper sends them 50 at a time.
6. **Check:** `zotero collections` and `zotero list --collection C` for each changed collection. Mark each applied line in the plan file as done.
7. If a line says `FAILED KEY : ... changed in the meantime`, the paper was edited elsewhere (often by Zotero syncing). Run the same command again for that key.

## Read-only keys
If the project's Zotero key can only read, the previews say so. Give the user the plan file as a checklist to apply by hand in Zotero (drag papers onto collections; right-click a collection to rename it or to make it a sub-collection by dragging).
