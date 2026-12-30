# Start here

Work on a literature review by talking to Claude in VS Code, with your papers kept in **your own Zotero library**. About 15 minutes to set up, once.

Works on **Windows** and **Mac**, with nothing else to install.

**Your key stays on your computer.** You type it once, hidden. It is stored encrypted for your Windows account, or in your Mac's Keychain. Claude runs commands that use it but never sees it, and cannot delete anything in Zotero. It changes your library only after you approve a preview.

| Claude can | Claude cannot |
|---|---|
| Search for papers (OpenAlex) and follow their citations; find works that several of your papers cite but you don't have; rerun your searches later for what is new | Open paywalled papers or use your university login |
| Check what is already in your library, by DOI or title | Delete papers or collections |
| Add papers by DOI, checked against Crossref, and web pages, after your OK | Add books and papers without a DOI (you add those by hand) |
| Correct a paper's details (title, year, DOI, author names), showing the old and new values first | Merge duplicates (you do that in Zotero) |
| Sort your library: put papers into collections, move them between collections, create, rename and rearrange collections, set reading status | Search Web of Science, Scopus or other subscription databases |
| Find your PDFs, download legal open-access copies, read them, and read your own highlights and notes from Zotero | See your Zotero key |
| Write reading notes; if you ask, write a literature review in formal academic prose with APA citations, check every citation (and whether any cited paper was retracted), make reference lists in any style | Guarantee a complete systematic search on its own |
| Fill a data extraction form for each paper and make the table of studies (a CSV for Excel); draw the PRISMA flow diagram from your counts and check that they add up | Screen or extract data for you without your checking: it is a first pass |

## Set up

**1. Install the tools** (skip what you have)
- VS Code: <https://code.visualstudio.com>
- In VS Code, open Extensions (Ctrl+Shift+X; Mac: Cmd+Shift+X), search **Claude Code**, install it, and sign in.
- Zotero (desktop): <https://www.zotero.org/download>, signed in and syncing, so your PDFs are on this computer.

**2. Get this folder**
- Unzip it somewhere you'll find it (for example Documents). Don't work from inside the zip. (Download the Windows or the Mac version, whichever you use.)
- In VS Code: **File → Open Folder** and pick it. Click "Yes, I trust the authors" when asked.

**3. Make a Zotero key**
1. Go to <https://www.zotero.org/settings/keys> and sign in.
2. Click **Create new private key** and give it any name.
3. Personal library: tick **Allow library access**. Tick **Allow write access** only if you want Claude to add papers (you can leave it off and add papers yourself).
4. Group library: under *Default group permissions* choose **Read only** (or **Read/Write** to let Claude add papers). Or set each group under *Per group permissions*.
5. Click **Save Key** and **copy it**. Zotero shows it once.

**4. Enter the key**
- **Windows:** in the folder, **double-click `setup-windows.bat`**. Paste the key when asked (nothing shows as you type; that's normal) and press Enter.
  If Windows shows a blue "protected your PC" box, click **More info → Run anyway**.
- **Mac:** in Finder, **double-click `setup-mac.command`**. If the Mac says it can't be opened, right-click it, choose **Open**, then **Open** again.
  The Mac asks twice for "password data": paste the key each time and press Enter (nothing shows as you paste; that's normal).
- Choose your library from the list.
- **Optional:** setup then offers to save an **OpenAlex key** (free, at <https://openalex.org/settings/api>). Without one, everyone on your network shares about 100 paper searches a day; with one you get about 1,000. You can skip this and add it later by running setup again.

**5. Start**
- In VS Code, open the Claude panel and type: **Start a literature review with me.**
- Claude asks for your research question or the topic you are reading on, notes it in `notes/00_project_brief.md`, and offers a first step. Nothing else is needed.
- Claude works as your assistant for finding and organising literature. It writes a review only if you ask, and then in formal academic prose with APA citations.

## Using it

An example session:

> **You:** Find recent work on hope as a political emotion, 2015 onwards.
> **Claude:** *(searches OpenAlex, lists 20 papers, marks 3 you already have, writes the rest to `notes/02_candidates.md` with a reason for each)*
> **You:** Add numbers 2, 5 and 9 to my "Hope" collection.
> **Claude:** *(shows a preview of the three records from Crossref)* Shall I add them? *(you get a permission prompt; you approve)*
> **You:** Read the first one in full.
> **Claude:** *(downloads the open-access PDF, reads it, writes `notes/papers/KEY.md`, marks it read-full)*
> **You:** Draft the section on hope and protest.
> **Claude:** *(writes `notes/03_synthesis.md` with a citation for every claim, checks them all against your library, and tells you which rest on papers not yet read)*
> **You:** Give me the references in APA.

Other things to try:
- *"Which of these papers are already in my library? [paste DOIs or titles]"*
- *"What does Lindroth (2019) cite, and who cites it?"*
- *"What do the papers in my Hope collection cite that I don't have yet?"*
- *"Is any paper in my library retracted?"*
- *"What has been published since my last searches?"* (Claude reruns the searches it recorded, for newer work only.)
- *"Set up a data extraction form, and extract from the included papers."* (Scoping and systematic reviews: Claude proposes the fields, pilots them on two or three papers for you to check, then builds `notes/extraction.csv`.)
- *"Draw the PRISMA diagram."* (From the counts in `notes/search_log.md`; Claude points out any that do not add up.)
- *"Summarise my highlights on these three papers."* (Highlights and comments you made in Zotero's PDF reader.)
- *"Which papers in my Hope collection have no PDF yet? Give me the links."*
- *"Sort my Hope collection into themes."* (Claude reads the abstracts, writes a plan with a reason for each paper, and changes nothing until you approve it. Empty collections are left for you to delete.)
- *"Attach the PDFs in my pdfs folder to their papers in Zotero."* (Files named with the paper's Zotero key. A PDF that is already there is never replaced.)
- *"Fix the missing years and the titles in capitals in my Hope collection."* (Claude looks the details up and shows every change before making it.)
- *"Add this journal policy page to Zotero: [link]."*
- *"Make a BibTeX file of my Hope collection."*
- *"Where were we?"* (Claude keeps `notes/STATUS.md` up to date at the end of each session.)

**You'll see a permission prompt before Claude changes anything in Zotero.** Read the preview first. Claude never deletes.

**Paywalled papers:** Claude can't open them. When it finds one, it lists it with its DOI link and adds it to Zotero only if you ask. For papers already in your library, ask *"Which papers in my Hope collection have no PDF?"*: Claude lists each one with its full reference and a link. Open the link (on campus, or signed in to your library), download the PDF, and drag it onto the item in Zotero (or save it in the `pdfs` folder; Claude can then attach it to the item in Zotero for you, if you ask). Then ask Claude to read it. Never give Claude your university login.

*Off campus?* If your library has a proxy address (often called "off-campus access"; it looks like `https://proxy.youruniversity.edu/login?url=`), give it to Claude once and the links will open through it.

**Your searches are recorded.** Every search Claude runs is added to `notes/searches.md` with the date, the exact query and the number of results, for the methods section of your review.

**Your notes stay private.** `notes/`, `pdfs/` and your settings are excluded from git, so they are not published if you put this folder on GitHub (only the blank brief and status templates are). Back them up yourself (for example in a cloud folder).

**Updating:** the version is in `VERSION`. To update, download the newer version from <https://github.com/lev-c/lit-review-template/releases/latest>, unzip it outside this folder and ask Claude: *"Update the template from [folder]."* Your notes, PDFs and settings are kept.

## If something goes wrong

| What you see | What to do |
|---|---|
| "No Zotero key found" | Double-click `setup-windows.bat` (Mac: `setup-mac.command`) again. |
| "Zotero cannot find that library" | Your key lacks permission for that group. Edit it at <https://www.zotero.org/settings/keys>, then run setup again. |
| "This project's Zotero key can only read" | Add the papers yourself (Claude gives you the list for Zotero's magic wand), or give the key write access at <https://www.zotero.org/settings/keys> and run setup again. |
| "not allowed" / "blocked" | Your network may block Zotero's web address. Export your library from Zotero (File → Export Library → CSL JSON) into this folder and tell Claude. |
| "OpenAlex's free daily allowance is used up" | Add a free OpenAlex key by running setup again, or wait until tomorrow. |
| "NOT SYNCED" for a PDF | Open Zotero and let it sync. If your Zotero data is in an unusual folder, tell Claude where (Zotero: Settings → Advanced → Files and Folders). |
| Key leaked or lost | Delete it at <https://www.zotero.org/settings/keys>, make a new one, run setup again. |
| Changed computer or user account | Run setup again. The saved key only works for the account that saved it. |
| Mac: "zotero.sh: permission denied" | Double-click `setup-mac.command` once (it fixes this), or ask Claude to run `chmod +x zotero.sh setup-mac.command`. |
