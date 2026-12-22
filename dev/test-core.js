// Real-world check of the Crossref mapping (needs internet): the shared logic (zotero-core.js) and the Windows helper
// (zotero.ps1) must turn real DOIs of every supported type into identical Zotero records.
//   node dev/test-core.js
// Everything else is tested against a simulated Zotero by test-commands.js (both helpers) and test-mac-layer.js.
const { execFileSync } = require("child_process");
const path = require("path"), assert = require("assert");
const TEMPLATE = path.resolve(__dirname, "..");
const core = require(path.join(TEMPLATE, "tools", "zotero-core.js"));

let failures = 0;
function check(name, fn) {
  try { fn(); console.log("ok    " + name); }
  catch (e) { failures++; console.log("FAIL  " + name + "\n      " + (e.message || e).split("\n").join("\n      ")); }
}
function curlHttp(method, url) {
  const out = execFileSync("curl", ["-sS", "--max-time", "60", "-X", method, "-w", "\n%{http_code}", url], { encoding: "utf8", maxBuffer: 64 << 20 });
  const i = out.lastIndexOf("\n");
  return { status: parseInt(out.slice(i + 1), 10), headers: {}, text: out.slice(0, i) };
}

const DOIS = [
  "10.1037/0033-295X.84.2.191",          // journal article
  "10.31234/osf.io/47dx2_v1",            // preprint (PsyArXiv)
  "10.1007/978-3-319-24277-4",           // book
  "10.35188/unu-wider/2014/762-2",       // book (working paper series)
  "10.3389/978-2-8325-6141-6",           // edited book
  "10.1515/9780295804323-012",           // book chapter
  "10.1145/3313831.3376727",             // conference paper
];
let psItems = null;
if (process.platform === "win32") {
  // Load the Windows helper's functions without running a command (everything before the command switch).
  const ps = `
$ErrorActionPreference = 'Stop'
$src = [IO.File]::ReadAllText('${path.join(TEMPLATE, "tools", "zotero.ps1").replace(/'/g, "''")}')
$src = $src.Substring(0, $src.IndexOf('$script:KeyFromEnv = ')).Replace('Split-Path -Parent $PSScriptRoot', "'.'")
Invoke-Expression $src
foreach ($d in @(${DOIS.map((d) => `'${d}'`).join(",")})) { try { Get-CrossrefItem $d | ConvertTo-Json -Depth 6 -Compress } catch { 'ERROR ' + $_ } }`;
  const lines = execFileSync("powershell", ["-NoProfile", "-Command", ps], { encoding: "utf8", maxBuffer: 64 << 20 }).trim().split(/\r?\n/);
  psItems = lines.map((l) => (l.startsWith("ERROR") ? { error: l } : JSON.parse(l)));
}
DOIS.forEach((doi, i) => {
  check(`Crossref ${doi}`, () => {
    const it = core.crossrefItem({ http: curlHttp }, doi);
    assert.ok(it.title && it.itemType, "no title or type");
    if (psItems) assert.deepStrictEqual(JSON.parse(JSON.stringify(it)), psItems[i], "differs from zotero.ps1");
    console.log(`      [${it.itemType}] ${it.creators.map((c) => c.lastName || c.name).slice(0, 3).join(", ")} (${it.date}). ${it.title.slice(0, 60)}`);
  });
});
check("Crossref: unknown DOI is refused", () => {
  assert.throws(() => core.crossrefItem({ http: curlHttp }, "10.9999/does-not-exist-12345"), /Crossref has no record/);
});
check("title matching ignores case, accents, punctuation; keeps other scripts", () => {
  assert.strictEqual(core.normTitle("  Esperanza y Política: ¿un análisis?  "), "esperanza y politica un analisis");
  assert.strictEqual(core.normTitle("תקווה ופוליטיקה — מבוא"), "תקווה ופוליטיקה מבוא");
});

console.log(failures ? `\n${failures} FAILED` : "\nAll Crossref checks passed.");
process.exit(failures ? 1 : 0);
