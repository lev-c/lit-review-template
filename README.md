# Start here

Work on a literature review by talking to Claude in VS Code, with your papers kept in **your own Zotero library**. About 15 minutes to set up, once.

Works on **Windows** and **Mac**, with nothing else to install.

**Your key stays on your computer.** You type it once, hidden. It is stored encrypted for your Windows account, or in your Mac's Keychain. Claude runs commands that use it but never sees it, and cannot delete anything in Zotero. It adds papers only after you approve a preview.

## Set up

**1. Install the tools** (skip what you have)
- VS Code: <https://code.visualstudio.com>
- In VS Code, open Extensions (Ctrl+Shift+X; Mac: Cmd+Shift+X), search **Claude Code**, install it, and sign in.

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
- Choose your library from the list. Done.

**5. Start**
- In VS Code, open the Claude panel and type: **Start a literature review with me.**
- Claude will interview you, fill in `notes/00_project_brief.md`, and go from there.

## Using it

Try things like:
- *"List my Zotero collections."*
- *"Which of these papers are already in my library? [paste DOIs or citations]"*
- *"Find recent papers on X, check the citations, and show me what you'd add. Don't add anything yet."*
- *"Add those to the collection called Y."* (new papers, or ones already in your library)

**You'll see a permission prompt before Claude adds, files or tags anything in Zotero.** Read the preview first. Claude never deletes.

**Paywalled papers:** Claude can add the citation, but can't open the paper. Download the PDF through your library, save it in the `pdfs` folder, and ask Claude to read it. Never give Claude your university login.

## If something goes wrong

| What you see | What to do |
|---|---|
| "No Zotero key found" | Double-click `setup-windows.bat` (Mac: `setup-mac.command`) again. |
| "Zotero cannot find that library" | Your key lacks permission for that group. Edit it at zotero.org/settings/keys, then run setup again. |
| "not allowed" / "blocked" | Your network may block Zotero's web address. Export your library from Zotero (File → Export Library → CSL JSON) into this folder and tell Claude. |
| Key leaked or lost | Delete it at zotero.org/settings/keys, make a new one, run setup again. |
| Changed computer or user account | Run setup again. The saved key only works for the account that saved it. |
| Mac: "zotero.sh: permission denied" | Double-click `setup-mac.command` once (it fixes this), or ask Claude to run `chmod +x zotero.sh setup-mac.command`. |
