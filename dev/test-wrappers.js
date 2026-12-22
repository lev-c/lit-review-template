// Windows only: do awkward arguments (collection names, titles) reach the helper unchanged through the two Windows entries?
//   ./zotero.sh in Git Bash  -> powershell.exe directly (no cmd.exe, no path rewriting): every argument must arrive as typed.
//   .\zotero.cmd             -> through cmd.exe, which acts on & | < > ^ and %NAME% when they are not inside quotes; only
//                               arguments without those must arrive as typed (CLAUDE.md tells Claude what to do about the rest).
// Uses copies of the real zotero.cmd and zotero.sh with a stand-in tools/zotero.ps1 that prints its arguments; then the real
// helper's help through zotero.sh, which must name ./zotero.sh.  Run:  node dev/test-wrappers.js
"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert");
const { spawnSync } = require("child_process");
if (process.platform !== "win32") { console.log("Windows only; nothing to test here."); process.exit(0); }
const TEMPLATE = path.resolve(__dirname, "..");
const BASH = ["C:/Program Files/Git/bin/bash.exe", "C:/Program Files/Git/usr/bin/bash.exe"].find((p) => fs.existsSync(p)) || "bash";
const work = fs.mkdtempSync(path.join(os.tmpdir(), "zotero-wrappers-"));
fs.mkdirSync(path.join(work, "tools"));
for (const f of ["zotero.cmd", "zotero.sh"]) fs.copyFileSync(path.join(TEMPLATE, f), path.join(work, f));
fs.writeFileSync(path.join(work, "tools", "zotero.ps1"), ["[Console]::OutputEncoding = [Text.Encoding]::UTF8", '"n=" + $args.Count', 'foreach ($a in $args) { "[" + $a + "]" }', ""].join("\r\n"));

const PLAIN = ["Politics of Hope", "Hope & Fear", "Theory; Methods", "A, B", "A,B", "Hope (2020)", "50% done", "Esperanza y política", "日本", "Methods\\",
  "it's", "a | b", "wow!", "Hope/Despair", " lead", "a=b", "$HOME", "`tick", "#1", "@group", "-x", "--to", "2E345678", "234567KB", "007", "1e3"];
const AWKWARD = ["R&D", "Q&A (2020)", "a|b", "x^y", "a<b>c", "%PATH%", "\"politics of hope\" democracy", "say \"hi\"", "Hope \"quoted\" & more",
  "Hope… ’curly’ – dash", "/Methods", "//server", "x=/y", "a:/b", "Theory:Methods", "--collection=Foo", "", "tab\there"];
const sh = (s) => "'" + s.replace(/'/g, "'\\''") + "'";
const ps = (s) => "'" + s.replace(/['\u2018\u2019\u201a\u201b]/g, "$&$&") + "'";   // PowerShell also ends a '...' string at curly quotes
const expect = (c) => ["n=4", "[list]", "[--collection]", "[" + c + "]", "[end]"].join("\n");
const clean = (r) => (r.stdout + r.stderr).replace(/\r/g, "").trim();
let failures = 0, n = 0;
function check(label, got, want) {
  n++;
  try { assert.strictEqual(got, want); console.log("ok    " + label); }
  catch (e) { failures++; console.log("FAIL  " + label + "\n      got " + JSON.stringify(got)); }
}
for (const c of [...PLAIN, ...AWKWARD]) {
  const r = spawnSync(BASH, ["-c", "./zotero.sh list --collection " + sh(c) + " end"], { cwd: work, encoding: "utf8" });
  check("zotero.sh (Git Bash)    " + JSON.stringify(c), clean(r), expect(c));
}
for (const c of PLAIN) {
  const p = spawnSync("powershell", ["-NoProfile", "-Command", "& .\\zotero.cmd list --collection " + ps(c) + " end"], { cwd: work, encoding: "utf8" });
  check("zotero.cmd (PowerShell) " + JSON.stringify(c), clean(p), expect(c));
  const b = spawnSync(BASH, ["-c", "./zotero.cmd list --collection " + sh(c) + " end"], { cwd: work, encoding: "utf8" });
  check("zotero.cmd (Git Bash)   " + JSON.stringify(c), clean(b), expect(c));
}
// The real helper through zotero.sh: help names the command the way Claude ran it.
fs.copyFileSync(path.join(TEMPLATE, "tools", "zotero.ps1"), path.join(work, "tools", "zotero.ps1"));
const h = spawnSync(BASH, ["-c", "./zotero.sh help"], { cwd: work, encoding: "utf8", env: { ...process.env, USERPROFILE: work } });
check("help through zotero.sh names ./zotero.sh", clean(h).split("\n")[0], "Commands (run as  ./zotero.sh <command>). --collection takes a collection's key or its name.");
const c2 = spawnSync("cmd", ["/c", ".\\zotero.cmd help"], { cwd: work, encoding: "utf8", env: { ...process.env, USERPROFILE: work } });
check("help through zotero.cmd names .\\zotero.cmd", clean(c2).split("\n")[0], "Commands (run as  .\\zotero.cmd <command>). --collection takes a collection's key or its name.");
fs.rmSync(work, { recursive: true, force: true });
console.log("\n" + n + " checks, " + (failures ? failures + " FAILED" : "all passed") + ".");
process.exit(failures ? 1 : 0);
