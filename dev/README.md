# Development files for the literature-review template

The template is the folder above this one. This folder holds the tests and the packaging; users never download it (`package.js` leaves out `dev/` and `.github/`).

**Automatic tests on GitHub:** `.github/workflows/tests.yml` runs after every push, on GitHub's own Mac and Windows machines (free for public repositories). On the Mac it runs the **real** Mac helper (`zotero.sh`, osascript, curl, a temporary Keychain) and the stand-in side by side, and they must agree; on Windows, the Windows helper and the stand-in. Results: the repository's **Actions** tab on GitHub (a green tick or a red cross next to each commit; click it for the log). Nothing there uses a real key or contacts Zotero, OpenAlex or Crossref.

| File | What it is |
|---|---|
| `test-commands.js` | **The main test.** 49 scenarios covering every command, each run through two helpers (on Windows: Windows PowerShell and the Mac layer through `mac-shim.js`; on GitHub's Mac: the real Mac helper and `mac-shim.js`) against a simulated Zotero/OpenAlex/Crossref (`mock-server.js`). Output and requests must be identical; then expectations check the output. About 2.5 minutes. `node dev/test-commands.js` (`--show` prints every output; a word filters scenarios) |
| `test-wrappers.js` | Windows only: copies of the real `zotero.cmd` and `zotero.sh` with a stand-in helper that prints its arguments. Through `zotero.sh` in Git Bash every awkward argument (`R&D`, `%PATH%`, quotes, curly quotes, `/Methods`, number-like keys) must arrive unchanged; through `zotero.cmd` (from PowerShell and Git Bash) every argument without cmd.exe's special characters. Then the real helper's help through each. About 1.5 minutes. `node dev/test-wrappers.js` |
| `test-mac-layer.js` | Mac-only checks of `tools/zotero-mac.js`: setup steps, Keychain use (once per key; keys never in a command line), downloads, temp files. `node dev/test-mac-layer.js` |
| `test-core.js` | Real Crossref (needs internet): 7 real DOIs give identical records in both helpers; title matching. `node dev/test-core.js` |
| `mock-server.js`, `mac-shim.js` | The simulated services (one process, `POST /__reset`), and the stand-in for macOS (Apple's JavaScript bridge, `security`; real curl and bash) |
| `package.js` | Builds `dist/lit-review-template-windows.zip` and `dist/lit-review-template-mac.zip`. `node dev/package.js` |
| `mac-test-checklist.md` | The test on a real Mac (what the stand-ins cannot show) |
| `CHANGELOG.md` | What changed, with dates |

## Rules for changing the helper
- Two helpers with the same commands and messages: `tools/zotero.ps1` (Windows) and `tools/zotero-core.js` + `tools/zotero-mac.js` (Mac).
  Every change goes into both; `test-commands.js` fails on any difference in output or requests. Add a scenario for every new command or message.
- The shipped helpers have no switch to send requests elsewhere (that could redirect a key). The tests point a *copy* of `zotero.ps1` at the mock
  by rewriting its `$ZoteroApi`/`$OpenAlexApi`/`$CrossrefApi` lines, and the Mac stand-in rewrites the addresses in curl commands.
- PowerShell traps met so far: `Say "a" + $b` passes `+` as an argument (use `Say ("a" + $b)`); `[Array]::Sort(keys, items, comparer)` picks a
  generic overload that sorts a copy (cast to `[Array]` and `[Collections.IComparer]`); `@(f)` around a function returning `,$array` nests it;
  `-eq`/`-contains` ignore case (use `-ceq`/`-ccontains` where JavaScript compares exactly). `Read-Host -AsSecureString` cannot be fed from stdin.
- All three test files must pass before packaging, and the GitHub run must be green. The GitHub run covers the helper's commands on a real Mac;
  `mac-test-checklist.md` is still needed for what it cannot do: the setup window, Keychain prompts, Finder, the real Zotero and Claude Code.
- The real-Mac mode (`REAL_MAC=1`) adds and removes Keychain items, so `test-commands.js` refuses it outside GitHub's machines.
- `zotero.sh` and `setup-mac.command` keep LF line endings (`.gitattributes`); `package.js` refuses CRLF in Mac files.

## Publishing a new version
1. Change `VERSION` to today's date (`2026-12-22`; a second release the same day: `2026-12-22b`). Add the changes to `CHANGELOG.md`.
2. Run the three tests here, commit and push, and check that the **tests** run on GitHub is green (Actions tab).
3. On GitHub: **Actions -> release -> Run workflow** (branch `main`). It runs all the tests again (real Mac and Windows), builds both zips
   with `package.js`, and publishes the release `v<VERSION>` with the two zips attached, marked as the latest. It refuses a version that is
   already released, so an old download is never replaced. Users find it at https://github.com/lev-c/lit-review-template/releases/latest
   (the README and the update-template skill link there).
4. To edit the release text afterwards: Releases -> the release -> Edit.

`node dev/package.js` builds the same zips locally (`dev/dist/`) for a look before publishing.

People who download the repository itself ("Code -> Download ZIP") get both helpers (and `dev/`, `.github/`, which they can ignore). For that copy
to work on a Mac, the two Mac scripts are committed as executable (`git update-index --chmod=+x zotero.sh setup-mac.command`, done once).
