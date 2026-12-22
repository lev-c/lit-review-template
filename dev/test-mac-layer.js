// Mac-only checks of tools/zotero-mac.js, WITHOUT a Mac (see mac-shim.js for what is real and
// what is a stand-in). The commands themselves are tested on both helpers by test-commands.js.
//   node dev/test-mac-layer.js
// The stand-ins encode assumptions about macOS; the real check is mac-test-checklist.md on a Mac.
const { spawn, execFileSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { makeShim, macProject } = require("./mac-shim.js");
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const work = fs.mkdtempSync(path.join(os.tmpdir(), "mac-layer-"));
const dataDir = path.join(work, "zotero-data"); fs.mkdirSync(dataDir);
const portFile = path.join(work, "port"), logFile = path.join(work, "requests.log");
const server = spawn(process.execPath, [path.join(__dirname, "mock-server.js"), portFile, logFile, dataDir], { stdio: "ignore" });
for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) sleep(50);
const PORT = fs.readFileSync(portFile, "utf8");
const { runMac, shellCommands } = makeShim(work, PORT);
const root = macProject(path.join(work, "project"));
const requests = () => fs.readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse);
const reset = () => execFileSync("curl", ["-sS", `http://127.0.0.1:${PORT}/__reset`]);

let failures = 0;
function check(name, fn) {
  reset();
  try { fn(); console.log("ok    " + name); }
  catch (e) { failures++; console.log("FAIL  " + name + "\n      " + String(e.message || e).split("\n").join("\n      ")); }
}

try {
  check("help, exit 0", () => {
    const r = runMac(root, ["help"]);
    assert.strictEqual(r.code, 0); assert.ok(r.out.startsWith("Commands (run as  ./zotero.sh <command>)."), r.out);
  });
  check("setup-libraries lists what the key can reach and notes hidden groups", () => {
    const r = runMac(root, ["setup-libraries"]);
    assert.strictEqual(r.code, 0, r.err);
    assert.ok(r.out.includes("  1. My personal library  (read + write)\n  2. Group: Lab group  (read only)\n  3. Group: Writing group  (read + write)"), r.out);
    assert.ok(r.out.includes("Note: 1 of your groups are NOT reachable"), r.out);
  });
  check("setup-choose writes zotero.json with the write permission, keeps zoteroDataDir", () => {
    assert.match(runMac(root, ["setup-choose", "9"]).err, /type one of the numbers shown/);
    fs.writeFileSync(path.join(root, "zotero.json"), "\uFEFF" + JSON.stringify({ library: "x", zoteroDataDir: "/Users/t/Zotero data", proxy: "https://p.example/login?url=" }));  // with a BOM
    const r = runMac(root, ["setup-choose", "2"]);
    assert.strictEqual(r.code, 0, r.err);
    assert.ok(r.out.includes("Done. Connected to: Group: Lab group - 120 items.\nThis key is read-only"), r.out);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(root, "zotero.json"), "utf8")),
      { library: "groups/42", name: "Group: Lab group", write: false, zoteroDataDir: "/Users/t/Zotero data", proxy: "https://p.example/login?url=" });
  });
  fs.writeFileSync(path.join(root, "zotero.json"), JSON.stringify({ library: "groups/42", name: "Group: Lab group", write: true }));
  check("test: the key reaches Zotero (spaces trimmed)", () => {
    assert.strictEqual(runMac(root, ["test"]).out, "OK (HTTP 200). Library groups/42 has 120 top-level items.\n");
    assert.ok(requests().every((q) => q.key === "FAKE-KEY-123" && q.version === "3"));
  });
  check("the local index is written in the project and reused", () => {
    runMac(root, ["list"]);
    const cache = JSON.parse(fs.readFileSync(path.join(root, ".zotero-cache.json"), "utf8"));
    assert.strictEqual(Object.keys(cache.items).length, 120);
    reset(); runMac(root, ["has", "10.5555/p.3"]);
    assert.deepStrictEqual(requests().map((q) => q.path), ["/groups/42/items/top?format=versions"]);
  });
  check("pdf uses the home folder when zoteroDataDir is not set", () => {
    const r = runMac(root, ["pdf", "PAPR2229"], { HOME_DIR: "/Users/tester" });
    assert.ok(r.out.includes("not in /Users/tester/Zotero/storage on this computer"), r.out + r.err);
  });
  check("fetch-oa: a download that is not a PDF is not kept", () => {
    const r = runMac(root, ["fetch-oa", "PAPR222A", "PAPR222B"]);
    assert.ok(r.out.startsWith("SAVED          pdfs/PAPR222A_Author2008.pdf"), r.out + r.err);
    assert.deepStrictEqual(fs.readdirSync(path.join(root, "pdfs")), ["PAPR222A_Author2008.pdf"]);
  });
  check("OpenAlex key: sent only to OpenAlex, as a Bearer header", () => {
    runMac(root, ["search", "hope", "--limit", "1"], { FAKE_OPENALEX_KEY: "1" });
    const q = requests();
    assert.ok(q.filter((x) => x.path.startsWith("/openalex")).every((x) => x.auth === "Bearer FAKE-OA-KEY" && x.key === null));
    assert.ok(q.filter((x) => !x.path.startsWith("/openalex")).every((x) => x.auth === null));
  });
  check("no key saved: clear message, nothing sent", () => {
    const r = runMac(root, ["test"], { FAKE_NO_KEY: "1" });
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.err, "No Zotero key found. Double-click setup-mac.command to enter it (one time).\n");
    assert.strictEqual(requests().length, 0);
  });
  check("no connection: clear message", () => {
    const r = runMac(root, ["test"], { ZOTERO_DOWN: "1" });
    assert.strictEqual(r.err, "Could not reach api.zotero.org. Check your internet connection (or whether it is blocked here).\n");
  });
  check("the Keychain is asked once per key kind and run", () => {
    const start = shellCommands.length;
    runMac(root, ["list"]);
    assert.strictEqual(shellCommands.slice(start).filter((c) => c.includes(">/dev/null 2>&1") && c.includes("security")).length, 1);
  });
  check("the keys never appear in a command line", () => {
    assert.ok(!shellCommands.some((c) => c.includes("FAKE-KEY") || c.includes("FAKE-OA-KEY")));
  });
  check("temporary folders are removed", () => {
    assert.deepStrictEqual(fs.readdirSync(work).filter((f) => f.startsWith("tmp")), []);
  });
} finally {
  server.kill();
  sleep(200);
  fs.rmSync(work, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} FAILED` : "\nAll Mac-layer tests passed (with stand-ins for macOS; see mac-shim.js).");
process.exit(failures ? 1 : 0);
