// The main test of the Zotero helpers. Every scenario runs through two helpers, each against its own copy of
// mock-server.js, and their output (stdout, stderr, exit code) and the requests they send must be identical, apart from
// the command names. Then the expectations below check what the output says.
//   * On Windows: the Windows helper (a copy of tools/zotero.ps1 with its web addresses pointed at the mock, in Windows
//     PowerShell) and the Mac helper through the macOS stand-in in mac-shim.js.
//   * On GitHub's Mac test machines (REAL_MAC=1, see .github/workflows/tests.yml): the real Mac helper (./zotero.sh,
//     osascript, curl, the Keychain; a copy of zotero-core.js with its web addresses pointed at the mock) and the stand-in.
//     So the stand-in is checked against a real Mac, and the Windows run checks the Windows helper against the stand-in.
//   * Elsewhere: only the stand-in.
//   node dev/test-commands.js
//   node dev/test-commands.js --show     also print every output (for review)
//   node dev/test-commands.js status     run only scenarios whose name contains "status"
const { execFileSync, spawn, spawnSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { makeShim, macProject, TEMPLATE, fwd } = require("./mac-shim.js");

const SHOW = process.argv.includes("--show");
const ONLY = process.argv.slice(2).filter((a) => !a.startsWith("--"))[0] || "";
const WINDOWS = process.platform === "win32" && !process.env.MAC_ONLY;
// The real Mac run adds and removes Keychain items (service zotero-claude, in the temporary keychain REAL_MAC_KEYCHAIN),
// so it runs only on GitHub's throwaway test machines.
const REAL_MAC = process.platform === "darwin" && process.env.REAL_MAC === "1";
const KEYCHAIN = process.env.REAL_MAC_KEYCHAIN || "";
if (REAL_MAC && (process.env.GITHUB_ACTIONS !== "true" || !KEYCHAIN)) {
  console.error("REAL_MAC=1 changes Keychain items: it runs only on GitHub's test machines, with REAL_MAC_KEYCHAIN set (see .github/workflows/tests.yml).");
  process.exit(2);
}
const OTHER = WINDOWS ? "ps" : REAL_MAC ? "real" : null;          // the side compared with the stand-in
const SIDE_NAME = { mac: "the Mac stand-in", ps: "Windows", real: "the real Mac" };
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const ALPHA = "23456789ABCDEFGHIJKLMNPQRSTUVWXYZ";
const K = (n) => { let s = ""; for (let i = 0; i < 4; i++) { s = ALPHA[n % 33] + s; n = Math.floor(n / 33); } return "PAPR" + s; };

const work = fs.mkdtempSync(path.join(os.tmpdir(), "zotero-helpers-"));
const dataDir = path.join(work, "zotero-data");       // stands in for the user's Zotero data folder (shared)
fs.mkdirSync(dataDir);
function startServer(name) {
  const portFile = path.join(work, name + ".port"), log = path.join(work, name + ".log");
  const proc = spawn(process.execPath, [path.join(__dirname, "mock-server.js"), portFile, log, dataDir], { stdio: "ignore" });
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) sleep(50);
  return { proc, port: fs.readFileSync(portFile, "utf8"), log };
}
const servers = { mac: startServer("mac"), ps: WINDOWS ? startServer("ps") : null, real: REAL_MAC ? startServer("real") : null };
const control = (srv, p) => execFileSync("curl", ["-sS", `http://127.0.0.1:${srv.port}${p}`]);
const requests = (srv) => fs.readFileSync(srv.log, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse);
const shim = makeShim(work, servers.mac.port);

// The Windows helper, with its web addresses pointed at the mock (the shipped file has no such switch on purpose:
// nothing can redirect the key elsewhere).
function psSource(port) {
  let src = fs.readFileSync(path.join(TEMPLATE, "tools", "zotero.ps1"), "utf8");
  const base = `http://127.0.0.1:${port}`;
  [["$ZoteroApi   = 'https://api.zotero.org'", `$ZoteroApi   = '${base}'`], ["$OpenAlexApi = 'https://api.openalex.org'", `$OpenAlexApi = '${base}/openalex'`],
    ["$CrossrefApi = 'https://api.crossref.org'", `$CrossrefApi = '${base}/crossref'`]].forEach(([a, b]) => {
    assert.strictEqual(src.split(a).length, 2, "zotero.ps1 no longer contains " + a);
    src = src.replace(a, b);
  });
  return src;
}

// A project for the real Mac helper: zotero.sh and both Mac files, with zotero-core.js pointed at the mock.
function realMacProject(dir, port) {
  macProject(dir);
  const base = `http://127.0.0.1:${port}`;
  let core = fs.readFileSync(path.join(TEMPLATE, "tools", "zotero-core.js"), "utf8");
  [['"https://api.zotero.org"', `"${base}"`], ['"https://api.openalex.org"', `"${base}/openalex"`], ['"https://api.crossref.org"', `"${base}/crossref"`]].forEach(([a, b]) => {
    assert.strictEqual(core.split(a).length, 2, "zotero-core.js no longer contains " + a);
    core = core.replace(a, b);
  });
  fs.writeFileSync(path.join(dir, "tools", "zotero-core.js"), core);
  fs.copyFileSync(path.join(TEMPLATE, "tools", "zotero-mac.js"), path.join(dir, "tools", "zotero-mac.js"));
  fs.copyFileSync(path.join(TEMPLATE, "zotero.sh"), path.join(dir, "zotero.sh"));
  fs.chmodSync(path.join(dir, "zotero.sh"), 0o755);
  return dir;
}
// The test keys in the temporary keychain, as the scenario needs them.
function setRealKeys(sc) {
  const security = (...a) => spawnSync("/usr/bin/security", a, { encoding: "utf8" });
  const set = (account, value, on) => {
    security("delete-generic-password", "-s", "zotero-claude", "-a", account, KEYCHAIN);   // fails harmlessly if absent
    if (!on) return;
    const r = security("add-generic-password", "-s", "zotero-claude", "-a", account, "-w", value, "-A", KEYCHAIN);
    assert.strictEqual(r.status, 0, "could not add the test key: " + r.stderr);
  };
  set("zotero-api-key", "FAKE-KEY-123", !sc.noKey);
  set("openalex-api-key", "FAKE-OA-KEY", !!sc.openalexKey);
}
function runReal(root, args) {
  const r = spawnSync(path.join(root, "zotero.sh"), args, { encoding: "utf8", timeout: 300000 });
  return { out: r.stdout || "", err: r.stderr || "", code: r.status };
}

let n = 0;
function newProjects(sc) {
  const dir = path.join(work, "p" + ++n);
  const mac = macProject(path.join(dir, "mac"));
  const ps = path.join(dir, "win");
  const psHome = path.join(dir, "winhome");             // USERPROFILE for the Windows run: no saved keys in it
  fs.mkdirSync(path.join(ps, "tools"), { recursive: true }); fs.mkdirSync(path.join(ps, "pdfs")); fs.mkdirSync(path.join(ps, "notes")); fs.mkdirSync(psHome);
  if (WINDOWS) fs.writeFileSync(path.join(ps, "tools", "zotero.ps1"), psSource(servers.ps.port));
  const real = REAL_MAC ? realMacProject(path.join(dir, "real"), servers.real.port) : null;
  for (const root of [mac, ps, real].filter(Boolean)) {
    if (sc.config !== null) fs.writeFileSync(path.join(root, "zotero.json"), JSON.stringify(sc.config === undefined ? CONFIG : sc.config));
    Object.entries(sc.files || {}).forEach(([rel, text]) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); });
  }
  return { mac, ps, psHome, real };
}
const CONFIG = { library: "groups/42", name: "Group: Lab group", write: true, zoteroDataDir: fwd(dataDir) };

function runPs(root, home, args, sc) {
  const env = { ...process.env, USERPROFILE: home, ZOTERO_API_KEY: sc.noKey ? "" : "FAKE-KEY-123", OPENALEX_API_KEY: sc.openalexKey ? "FAKE-OA-KEY" : "" };
  const r = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "tools", "zotero.ps1"), ...args], { encoding: "utf8", env });
  return { out: r.stdout.replace(/\r\n/g, "\n"), err: r.stderr.replace(/\r\n/g, "\n"), code: r.status };
}
function runMacSide(root, args, sc) {
  const env = {};
  if (sc.noKey) env.FAKE_NO_KEY = "1";
  if (sc.openalexKey) env.FAKE_OPENALEX_KEY = "1";
  return shim.runMac(root, args, env);
}
// What differs on purpose between the two helpers, and the mock's port.
const normPs = (s) => s.split(".\\zotero.cmd").join("./zotero.sh").split("setup-windows.bat").join("setup-mac.command");
const normPort = (s) => s.replace(/127\.0\.0\.1:\d+/g, "127.0.0.1:PORT");
const normLog = (s) => s.replace(/^\| \d{4}-\d\d-\d\d \d\d:\d\d \|/gm, "| DATE |");
const normReq = (q) => ({ ...q, body: typeof q.body === "string" ? q.body.replace(/&mtime=\d+000$/, "&mtime=TIME") : q.body,   // the test files are written at different moments
  writeToken: q.writeToken ? /^[0-9a-f]{32}$/.test(q.writeToken) : null });

const scenarios = [];
const scenario = (name, opts, steps, expect) => scenarios.push({ name, ...opts, steps, expect });

// ------------------------------------------------------------------ scenarios
scenario("help", {}, [["help"]], ([h]) => {
  assert.ok(h.out.startsWith("Commands (run as  ./zotero.sh <command>). --collection takes a collection's key or its name.\n"));
  assert.ok(h.out.includes("(double-click setup-mac.command instead of typing this)"));
  assert.ok(h.out.endsWith("There is no delete command.\n"));
});
scenario("no library chosen", { config: null }, [["test"]], ([r]) => {
  assert.strictEqual(r.err, "No library chosen for this project. Double-click setup-mac.command.\n"); assert.strictEqual(r.code, 1);
});
scenario("no key: nothing is sent", { noKey: true }, [["test"], ["list"]], ([a, b], reqs) => {
  assert.strictEqual(a.err, "No Zotero key found. Double-click setup-mac.command to enter it (one time).\n");
  assert.strictEqual(b.err, a.err); assert.strictEqual(reqs.length, 0);
});
scenario("test and collections", {}, [["test"], ["collections"]], ([t, c], reqs) => {
  assert.strictEqual(t.out, "OK (HTTP 200). Library groups/42 has 120 top-level items.\n");
  assert.strictEqual(c.out, ["COLLA  Hope  [2 items]", "COLLB  Skepticism  [1 items]", "COLLC  Methods  [0 items]  (inside COLLA)",
    "COLLD  Notes  [0 items]", "COLLE  Notes  [0 items]  (inside COLLA)", ""].join("\n"));
  assert.ok(reqs.every((q) => q.key === "FAKE-KEY-123" && q.version === "3"));
});
scenario("Zotero busy: waits and retries twice", { arm429: 2 }, [["test"]], ([t]) => assert.strictEqual(t.code, 0, t.err));
scenario("Zotero busy three times: clear error", { arm429: 3 }, [["test"]], ([t]) => assert.match(t.err, /^Zotero error 429\. Too many requests/));
scenario("list and the local index", {}, [["list"], ["list"], ["tag", K(7), "x", "--yes"], ["list", "--tag", "x"]], ([a, b, , d], reqs) => {
  const lines = a.out.trim().split("\n");
  assert.strictEqual(lines.length, 120);
  assert.strictEqual(lines[0], `${K(12)}   (2012)  Paper 12 on democratic hope  10.5555/p.12`, "no author sorts first");
  assert.ok(lines.includes(`${K(1)}  Pérez (2019)  Esperanza y política: un análisis  10.5555/p.1 [read-full]`));
  assert.strictEqual(b.out, a.out);
  assert.strictEqual(d.out, `${K(7)}  Author7 (2007)  Paper 7 on democratic hope  10.5555/p.7 [x]\n`);
  const paths = reqs.filter((q) => q.method === "GET").map((q) => q.path);
  assert.deepStrictEqual(paths.slice(0, 3), ["/groups/42/items/top?limit=100&start=0", "/groups/42/items/top?limit=100&start=100", "/groups/42/items/top?format=versions"]);
  assert.ok(paths.includes(`/groups/42/items?itemKey=${K(7)}`), "only the changed item is downloaded again");
});
scenario("list by collection name; ambiguous and unknown names", {}, [["list", "--collection", "hope"], ["list", "--collection", "Notes"], ["list", "--collection", "Nope"],
  ["list", "--tag", "manual"]], ([a, b, c, d]) => {
  assert.deepStrictEqual(a.out.trim().split("\n").map((l) => l.slice(0, 8)), [K(5), K(1)]);
  assert.strictEqual(b.err, 'Several collections are named "Notes": COLLD, COLLE. Use the key.\n');
  assert.strictEqual(c.err, 'No collection with the key or name "Nope" in this library. Run: collections\n');
  assert.ok(d.out.startsWith(K(3)));
});
scenario("has: DOIs and titles", {}, [["has", "https://doi.org/10.5555/P.7", "10.5555/nope", "HOPE and the politics of the possible -- in modern democracies!",
  "Hope and the Politics of the Possible", "Esperanza y politica: un analisis", "Something else entirely here"]], ([r]) => {
  assert.strictEqual(r.out, [`IN LIBRARY ${K(7)}  https://doi.org/10.5555/P.7`, "MISSING      10.5555/nope",
    `IN LIBRARY ${K(4)}  HOPE and the politics of the possible -- in modern democracies!`,
    `SIMILAR    ${K(4)}  Hope and the Politics of the Possible  (library: Hope and the Politics of the Possible in Modern Democracies)`,
    `IN LIBRARY ${K(1)}  Esperanza y politica: un analisis`, "MISSING      Something else entirely here", ""].join("\n"));
});
scenario("add-doi: preview, duplicates by DOI and by title, then --yes", {}, [
  ["add-doi", "10.1037/0033-295X.84.2.191", "10.5555/p.9", "10.9999/dup.title", "10.9999/book.1", "--collection", "skepticism"],
  ["add-doi", "10.1037/0033-295X.84.2.191", "10.9999/book.1", "--collection", "COLLB", "--yes"], ["has", "10.1037/0033-295x.84.2.191"]], ([p, y, h], reqs) => {
  assert.ok(p.out.includes(`SKIP (already in library, ${K(9)}): 10.5555/p.9  (to put it in the collection: file ${K(9)} --collection COLLB)`), p.out);
  assert.ok(p.out.includes(`SKIP (same title already in library, ${K(4)}): 10.9999/dup.title`), p.out);
  assert.ok(p.out.includes("PLAN [journalArticle]: Bandura (1977). Self-efficacy: Toward a unifying theory of behavioral change. Psychological Review 84(2), 191–215. doi:10.1037/0033-295X.84.2.191"), p.out);
  assert.ok(p.out.includes("PLAN [book]: The Hope Collective (2011). A Book & Its Title. Example Press. doi:10.9999/book.1"), p.out);
  assert.ok(p.out.endsWith("Preview only - nothing was written. Check the records above, then repeat the command with --yes.\n"));
  assert.ok(y.out.endsWith("Written: 2; failed: 0\n"), y.out + y.err);
  const post = reqs.find((q) => q.method === "POST");
  assert.deepStrictEqual(post.body.map((b) => [b.itemType, b.collections]), [["journalArticle", ["COLLB"]], ["book", ["COLLB"]]]);
  assert.strictEqual(h.out, "IN LIBRARY NEWI2223  10.1037/0033-295x.84.2.191\n");
});
scenario("add-doi: unknown DOI", {}, [["add-doi", "10.9999/none"]], ([r]) => assert.strictEqual(r.err, "Crossref has no record for DOI 10.9999/none. Not adding it.\n"));
scenario("read-only key: previews say so, --yes changes nothing", { config: { ...CONFIG, write: false } }, [
  ["add-doi", "10.1037/0033-295X.84.2.191"], ["add-doi", "10.1037/0033-295X.84.2.191", "--yes"], ["file", K(9), "--collection", "Hope"],
  ["file", K(9), "--collection", "Hope", "--yes"], ["tag", K(9), "t", "--yes"], ["status", "read-full", K(9), "--yes"], ["new-collection", "X"]], (r, reqs) => {
  assert.ok(r[0].out.endsWith("magic wand (Add Item by Identifier) and paste: 10.1037/0033-295X.84.2.191\n"), r[0].out);
  assert.match(r[1].err, /^This project's Zotero key can only read, so nothing was added\./);
  assert.ok(r[2].out.endsWith("run setup again.\n") && r[2].out.includes("Note: this project's Zotero key can only read"), r[2].out);
  [3, 4, 5].forEach((i) => assert.match(r[i].err, /^This project's Zotero key can only read, so nothing was changed\./));
  assert.ok(r[6].out.includes("can only read"));
  assert.ok(reqs.every((q) => q.method === "GET" || q.path.startsWith("/crossref")), "nothing was written");
});
scenario("file: by name, keeps other collections, skips notes", {}, [
  ["file", K(1), K(5), K(9), "NOTE2223", "--collection", "skepticism"], ["file", K(1), K(9), "--collection", "Skepticism", "--yes"],
  ["file", K(1), "--collection", "COLLB"], ["file", K(1)]], ([p, y, again, usage], reqs) => {
  assert.strictEqual(p.out, [`Collection COLLB : Skepticism`, `PLAN ${K(1)} : Esperanza y política: un análisis`, "     now in: Hope",
    `ALREADY THERE ${K(5)} : Paper 5 on democratic hope`, `PLAN ${K(9)} : Paper 9 on democratic hope`, "     now in: (unfiled)",
    "SKIP NOTE2223 : a note or attachment, not a top-level item (file its parent item instead)", "",
    "Preview only - nothing was written. Repeat the command with --yes to file these items.", ""].join("\n"));
  const posts = reqs.filter((q) => q.method === "POST");
  assert.deepStrictEqual(posts.map((q) => [q.path, q.writeToken, q.body]), [["/groups/42/items", null,
    [{ key: K(1), version: 101, collections: ["COLLA", "COLLB"] }, { key: K(9), version: 109, collections: ["COLLB"] }]]], "one batch; no write token on updates");
  assert.ok(y.out.endsWith(`Filed ${K(1)}\nFiled ${K(9)}\n`), y.out + y.err);
  assert.ok(again.out.includes(`ALREADY THERE ${K(1)}`));
  assert.strictEqual(usage.err, "Usage: file ITEMKEY [ITEMKEY ...] --collection KEY-or-name [--yes]\n");
});
scenario("tag: keeps existing tags and their type", {}, [["tag", K(2), "abstract-only", "it's", "esperanza-política"], ["tag", K(2), "it's", "esperanza-política", "--yes"]], ([p], reqs) => {
  assert.ok(p.out.includes("  current tags: auto, abstract-only\n  would add:    it's, esperanza-política\nPreview only - repeat with --yes to apply."), p.out);
  assert.deepStrictEqual(reqs.find((q) => q.method === "PATCH").body,
    { tags: [{ tag: "auto", type: 1 }, { tag: "abstract-only" }, { tag: "it's" }, { tag: "esperanza-política" }] });
});
scenario("status: replaces only the status tag", {}, [["status", "read-full", K(1), K(2), K(3)], ["status", "abstract-only", K(2), K(3), "--yes"],
  ["status", "done", K(1)], ["list", "--tag", "abstract-only"]], ([p, y, bad, l], reqs) => {
  assert.ok(p.out.startsWith(`ALREADY read-full ${K(1)} : Esperanza`), p.out);
  assert.ok(p.out.includes(`PLAN ${K(3)} : Paper 3 on democratic hope\n     status: to-pull -> read-full`), p.out);
  assert.ok(y.out.includes(`ALREADY abstract-only ${K(2)}`) && y.out.endsWith(`Set ${K(3)} to abstract-only\n`), y.out);
  assert.deepStrictEqual(reqs.find((q) => q.method === "POST").body, [{ key: K(3), version: 103, tags: [{ tag: "manual" }, { tag: "abstract-only" }] }]);
  assert.strictEqual(bad.err, "Usage: status read-full|abstract-only|to-pull ITEMKEY [ITEMKEY ...] [--yes]\n");
  assert.strictEqual(l.out.trim().split("\n").length, 2);
});
scenario("new-collection", {}, [["new-collection", "Methods"], ["new-collection", "Methods", "--yes"], ["new-collection", "hope"],
  ["new-collection", "methods", "--parent", "Hope"], ["new-collection", "Sub", "topic", "--parent", "Notes"], ["new-collection", "Sub topic", "--parent", "COLLE", "--yes"],
  ["collections"]], (r, reqs) => {
  assert.strictEqual(r[0].out, "PLAN new collection: Methods (top level)\nPreview only - nothing was written. Repeat the command with --yes to create it.\n");
  assert.ok(r[1].out.endsWith("Created NEWC2223  Methods\n"), r[1].out + r[1].err);
  assert.strictEqual(r[2].err, 'A collection named "Hope" already exists there (COLLA).\n');
  assert.strictEqual(r[3].err, 'A collection named "Methods" already exists there (COLLC).\n');
  assert.match(r[4].err, /Several collections are named "Notes"/);
  assert.deepStrictEqual(reqs.filter((q) => q.method === "POST").map((q) => q.body), [[{ name: "Methods", parentCollection: false }], [{ name: "Sub topic", parentCollection: "COLLE" }]]);
  assert.ok(r[6].out.includes("NEWC2224  Sub topic  [0 items]  (inside COLLE)"));
});
scenario("unfile", {}, [["unfile", K(1), K(5), K(9), "NOTE2223", "--collection", "Hope"], ["unfile", K(1), K(5), "--collection", "Hope", "--yes"],
  ["list", "--collection", "Hope"], ["unfile", K(1)], ["unfile", "NOPE2222", "--collection", "Hope"]], (r, reqs) => {
  assert.strictEqual(r[0].out, ["Collection COLLA : Hope", `PLAN ${K(1)} : Esperanza y política: un análisis`, "     stays in: (no collection: it stays in the library, under Unfiled Items)",
    `PLAN ${K(5)} : Paper 5 on democratic hope`, "     stays in: Skepticism", `NOT THERE ${K(9)} : Paper 9 on democratic hope`,
    "SKIP NOTE2223 : a note or attachment, not a top-level item (unfile its parent item instead)", "",
    "Preview only - nothing was written. Repeat the command with --yes to take these items out of the collection.", ""].join("\n"));
  assert.ok(r[1].out.endsWith(`Unfiled ${K(1)}\nUnfiled ${K(5)}\n`), r[1].out + r[1].err);
  assert.deepStrictEqual(reqs.filter((q) => q.method === "POST").map((q) => q.body),
    [[{ key: K(1), version: 101, collections: [] }, { key: K(5), version: 105, collections: ["COLLB"] }]]);
  assert.strictEqual(r[2].out, "", "Hope is empty now");
  assert.strictEqual(r[3].err, "Usage: unfile ITEMKEY [ITEMKEY ...] --collection KEY-or-name [--yes]\n");
  assert.ok(r[4].out.endsWith("NOT FOUND NOPE2222 : no item with this key in the library\n"), r[4].out);
});
scenario("move", {}, [["move", K(1), K(5), K(9), "--from", "Hope", "--to", "Skepticism"], ["move", K(1), K(5), "--from", "Hope", "--to", "Methods", "--yes"],
  ["list", "--collection", "Methods"], ["move", K(1), "--from", "Hope", "--to", "COLLA"], ["move", K(1), "--to", "Hope"]], (r, reqs) => {
  assert.strictEqual(r[0].out, ["From COLLA : Hope   To COLLB : Skepticism", `PLAN ${K(1)} : Esperanza y política: un análisis`, "     Hope  ->  Skepticism",
    `PLAN ${K(5)} : Paper 5 on democratic hope`, "     Hope, Skepticism  ->  Skepticism",
    `NOT IN Hope ${K(9)} : Paper 9 on democratic hope  (to add it: file ${K(9)} --collection COLLB)`, "",
    "Preview only - nothing was written. Repeat the command with --yes to move these items.", ""].join("\n"));
  assert.ok(r[1].out.endsWith(`Moved ${K(1)}\nMoved ${K(5)}\n`), r[1].out + r[1].err);
  assert.deepStrictEqual(reqs.filter((q) => q.method === "POST").map((q) => q.body),
    [[{ key: K(1), version: 101, collections: ["COLLC"] }, { key: K(5), version: 105, collections: ["COLLB", "COLLC"] }]]);
  assert.deepStrictEqual(r[2].out.trim().split("\n").map((l) => l.slice(0, 8)), [K(5), K(1)]);
  assert.strictEqual(r[3].err, "--from and --to are the same collection.\n");
  assert.strictEqual(r[4].err, "Usage: move ITEMKEY [ITEMKEY ...] --from KEY-or-name --to KEY-or-name [--yes]\n");
});
scenario("rename-collection", {}, [["rename-collection", "Hope", "Political", "hope"], ["rename-collection", "Hope", "Political hope", "--yes"], ["collections"],
  ["rename-collection", "COLLB", "Skepticism"], ["rename-collection", "COLLD", "skepticism"], ["rename-collection", "COLLE", "methods"], ["rename-collection", "Hope"]], (r, reqs) => {
  assert.strictEqual(r[0].out, "PLAN rename COLLA : Hope -> Political hope\nPreview only - nothing was written. Repeat the command with --yes to rename it.\n");
  assert.ok(r[1].out.endsWith("Renamed COLLA\n"), r[1].out + r[1].err);
  assert.deepStrictEqual(reqs.filter((q) => q.method === "POST").map((q) => [q.path, q.writeToken, q.body]),
    [["/groups/42/collections", null, [{ key: "COLLA", version: 1, name: "Political hope" }]]]);
  assert.ok(r[2].out.startsWith("COLLA  Political hope  [2 items]\n"), r[2].out);
  assert.strictEqual(r[3].out, `ALREADY named "Skepticism": COLLB\n`);
  assert.strictEqual(r[4].err, `A collection named "Skepticism" already exists there (COLLB).\n`);
  assert.strictEqual(r[5].err, `A collection named "Methods" already exists there (COLLC).\n`);
  assert.strictEqual(r[6].err, "Usage: rename-collection KEY-or-name NEW NAME [--yes]\n");
});
scenario("move-collection", {}, [["move-collection", "Methods", "--top"], ["move-collection", "Methods", "--top", "--yes"], ["collections"],
  ["move-collection", "Hope", "--parent", "COLLE"], ["move-collection", "Hope", "--parent", "Hope"], ["move-collection", "COLLD", "--parent", "Hope"],
  ["move-collection", "Skepticism", "--parent", "Hope", "--yes"], ["move-collection", "Skepticism", "--parent", "Hope"], ["move-collection", "COLLD"],
  ["move-collection", "COLLD", "--top", "--parent", "Hope"]], (r, reqs) => {
  assert.strictEqual(r[0].out, "PLAN move collection COLLC : Methods  (inside Hope -> top level)\nPreview only - nothing was written. Repeat the command with --yes to move it.\n");
  assert.ok(r[1].out.endsWith("Moved collection COLLC\n"), r[1].out + r[1].err);
  assert.ok(r[2].out.includes("COLLC  Methods  [0 items]\n"), r[2].out);
  assert.strictEqual(r[3].err, "A collection cannot go inside itself or one of its own sub-collections.\n");
  assert.strictEqual(r[4].err, r[3].err);
  assert.strictEqual(r[5].err, `A collection named "Notes" already exists there (COLLE).\n`);
  assert.ok(r[6].out.endsWith("Moved collection COLLB\n"), r[6].out + r[6].err);
  assert.strictEqual(r[7].out, "ALREADY there: COLLB : Skepticism (inside Hope)\n");
  [8, 9].forEach((i) => assert.strictEqual(r[i].err, "Usage: move-collection KEY-or-name --parent KEY-or-name | --top [--yes]\n"));
  assert.deepStrictEqual(reqs.filter((q) => q.method === "POST").map((q) => q.body),
    [[{ key: "COLLC", version: 1, parentCollection: false }], [{ key: "COLLB", version: 1, parentCollection: "COLLA" }]]);
});
scenario("details", {}, [["details", K(1), K(2), K(11), K(12), "NOPE2222"], ["details", "--collection", "Skepticism"], ["details"]], (r, reqs) => {
  assert.strictEqual(r[0].out, [`${K(1)}  Pérez (2019)  Esperanza y política: un análisis`, "     Type: journalArticle   DOI: 10.5555/p.1",
    "     Collections: Hope   Tags: read-full", "     Abstract: Este artículo analiza la esperanza.", "",
    `${K(2)}  Author2 (2002)  Paper 2 on democratic hope`, "     Type: journalArticle   DOI: 10.5555/p.2",
    "     Collections: (none)   Tags: auto, abstract-only", "     Abstract: Hope is a political emotion.", ""].join("\n") + "\n" +
    [`${K(11)}  World Health Organization (2011)  Paper 11 on democratic hope`, "     Type: journalArticle   DOI: 10.5555/p.11",
    "     Collections: (none)   Tags: (none)", "     Abstract: (no abstract in Zotero)", "",
    `${K(12)}  (no author) (2012)  Paper 12 on democratic hope`, "     Type: journalArticle   DOI: 10.5555/p.12",
    "     Collections: (none)   Tags: (none)", "     Abstract: (no abstract in Zotero)", "", "NOT FOUND NOPE2222 : no item with this key in the library", ""].join("\n"));
  assert.deepStrictEqual(r[1].out.split("\n").filter((l) => /^PAPR/.test(l)).map((l) => l.slice(0, 8)), [K(16), K(17), K(5)]);
  assert.ok(r[1].out.includes(`${K(17)}  Author17 (2017)  Paper 17 on democratic hope\n     Type: journalArticle\n`), "no DOI: no DOI field");
  assert.strictEqual(r[2].err, "Usage: details ITEMKEY [ITEMKEY ...] | --collection KEY-or-name\n");
  assert.ok(reqs.every((q) => q.method === "GET"));
});
scenario("batches of 50, and a changed item", { stale: K(30) }, [["status", "read-full", ...Array.from({ length: 60 }, (_, i) => K(i + 20)), "--yes"],
  ["status", "read-full", K(30), "--yes"]], (r, reqs) => {
  const posts = reqs.filter((q) => q.method === "POST");
  assert.deepStrictEqual(posts.map((q) => q.body.length), [50, 10, 1], "60 changes in two requests, then the retry");
  const lines = r[0].out.split("\n").filter((l) => /^(Set|FAILED)/.test(l));
  assert.strictEqual(lines.length, 60);
  assert.ok(lines.includes(`FAILED ${K(30)} : Object has been modified since specified version (expected 130, found 131) (it changed in the meantime; run the command again)`), lines.join("\n"));
  assert.strictEqual(lines.filter((l) => l.startsWith("Set ")).length, 59);
  assert.ok(r[1].out.endsWith(`Set ${K(30)} to read-full\n`), "running it again works");
});
scenario("read-only key: sorting commands", { config: { ...CONFIG, write: false } }, [["move", K(1), "--from", "Hope", "--to", "Skepticism"],
  ["move", K(1), "--from", "Hope", "--to", "Skepticism", "--yes"], ["unfile", K(1), "--collection", "Hope", "--yes"], ["rename-collection", "Hope", "X", "--yes"],
  ["move-collection", "Methods", "--top", "--yes"], ["details", K(1)]], (r, reqs) => {
  assert.ok(r[0].out.includes("Note: this project's Zotero key can only read, so --yes will not work."), r[0].out);
  [1, 2, 3, 4].forEach((i) => assert.match(r[i].err, /^This project's Zotero key can only read, so nothing was changed\./));
  assert.ok(r[5].out.startsWith(K(1)), "details only reads");
  assert.ok(reqs.every((q) => q.method === "GET"), "nothing was written");
});
const many = Array.from({ length: 60 }, (_, i) => K(i + 20));
scenario("cite", {}, [["cite", K(3), K(1)], ["cite", "--collection", "Hope", "--style", "chicago-author-date"], ["cite", K(1), "--style", "nonsense"],
  ["cite", K(1), K(3), "--format", "bibtex"], ["cite", K(1), "--format", "ris"], ["cite", ...many], ["cite"]], (r, reqs) => {
  assert.strictEqual(r[0].out, `Author3, A. (2003). *Paper 3 on democratic hope* “x” https://doi.org/10.5555/p.3\nPérez, A. (2019). *Esperanza y política: un análisis* “x” https://doi.org/10.5555/p.1\n`);
  assert.strictEqual(r[1].out.trim().split("\n").length, 2);
  assert.match(r[2].err, /^Zotero does not know the citation style "nonsense"/);
  assert.ok(r[3].out.startsWith("@article{"), r[3].out);
  assert.ok(r[4].out.startsWith("TY  - JOUR"), r[4].out);
  const lines = r[5].out.trim().split("\n");
  assert.strictEqual(lines.length, 60);
  assert.deepStrictEqual(lines, [...lines].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  assert.ok(reqs.some((q) => q.path.includes("itemKey=" + many.slice(50).join(","))), "second batch of 10");
  assert.match(r[6].err, /^Usage: cite/);
});
scenario("missing-pdfs", { files: { [`pdfs/${K(8)}_Author2008.pdf`]: "%PDF" } }, [["missing-pdfs", "--collection", "Hope"], ["missing-pdfs", "--collection", "skepticism"],
  ["missing-pdfs"], ["missing-pdfs", "--collection", "COLLC"], ["missing-pdfs", "--collection", "Hope", "--style", "nonsense"]], ([h, s, all, none, bad], reqs) => {
  assert.strictEqual(h.out, [`1 of 2 items in Hope have no PDF:`, "", `${K(1)}  Pérez, A. (2019). *Esperanza y política: un análisis* “x” https://doi.org/10.5555/p.1`,
    "          https://doi.org/10.5555/p.1", "",
    "To add a PDF: open the link (on campus, or signed in to your library), download the PDF, and drag it onto the item in Zotero.",
    `Or save it in pdfs/ named KEY_Author.pdf (for example ${K(1)}_Author.pdf).`, ""].join("\n"));
  assert.ok(s.out.startsWith("2 of 3 items in Skepticism have no PDF:"), s.out);
  assert.ok(s.out.includes("          https://doi.org/10.1002/(SICI)1097-4571%3C16%3E%23x\n"), s.out);
  assert.ok(s.out.includes(`${K(17)}  Author17, A. (2017).`) && s.out.includes("(no DOI or web address: search for the title in your library's catalogue)"), s.out);
  assert.ok(all.out.startsWith("116 of 120 items in the library have no PDF:"), all.out.split("\n")[0]);   // PDFs: 5, 6, 7 in Zotero; 8 in pdfs/ (9 has only a web link)
  assert.ok(all.out.includes(`${K(4)}  `) && all.out.includes("          https://example.org/hope-paper\n"));
  assert.strictEqual(reqs.filter((q) => q.path.includes("include=bib,data")).length, 1 + 1 + 3 + 0 + 1, "batches of 50 (Hope, Skepticism, all 116, none, the refused style)");
  assert.strictEqual(none.out, "Every item in Methods has a PDF (0 items).\n");
  assert.match(bad.err, /^Zotero does not know the citation style "nonsense"/);
});
scenario("missing-pdfs through a library proxy", { config: { ...CONFIG, proxy: "https://proxy.example.edu/login?url=" } }, [["missing-pdfs", "--collection", "Hope"]], ([r]) => {
  assert.ok(r.out.includes("          https://proxy.example.edu/login?url=https://doi.org/10.5555/p.1\n"), r.out);
});
const NOTE = `# Draft\nHope matters [@${K(1)}]. Others agree [see @${K(2)}, p. 3; @${K(3)}].\nSee also [@${K(6)}] and [@ZZZZZZZZ] and [@${K(1)}].\n` +
  `Not a citation: @${K(7)} or [@PAPR222O] or email me@${K(8)}x.\n`;
scenario("check citations in a note", { files: { "notes/03_synthesis.md": NOTE, "notes/empty.md": "nothing here" } },
  [["check", "notes/03_synthesis.md"], ["check", "notes/empty.md"], ["check", "notes/nope.md"], ["check"]], ([c, e, m, u]) => {
  assert.strictEqual(c.out, [`OK (read in full)  ${K(1)}  Pérez (2019)  Esperanza y política: un análisis`, `ABSTRACT ONLY      ${K(2)}  Author2 (2002)  Paper 2 on democratic hope`,
    `NOT READ (to-pull) ${K(3)}  Author3 (2003)  Paper 3 on democratic hope`, `NO READ STATUS     ${K(6)}  Author6 (2006)  Paper 6 on democratic hope`,
    "NOT IN LIBRARY     ZZZZZZZZ", "", "5 sources cited: 1 read in full, 1 abstract only, 1 not read yet, 1 without a status, 1 not in the library.",
    "Retractions (OpenAlex): 4 checked, 0 not checked (no DOI, or not in OpenAlex), 1 retracted.",
    `RETRACTED          ${K(3)}  Author3 (2003)  Paper 3 on democratic hope  https://doi.org/10.5555/p.3`, ""].join("\n"));
  assert.strictEqual(e.out, "No citations like [@ABCD2345] found in notes/empty.md.\n");
  assert.strictEqual(m.err, "No file notes/nope.md in this project.\n");
  assert.match(u.err, /^Usage: check FILE/);
});
scenario("check when OpenAlex refuses", { oa429: true, files: { "notes/03_synthesis.md": NOTE } }, [["check", "notes/03_synthesis.md"]], ([c]) => {
  assert.strictEqual(c.code, 0, "the rest of the check still counts");
  assert.ok(c.out.includes("5 sources cited:") && /\nRetractions not checked: OpenAlex's free daily allowance is used up/.test(c.out), c.out);
});
scenario("retractions", {}, [["retractions", "--collection", "Skepticism"], ["retractions", K(3), K(1), K(18), "NOPE2222"], ["retractions"]], (r, reqs) => {
  assert.strictEqual(r[0].out, ["3 items: 1 checked in OpenAlex, 1 without a DOI, 1 not in OpenAlex. (OpenAlex searches left today: about 95)",
    `Without a DOI (not checked): ${K(17)}`, `Not in OpenAlex (not checked): ${K(16)}`, "None of the 1 checked is marked retracted.", ""].join("\n"));
  assert.strictEqual(r[1].out, ["NOT FOUND NOPE2222 : no item with this key in the library",
    "3 items: 3 checked in OpenAlex, 0 without a DOI, 0 not in OpenAlex. (OpenAlex searches left today: about 95)",
    `RETRACTED          ${K(3)}  Author3 (2003)  Paper 3 on democratic hope  https://doi.org/10.5555/p.3`,
    "1 of the 3 checked is marked retracted. Open the link to read the retraction notice before relying on it.", ""].join("\n"));
  assert.ok(reqs.some((q) => q.path === "/openalex/works/doi:10.5555%2Fa%2Cb18?select=id,doi,is_retracted"), "the DOI with a comma on its own");
  assert.strictEqual(r[2].err, "Usage: retractions --collection KEY-or-name | ITEMKEY [ITEMKEY ...]\n");
});
scenario("pdf: where each PDF is", { files: { [`pdfs/${K(8)}_Author8 2008.pdf`]: "%PDF", "pdfs/.gitkeep": "", [`pdfs/${K(9)}_zotero-text.txt`]: "text" } }, [["pdf", K(5), K(6), K(7), K(8), K(9), "NOPE2222"]], ([r]) => {
  const d = fwd(dataDir);
  assert.strictEqual(r.out, [`IN ZOTERO      ${K(5)}  ${d}/storage/ATT22222/Author5 - 2005.pdf`, `IN ZOTERO      ${K(6)}  ${d}/elsewhere/paper6.pdf`,
    `NOT SYNCED     ${K(7)}  paper7.pdf (Zotero has it, but it is not in ${d}/storage on this computer: open Zotero and let it sync, or try: fulltext ${K(7)})`,
    `IN PROJECT     ${K(8)}  pdfs/${K(8)}_Author8 2008.pdf`, `NO PDF         ${K(9)}  Author9 (2009)  Paper 9 on democratic hope  (try: fetch-oa ${K(9)})`,
    "NOT IN LIBRARY NOPE2222", ""].join("\n"));
});
const UPLOAD_FILES = { [`pdfs/${K(8)}_Author8.pdf`]: "%PDF-1.4 eight", [`pdfs/${K(10)}.pdf`]: "%PDF-1.4 ten", [`pdfs/${K(5)}_x.pdf`]: "%PDF-1.4 five",
  [`pdfs/${K(12)}_a.pdf`]: "%PDF a", [`pdfs/${K(12)}_b.pdf`]: "%PDF b", [`pdfs/${K(13)}.pdf`]: "<html>" };
scenario("upload: preview, then --yes, then nothing left to do", { files: UPLOAD_FILES }, [
  ["upload", K(8), K(10), K(5), K(9), K(12), K(13), "NOPE2222"], ["upload", K(8), K(10), "--yes"], ["upload", K(8), "--yes"], ["upload"]], ([p, y, again, usage], reqs) => {
  assert.strictEqual(p.out, ["NOT FOUND NOPE2222 : no item with this key in the library",
    `PLAN upload pdfs/${K(8)}_Author8.pdf (0.1 MB)`, `     to: ${K(8)}  Author8 (2008)  Paper 8 on democratic hope`,
    `PLAN upload pdfs/${K(10)}.pdf (0.1 MB)`, `     to: ${K(10)}  Author10 (2010)  Paper 10 on democratic hope`,
    `ALREADY IN ZOTERO ${K(5)}  Author5 (2005)  Paper 5 on democratic hope`, `NO PDF IN pdfs/ ${K(9)}  Author9 (2009)  Paper 9 on democratic hope`,
    `SEVERAL PDFS ${K(12)} : ${K(12)}_a.pdf, ${K(12)}_b.pdf  (keep one with this key in its name)`, `NOT A PDF pdfs/${K(13)}.pdf`, "",
    "2 PDFs to upload, 0.1 MB in all. They use the Zotero storage of the library's owner, and everyone in a group library can open them.",
    "Preview only - nothing was written. Repeat the command with --yes to upload these files.", ""].join("\n"));
  assert.ok(y.out.endsWith(`UPLOADED ${K(8)}  pdfs/${K(8)}_Author8.pdf\nUPLOADED ${K(10)}  pdfs/${K(10)}.pdf\nUploaded: 2; failed: 0\n`), y.out + y.err);
  assert.strictEqual(again.out, `ALREADY IN ZOTERO ${K(8)}  Author8 (2008)  Paper 8 on democratic hope\n`);
  assert.strictEqual(usage.err, "Usage: upload ITEMKEY [ITEMKEY ...] | --collection KEY-or-name [--yes]\n");
  const posts = reqs.filter((q) => q.method === "POST"), stored = posts.filter((q) => q.path.startsWith("/storage/"));
  assert.strictEqual(posts.length, 6, "record, permission, file, register; then record, permission (Zotero already has that file)");
  assert.ok(stored.length === 1 && stored[0].key === null && stored[0].auth === null, "the key is not sent to the storage");
  assert.ok(posts.filter((q) => q.path.endsWith("/file")).every((q) => q.ifNoneMatch === "*"), "never replaces a file");
});
scenario("upload: a file that does not arrive is reported, the others continue", { files: UPLOAD_FILES, upload: "storageFails=" + K(8) }, [
  ["upload", K(8), K(10), "--yes"], ["upload", K(8), "--yes"]], ([r, again], reqs) => {
  assert.ok(r.out.includes(`FAILED ${K(8)} : the file did not reach Zotero's storage (HTTP 403). The attachment record NEWI2223 has no file yet: run the same command again to finish it, or delete it in Zotero.`), r.out);
  assert.ok(r.out.endsWith("Uploaded: 1; failed: 1\n"), r.out);
  assert.ok(again.out.includes("NEWI2223 has no file yet"), again.out);
  assert.strictEqual(reqs.filter((q) => q.method === "POST" && q.path === "/groups/42/items").length, 2, "the unfinished record is used again");
});
for (const [status, text] of [[403, "Zotero does not allow file uploads here (HTTP 403)"], [413, "the file does not fit in the Zotero storage of the library's owner (HTTP 413)"]]) {
  scenario(`upload: refused with ${status} stops`, { files: UPLOAD_FILES, upload: "status=" + status }, [["upload", K(8), K(10), "--yes"]], ([r], reqs) => {
    assert.ok(r.err.startsWith(`Stopped at ${K(8)}: ${text}`), r.err);
    assert.strictEqual(r.code, 1);
    assert.strictEqual(reqs.filter((q) => q.method === "POST").length, 2, "nothing is tried after the refusal");
  });
}
scenario("add-web: one page, preview then --yes; the same address is then skipped", {}, [
  ["add-web", "https://www.example.org/Policy/", "title=Is “AI” allowed?", "org=Hope, Inc.", "author=Pérez, Ana", "site=Example", "date=2026-08-11", "accessed=2026-12-30", "--collection", "skepticism"],
  ["add-web", "https://www.example.org/Policy/", "title=Is “AI” allowed?", "org=Hope, Inc.", "author=Pérez, Ana", "site=Example", "date=2026-08-11", "accessed=2026-12-30", "--collection", "skepticism", "--yes"],
  ["add-web", "http://example.org/policy#top", "title=Other", "accessed=2026-12-30", "--collection", "COLLB"]], ([p, y, again], reqs) => {
  assert.strictEqual(p.out, ["PLAN [webpage]: Hope, Inc.; Pérez, Ana (2026-08-11). Is “AI” allowed? Example. https://www.example.org/Policy/ (accessed 2026-12-30)",
    "Collection: Skepticism", "", "Preview only - nothing was written. Repeat the command with --yes to add these 1 items.", ""].join("\n"));
  assert.ok(y.out.endsWith("ADDED NEWI2223 : Is “AI” allowed?\n"), y.out + y.err);
  assert.strictEqual(again.out, "SKIP (already in library, NEWI2223): http://example.org/policy#top  (to put it in the collection: file NEWI2223 --collection COLLB)\n");
  assert.deepStrictEqual(reqs.filter((q) => q.method === "POST").map((q) => q.body), [[{ itemType: "webpage", title: "Is “AI” allowed?",
    creators: [{ creatorType: "author", name: "Hope, Inc." }, { creatorType: "author", firstName: "Ana", lastName: "Pérez" }],
    websiteTitle: "Example", date: "2026-08-11", url: "https://www.example.org/Policy/", accessDate: "2026-12-30", collections: ["COLLB"] }]]);
});
scenario("add-web: from a file; blog post, page without author or date, repeats and refusals", { files: {
  "notes/w.txt": "# pages\nhttps://a.example/x\n  type: blogPost\n  title: A: b\n  org: Blog Team\n  site: The Blog\n  accessed: 2026-12-30\n\nhttps://b.example/\n  title: B\n  accessed: 2026-12-30\nhttps://A.example/x/\n  title: again\n" +
    "https://c.example\n  author: OneName\n  nosuch: 1\n  type: book\n", "notes/bad.txt": "https://a.example\ntitle: x\n" } }, [
  ["add-web", "notes/w.txt", "--yes"], ["add-web", "notes/bad.txt"], ["add-web", "notes/none.txt"], ["add-web"], ["add-web", "https://a.example"]], ([y, bad, none, u1, u2], reqs) => {
  assert.strictEqual(y.out, ["PLAN [blogPost]: Blog Team (no date). A: b. The Blog. https://a.example/x (accessed 2026-12-30)",
    "PLAN [webpage]: (no author) (no date). B. https://b.example/ (accessed 2026-12-30)", "SKIP (listed twice): https://A.example/x/",
    'CANNOT ADD https://c.example : author must be written "Last, First" (for an organization, use org); unknown field nosuch; no title; accessed must be the date the page was read, as YYYY-MM-DD; type must be webpage or blogPost',
    "ADDED NEWI2223 : A: b", "ADDED NEWI2224 : B", ""].join("\n"));
  assert.strictEqual(bad.err, 'Line 2 of notes/bad.txt is not a web address or an indented "field: value". Nothing was added.\n');
  assert.strictEqual(none.err, "No file notes/none.txt in this project.\n");
  [u1, u2].forEach((r) => assert.match(r.err, /^Usage: add-web/));
  const post = reqs.filter((q) => q.method === "POST");
  assert.strictEqual(post.length, 1);
  assert.deepStrictEqual(post[0].body[0], { itemType: "blogPost", title: "A: b", creators: [{ creatorType: "author", name: "Blog Team" }], blogTitle: "The Blog", url: "https://a.example/x", accessDate: "2026-12-30" });
  assert.deepStrictEqual(post[0].body[1], { itemType: "webpage", title: "B", creators: [], url: "https://b.example/", accessDate: "2026-12-30" });
});
scenario("add-web: read-only key", { config: { ...CONFIG, write: false } }, [["add-web", "https://a.example", "title=A", "accessed=2026-12-30"], ["add-web", "https://a.example", "title=A", "accessed=2026-12-30", "--yes"]], ([p, y], reqs) => {
  assert.ok(p.out.includes("can only read, so --yes will not work"), p.out);
  assert.match(y.err, /^This project's Zotero key can only read, so nothing was changed\./);
  assert.ok(reqs.every((q) => q.method === "GET"));
});
scenario("edit: one item, preview then --yes; old values shown, other fields kept", {}, [
  ["edit", K(1), "title=Hope: a “new” title", "date=2019-05-01", "volume=7", "author1=Pérez Soto, Ana"], ["edit", K(1), "title=Hope: a “new” title", "volume=7", "author1=Pérez Soto, Ana", "--yes"],
  ["edit", K(1), "volume=7"], ["edit", K(1), "title="], ["edit"]], ([p, y, again, empty, usage], reqs) => {
  assert.strictEqual(p.out, [`PLAN ${K(1)} : Esperanza y política: un análisis`, "     title: Esperanza y política: un análisis -> Hope: a “new” title",
    "     volume: (empty) -> 7", "     author1: Pérez, Ana -> Pérez Soto, Ana", "", "Preview only - nothing was written. Repeat the command with --yes to change these 1 items.", ""].join("\n"));
  assert.ok(y.out.endsWith(`Changed ${K(1)}\n`), y.out + y.err);
  assert.ok(again.out.startsWith(`ALREADY CORRECT ${K(1)}`), again.out);
  assert.match(empty.err, /^Usage: edit/); assert.match(usage.err, /^Usage: edit/);
  assert.deepStrictEqual(reqs.filter((q) => q.method === "POST").map((q) => q.body), [[{ key: K(1), version: 101, title: "Hope: a “new” title", volume: "7",
    creators: [{ creatorType: "author", firstName: "Ana", lastName: "Pérez Soto" }] }]]);
});
scenario("edit: refusals", {}, [["edit", K(2), "nosuch=1"], ["edit", K(2), "itemType=nosuch"], ["edit", K(2), "author9=A, B"], ["edit", K(2), "author1=OneName"], ["edit", "NOTE2223", "title=x"], ["edit", "notes/none.txt"]],
  ([field, type, nr, name, note, file], reqs) => {
    assert.strictEqual(field.out, `CANNOT EDIT ${K(2)} : a journalArticle has no field nosuch\n`);
    assert.strictEqual(type.out, `CANNOT EDIT ${K(2)} : Zotero has no item type "nosuch"\n`);
    assert.strictEqual(nr.out, `CANNOT EDIT ${K(2)} : there is no author9\n`);
    assert.strictEqual(name.out, `CANNOT EDIT ${K(2)} : author1 must be written "Last, First"\n`);
    assert.ok(note.out.startsWith("SKIP NOTE2223"));
    assert.strictEqual(file.err, "No file notes/none.txt in this project.\n");
    assert.ok(reqs.every((q) => q.method === "GET"));
  });
scenario("edit: from a file, with an item type change; one that would lose data is refused", { files: {
  "notes/e.txt": `# comment\n${K(3)} Author\n  itemType: manuscript\n  manuscriptType: Working paper\n\n${K(1)}\n  volume: 7\n`,
  "notes/lose.txt": `${K(1)}\n  itemType: manuscript\n`, "notes/bad.txt": `${K(1)}\nvolume: 7\n` } }, [
  ["edit", "notes/e.txt", "--yes"], ["edit", "notes/lose.txt", "--yes"], ["edit", "notes/bad.txt", "--yes"]], ([y, lose, bad], reqs) => {
  assert.ok(y.out.includes("     itemType: journalArticle -> manuscript\n     manuscriptType: (empty) -> Working paper\n") && y.out.endsWith(`Changed ${K(3)}\nChanged ${K(1)}\n`), y.out + y.err);
  assert.strictEqual(lose.out, `CANNOT EDIT ${K(1)} : a manuscript has no field volume (now: 7)\n`);
  assert.strictEqual(bad.err, 'Line 2 of notes/bad.txt is not an item key or an indented "field: value". Nothing was changed.\n');
  assert.strictEqual(reqs.filter((q) => q.method === "POST").length, 1);
});
scenario("upload: read-only key", { files: UPLOAD_FILES, config: { ...CONFIG, write: false } }, [["upload", K(8)], ["upload", K(8), "--yes"]], ([p, y], reqs) => {
  assert.ok(p.out.includes("can only read, so --yes will not work"), p.out);
  assert.match(y.err, /^This project's Zotero key can only read, so nothing was changed\./);
  assert.ok(reqs.every((q) => q.method === "GET"));
});
scenario("fetch-oa", {}, [["fetch-oa", K(8), K(9), K(10), K(13), K(14), K(4), "10.7777/x.31", "nonsense", "10.1234/unknown"], ["fetch-oa", K(8)]], ([r, again], reqs, roots) => {
  assert.strictEqual(normPort(r.out), [`SAVED          pdfs/${K(8)}_Author2008.pdf  (from 127.0.0.1:PORT)`,
    `COULD NOT DOWNLOAD doi:10.5555/p.9  open http://127.0.0.1:PORT/files/landing9 in your browser and save the PDF as pdfs/${K(9)}_Author2009.pdf`,
    "NO OPEN COPY   doi:10.5555/p.10  (paywalled? tag it to-pull and download it through your library)",
    "NO OPEN COPY   doi:10.5555/p.13  (open-access page: http://127.0.0.1:PORT/files/landing13)",
    `SAVED          pdfs/${K(14)}_Author2014.pdf  (from 127.0.0.1:PORT)`,
    `NO DOI         ${K(4)}  Author4 (2004)  Hope and the Politics of the Possible in Modern Democracies  (find the PDF by hand)`,
    "NO OPEN COPY   doi:10.7777/x.31  (paywalled? tag it to-pull and download it through your library)",
    "NOT FOUND      nonsense (not a DOI, and no item with this key in the library)", "NOT IN OPENALEX doi:10.1234/unknown", ""].join("\n"));
  assert.strictEqual(again.out, `ALREADY        pdfs/${K(8)}_Author2008.pdf\n`);
  for (const root of roots) {
    assert.deepStrictEqual(fs.readdirSync(path.join(root, "pdfs")).sort(), [`${K(8)}_Author2008.pdf`, `${K(14)}_Author2014.pdf`]);
    assert.ok(fs.readFileSync(path.join(root, "pdfs", `${K(8)}_Author2008.pdf`), "utf8").startsWith("%PDF"));
  }
  assert.ok(reqs.filter((q) => q.path.startsWith("/openalex")).every((q) => q.auth === null), "no OpenAlex key sent when none is saved");
});
scenario("gaps", {}, [["gaps", "--collection", "Hope"], ["gaps", K(1), K(5), K(18), "--min", "1", "--limit", "3"], ["gaps", "--collection", "Skepticism"],
  ["gaps", K(1), "NOPE2222"], ["gaps", "--collection", "Hope", "--min", "0"], ["gaps"]], (r, reqs) => {
  assert.strictEqual(r[0].out, ["2 items: 2 found in OpenAlex, 0 without a DOI, 0 not in OpenAlex. (OpenAlex searches left today: about 95)",
    "Together they cite 8 other works. Cited by at least 2 of them: 5, of which 2 are already in your library.",
    "Not in your library (showing 3 of 3, most cited by these papers first):",
    `1. Family32x0, Family32x1 (1992). Work 32 about hope. article, cited 184, open access. doi:10.7777/x.32  [cited by 2: ${K(5)}, ${K(1)}]`,
    `2. Family31x0 (1991). Work 31 about hope. Journal of Hope Studies. article, cited 147. doi:10.7777/x.31  [cited by 2: ${K(5)}, ${K(1)}]`,
    `3. Family41x0 (2001). Hope & despair in politics. Journal of Hope Studies. article, cited 17. doi:10.7777/x.41  [cited by 2: ${K(5)}, ${K(1)}]`, ""].join("\n"),
    "W7 (same DOI as paper 7) and W60 (same title as paper 9) are left out as already in the library");
  assert.ok(r[1].out.includes("Not in your library (showing 3 of 7, most cited by these papers first):\n1. Family31x0 (1991)"), r[1].out);
  assert.ok(r[1].out.includes(`[cited by 3: ${K(1)}, ${K(5)}, ${K(18)}]`), r[1].out);
  assert.ok(reqs.some((q) => q.path === "/openalex/works/doi:10.5555%2Fa%2Cb18?select=id,doi,referenced_works"), "a DOI with a comma is looked up on its own");
  assert.ok(reqs.some((q) => q.path === `/openalex/works?filter=doi:10.5555%2Fp.5%7C10.5555%2Fp.1&per_page=100&select=id,doi,referenced_works`), "the others in one request");
  assert.ok(r[2].out.startsWith(`3 items: 1 found in OpenAlex, 1 without a DOI, 1 not in OpenAlex.`), r[2].out);
  assert.ok(r[2].out.includes(`Without a DOI (add one in Zotero to include them): ${K(17)}\nNot in OpenAlex: ${K(16)}\n`), r[2].out);
  assert.ok(r[2].out.endsWith("Nothing cited by at least 2 of these papers is missing from your library.\n"), r[2].out);
  assert.ok(r[3].out.startsWith("NOT FOUND NOPE2222 : no item with this key in the library\n1 item: 1 found"), r[3].out);
  assert.strictEqual(r[4].err, "--min must be a number from 1 to 1000.\n");
  assert.strictEqual(r[5].err, "Usage: gaps --collection KEY-or-name | ITEMKEY [ITEMKEY ...] [--min N] [--limit N]\n");
});
scenario("highlights", {}, [["highlights", K(5), K(7), K(1), "NOPE2222"], ["highlights", "--collection", "Skepticism"], ["highlights"]], (r, reqs) => {
  const k5 = [`${K(5)}  Author5 (2005)  Paper 5 on democratic hope`, "  From Author5 - 2005.pdf:", "    p. 1, blue note: Read this first",
    '    p. 3, yellow highlight: "Hope is a practice."', "      comment: Key claim", '    p. iv, #123456 underline: "despair"',
    "    p. ?, green image (a marked area or drawing: open it in Zotero to see it)", "  Note:", "    Summary", "    Hope & fear, together.", "    - one", "    - two"];
  assert.strictEqual(r[0].out, [...k5, "", `${K(7)}  Author7 (2007)  Paper 7 on democratic hope`, "  From paper7.pdf:", "    p. 2, text: (empty)", "  Note:", "    hi", "",
    `${K(1)}  Pérez (2019)  Esperanza y política: un análisis`, "  (no highlights, comments or notes in Zotero)", "",
    "NOT FOUND NOPE2222 : no item with this key in the library", ""].join("\n"));
  assert.ok(r[1].out.endsWith(k5.join("\n") + "\n"), r[1].out);
  assert.strictEqual(r[2].err, "Usage: highlights ITEMKEY [ITEMKEY ...] | --collection KEY-or-name\n");
  assert.ok(reqs.every((q) => q.method === "GET"));
});
scenario("fulltext", {}, [["fulltext", K(5), K(7), K(6), K(9), "NOPE2222"], ["pdf", K(5)], ["fulltext"]], (r, reqs, roots) => {
  assert.strictEqual(r[0].out, [`SAVED          pdfs/${K(5)}_zotero-text.txt  (Zotero's text of Author5 - 2005.pdf, all 2 pages)`,
    `SAVED          pdfs/${K(7)}_zotero-text.txt  (Zotero's text of paper7.pdf, only 3 of 10 pages: Zotero indexed part of it)`,
    `NO TEXT        ${K(6)}  Author6 (2006)  Paper 6 on democratic hope  (Zotero has no text of its PDF: open the PDF once in Zotero on a computer that has it, and let it sync)`,
    `NO PDF         ${K(9)}  Author9 (2009)  Paper 9 on democratic hope  (try: fetch-oa ${K(9)})`, "NOT IN LIBRARY NOPE2222", ""].join("\n"));
  for (const root of roots) assert.strictEqual(fs.readFileSync(path.join(root, "pdfs", `${K(5)}_zotero-text.txt`), "utf8"), "Page one.\nPage two: hope.");
  assert.ok(r[1].out.startsWith("IN ZOTERO") && !r[1].out.includes("IN PROJECT"), "the saved text does not count as a PDF");
  assert.strictEqual(r[2].err, "Usage: fulltext ITEMKEY [ITEMKEY ...]\n");
});
scenario("search", { files: { "notes/searches.md": "" } }, [["search", "hope"], ["search", "despair", "--from", "2000", "--to", "2010", "--type", "article", "--sort", "cited", "--limit", "5"],
  ["search", "hope's", "política (new)*!", "--limit", "2"], ["search", "politics of hope", "democracy", "\"public hope\"", "--limit", "1"], ["search", "hope", "--limit", "0"], ["search", "hope", "--from", "abc"], ["search", "hope", "--sort", "best"],
  ["search", "budget"], ["search"]], (r, reqs, roots) => {
  const lines = r[0].out.trim().split("\n");
  assert.strictEqual(lines[0], '80 works found for "hope"; showing 20. (OpenAlex searches left today: about 95)');
  assert.strictEqual(lines.length, 21);
  assert.ok(lines.some((l) => l.endsWith(`doi:10.5555/p.1  [IN LIBRARY ${K(1)}]`)), lines.join("\n"));
  assert.match(r[1].out, /^\d+ works found for "despair"; showing (\d+)\./);
  assert.strictEqual(r[1].out.trim().split("\n").length, Number(r[1].out.match(/showing (\d+)/)[1]) + 1);
  assert.ok(reqs.some((q) => q.path.includes("&filter=from_publication_date:2000-01-01,to_publication_date:2010-12-31,type:article&sort=cited_by_count:desc")), "filters");
  assert.ok(reqs.some((q) => q.path.includes("/openalex/works?search=hope%27s%20%22pol%C3%ADtica%20%28new%29%2A%21%22&per_page=2")), "encoding");
  assert.ok(reqs.some((q) => q.path.includes("/openalex/works?search=%22politics%20of%20hope%22%20democracy%20%22public%20hope%22&per_page=1")), "phrases");
  assert.strictEqual(r[4].err, "--limit must be a number from 1 to 100.\n");
  assert.strictEqual(r[5].err, "--from must be a year, like 2015.\n");
  assert.strictEqual(r[6].err, "--sort must be relevance, cited or newest.\n");
  assert.match(r[7].err, /^OpenAlex's free daily allowance is used up .* https:\/\/openalex\.org\/settings\/api /);
  assert.match(r[8].err, /^Usage: search WORDS/);
  const log = normLog(fs.readFileSync(path.join(roots[0], "notes", "searches.md"), "utf8")).split("\n");
  assert.strictEqual(log[0], "# Searches");
  assert.deepStrictEqual(log.slice(4), ["| Date | Source | Query (as sent) | Filters | Results | Shown |", "|---|---|---|---|---|---|",
    "| DATE | OpenAlex search | hope |  | 80 | 20 |", "| DATE | OpenAlex search | despair | from 2000; to 2010; type article; sort cited | " + r[1].out.match(/^(\d+)/)[1] + " | " + r[1].out.match(/showing (\d+)/)[1] + " |",
    '| DATE | OpenAlex search | hope\'s "política (new)*!" |  | 80 | 2 |', '| DATE | OpenAlex search | "politics of hope" democracy "public hope" |  | 80 | 1 |', ""],
    "only the searches that ran; errors are not recorded");
});
scenario("search with an OpenAlex key", { openalexKey: true }, [["search", "hope", "--limit", "1"]], ([r], reqs) => {
  assert.ok(r.out.split("\n")[0].endsWith("(OpenAlex searches left today: about 999)"), r.out);
  assert.ok(reqs.filter((q) => q.path.startsWith("/openalex")).every((q) => q.auth === "Bearer FAKE-OA-KEY"));
  assert.ok(reqs.filter((q) => !q.path.startsWith("/openalex")).every((q) => q.auth === null), "the OpenAlex key goes only to OpenAlex");
});
scenario("search without a Zotero project", { config: null, noKey: true }, [["search", "hope", "--limit", "3"]], ([r], reqs) => {
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(!r.out.includes("IN LIBRARY"));
  assert.ok(reqs.every((q) => q.path.startsWith("/openalex")));
});
scenario("cited-by and references", {}, [["cited-by", "https://doi.org/10.5555/SEED", "--limit", "5"], ["references", "10.5555/seed", "--limit", "10"],
  ["references", "10.5555/norefs"], ["cited-by", "10.1234/unknown"], ["cited-by"]], ([c, r, nr, unk, u], reqs, roots) => {
  assert.ok(c.out.startsWith('"The seed paper" is cited by 30 works in OpenAlex; showing the 5 most cited.\n'), c.out);
  assert.ok(r.out.startsWith('"The seed paper" has 60 references in OpenAlex; showing 10, most cited first.\n'), r.out);
  const cites = r.out.trim().split("\n").slice(1).map((l) => Number(l.match(/cited (\d+)/)[1]));
  assert.deepStrictEqual(cites, [...cites].sort((a, b) => b - a));
  assert.strictEqual(reqs.filter((q) => q.path.includes("filter=openalex_id:")).length, 2, "two batches of 50");
  assert.strictEqual(nr.out, 'OpenAlex lists no references for "A paper without references".\n');
  assert.strictEqual(unk.err, "OpenAlex has no record for DOI 10.1234/unknown.\n");
  assert.strictEqual(u.err, "Usage: cited-by DOI [--limit N]\n");
  const log = normLog(fs.readFileSync(path.join(roots[0], "notes", "searches.md"), "utf8")).split("\n").slice(6);
  assert.deepStrictEqual(log, ['| DATE | OpenAlex cited-by | doi:10.5555/seed "The seed paper" | most cited first | 30 | 5 |',
    '| DATE | OpenAlex references | doi:10.5555/seed "The seed paper" | most cited first | 60 | 10 |',
    '| DATE | OpenAlex references | doi:10.5555/norefs "A paper without references" |  | 0 | 0 |', ""]);
});

scenario("collection names, loosely", {}, [["list", "--collection", "  HOPE "], ["list", "--collection", "skepticism!"], ["list", "--collection", "Méthods"],
  ["list", "--collection", "Notes!"], ["list", "--collection", "Hop"], ["list", "--collection", "--"]], (r) => {
  assert.ok(r[0].out.includes(K(1)) && r[1].code === 0 && r[2].code === 0, r.map((x) => x.err).join(""));
  assert.strictEqual(r[3].err, 'Several collections match "Notes!": COLLD (Notes), COLLE (Notes). Use the key.\n');
  assert.strictEqual(r[4].err, 'No collection with the key or name "Hop" in this library. Run: collections\n');
  assert.strictEqual(r[5].err, 'No collection with the key or name "--" in this library. Run: collections\n', "punctuation alone matches nothing");
});

// The files a command writes must be the same, byte for byte, from every helper.
const sameFile = (roots, rel) => { const all = roots.map((r) => fs.readFileSync(path.join(r, rel))); all.forEach((b, i) => assert.ok(b.equals(all[0]), rel + " differs in " + roots[i])); return all[0].toString("utf8"); };
const LOG_HEAD = "# Searches\n\nEvery OpenAlex search.\n\n| Date | Source | Query (as sent) | Filters | Results | Shown |\n|---|---|---|---|---|---|\n";
const WN_LOG = LOG_HEAD + [
  "| 2015-01-01 10:00 | OpenAlex search | hope |  | 80 | 20 |",
  "| 2016-06-01 09:00 | OpenAlex search | despair | from 2000; to 2010; type article; sort cited | 5 | 5 |",
  "| 2014-03-01 10:00 | OpenAlex search | despair | from 2017; sort newest | 3 | 3 |",
  '| 2015-01-01 11:00 | OpenAlex cited-by | doi:10.5555/seed "The seed paper" | most cited first | 30 | 5 |',
  '| 2015-01-01 11:00 | OpenAlex references | doi:10.5555/seed "The seed paper" | most cited first | 60 | 10 |',
  "| 2016-01-01 08:00 | OpenAlex search, new since 2015-01-01 | hope |  | 10 | 10 |",
  '| 2015-02-01 11:00 | OpenAlex cited-by | doi:10.1234/unknown "Gone" | most cited first | 1 | 1 |',
  '| 2015-02-01 11:00 | OpenAlex gaps | collection "Hope", 2 items | cited by at least 2; not in the library | 4 | 4 |',
  "| 2015-03-01 11:00 | OpenAlex search | a \\| b |  | 0 | 0 |", "not a row", ""].join("\r\n");
scenario("whats-new", { files: { "notes/searches.md": WN_LOG } }, [["whats-new"], ["whats-new", "--since", "2018-01-01", "--limit", "1"], ["whats-new", "--since", "2018-1-1"], ["whats-new", "--limit", "51"]], (r, reqs, roots) => {
  assert.strictEqual(r[0].code, 0, r[0].err);
  const out = r[0].out.split("\n"), labels = out.filter((l) => /^(search|cited-by) /.test(l));
  assert.strictEqual(out[0], "6 searches recorded in notes/searches.md; running each again for works published since its last run.");
  assert.deepStrictEqual(labels, ["search hope: last run 2016-01-01; 8 published since 2016-01-01.",
    "search despair  [from 2000; to 2010; type article; sort cited]: SKIPPED (it covers works up to 2010 only).",
    "search despair  [from 2017; sort newest]: last run 2014-03-01; 2 published since 2017-01-01.",
    'cited-by doi:10.5555/seed "The seed paper": last run 2015-01-01; 5 published since 2015-01-01.',
    'cited-by doi:10.1234/unknown "Gone": SKIPPED (OpenAlex no longer finds this DOI).',
    "search a | b: last run 2015-03-01; nothing published since 2015-03-01."]);
  assert.strictEqual(out.length, 1 + 6 * 2 + 8 + 2 + 5 + 1, r[0].out);
  assert.ok(out.some((l) => l.includes("[IN LIBRARY PAPR")), "marks works already in the library");
  const p = reqs.filter((q) => q.path.startsWith("/openalex/works")).map((q) => q.path);
  assert.ok(p.includes("/openalex/works?search=hope&per_page=10&select=id,doi,display_name,publication_year,authorships,primary_location,cited_by_count,open_access,type&filter=from_publication_date:2016-01-01"), p.join("\n"));
  assert.ok(p.some((x) => x.includes("search=despair&") && x.endsWith("&filter=from_publication_date:2017-01-01&sort=publication_date:desc")), p.join("\n"));
  assert.ok(p.some((x) => x.startsWith("/openalex/works?filter=cites:W999,from_publication_date:2015-01-01&sort=publication_date:desc&per_page=10")), p.join("\n"));
  assert.ok(p.some((x) => x.startsWith("/openalex/works?search=a%20%7C%20b&")), "the query as recorded, | included");
  assert.ok(!p.some((x) => x.includes("despair") && x.includes("2010")), "the search that cannot have new works is not run");
  const out2 = r[1].out.split("\n");
  assert.strictEqual(out2[0], "6 searches recorded in notes/searches.md; running each again for works published since 2018-01-01.");
  assert.ok(out2.some((l) => /^search hope: last run \d{4}-\d\d-\d\d; 4 published since 2018-01-01, showing 1\.$/.test(l)), r[1].out);
  assert.strictEqual(r[2].err, "--since must be a date, like 2026-01-31.\n");
  assert.strictEqual(r[3].err, "--limit must be a number from 1 to 50.\n");
  const log = normLog(fs.readFileSync(path.join(roots[0], "notes", "searches.md"), "utf8")).split("\n").slice(16);
  assert.deepStrictEqual(log.slice(0, 4), ["| DATE | OpenAlex search, new since 2016-01-01 | hope |  | 8 | 8 |",
    "| DATE | OpenAlex search, new since 2017-01-01 | despair | from 2017; sort newest | 2 | 2 |",
    '| DATE | OpenAlex cited-by, new since 2015-01-01 | doi:10.5555/seed "The seed paper" | most cited first | 5 | 5 |',
    "| DATE | OpenAlex search, new since 2015-03-01 | a \\| b |  | 0 | 0 |"], log.join("\n"));
  assert.strictEqual(log.length, 4 + 4 + 1, "the second run is recorded too; the failed ones are not");
});
const MANY = LOG_HEAD + Array.from({ length: 27 }, (_, i) => "| 20" + String(10 + (i % 9)).padStart(2, "0") + "-0" + (1 + Math.floor(i / 9)) + "-01 10:00 | OpenAlex search | hope " + i + " |  | 1 | 1 |").join("\n") + "\n";
scenario("whats-new: at most 25", { files: { "notes/searches.md": MANY } }, [["whats-new", "--limit", "1"]], ([r], reqs) => {
  assert.strictEqual(r.out.split("\n")[0], "27 searches recorded in notes/searches.md; running the 25 most recent again for works published since its last run.");
  const ran = reqs.filter((q) => q.path.startsWith("/openalex/works?search=")).map((q) => q.path.match(/search=hope%20(\d+)&/)[1]);
  assert.deepStrictEqual(ran.slice(0, 25), Array.from({ length: 27 }, (_, i) => String(i)).filter((i) => i !== "0" && i !== "9"), "the oldest two left out, the rest in the recorded order");
});
scenario("whats-new: nothing recorded", {}, [["whats-new"]], ([r]) => {
  assert.strictEqual(r.err, "No searches recorded yet in notes/searches.md. Run a search (or cited-by) first; this command then runs it again for newer works.\n");
});

const BRIEF = "# Project brief\r\n\r\n## Data extraction form\r\n\r\n- Country: where the study was done\r\n- **Sample size**: number of participants\r\n* Design\r\n- Main finding: in one sentence\r\n\r\n## Something else\r\n- Not a field: x\r\n";
const PAPER_A = "# Pérez (2019) Esperanza y política\n\n## Summary\n- Country: not this one\n\n## Data extraction\n- Country: Chile (p. 3)\n- Sample size: 1,204 (p. 5)\n- **Design**: survey, \"panel\" (p. 4)\n- Main finding: hope predicts\n  turnout (p. 9)\n- Funding: none stated\n\n### Later notes\n- country: also Peru\n\n## Next\n- Design: not this one\n";
const PAPER_B = "# Smith (2020) Hope\n\n## data extraction\n- country: NR\n- Sample size:\n- Effect size: d = 0.3\n";
scenario("extraction-table", { files: { "notes/00_project_brief.md": BRIEF, "notes/papers/AAAA2222.md": PAPER_A, "notes/papers/BBBB2222.md": PAPER_B,
  "notes/papers/CCCC2222.md": "# No section\n\nJust notes.\n", "notes/papers/notes.txt": "- Country: x" } }, [["extraction-table"]], ([r], reqs, roots) => {
  assert.strictEqual(r.out, ["Wrote notes/extraction.csv: 2 studies, 6 fields (4 from the form in the brief, 2 not in it).",
    "Missing (no line, or no value; write NR when a paper does not report it): BBBB2222: Sample size, Design, Main finding",
    "Not in the brief's form (extra columns): Funding (AAAA2222), Effect size (BBBB2222)", ""].join("\n"));
  assert.strictEqual(sameFile(roots, "notes/extraction.csv"), "\ufeff" + ["Item key,Study,Country,Sample size,Design,Main finding,Funding,Effect size",
    'AAAA2222,Pérez (2019) Esperanza y política,Chile (p. 3); also Peru,"1,204 (p. 5)","survey, ""panel"" (p. 4)",hope predicts turnout (p. 9),none stated,',
    "BBBB2222,Smith (2020) Hope,NR,,,,,d = 0.3", ""].join("\r\n"));
  assert.strictEqual(reqs.length, 0, "no Zotero or OpenAlex needed");
});
scenario("extraction-table without a form", { config: null, noKey: true, files: { "notes/papers/BBBB2222.md": PAPER_B } }, [["extraction-table"]], ([r], reqs, roots) => {
  assert.strictEqual(r.out, ['Wrote notes/extraction.csv: 1 study, 3 fields (in the order found: the brief has no "## Data extraction form" section).',
    "Missing (no line, or no value; write NR when a paper does not report it): BBBB2222: Sample size", ""].join("\n"));
  assert.strictEqual(sameFile(roots, "notes/extraction.csv"), "\ufeffItem key,Study,country,Sample size,Effect size\r\nBBBB2222,Smith (2020) Hope,NR,,d = 0.3\r\n");
});
scenario("extraction-table with nothing extracted", { files: { "notes/papers/CCCC2222.md": "# x\n" } }, [["extraction-table"]], ([r]) => {
  assert.strictEqual(r.err, 'No paper notes with a "## Data extraction" section in notes/papers/. See the extract-data skill.\n');
});

const PRISMA_LOG = "# Search log\n\nSome notes.\n\n## PRISMA counts\n\n- Records identified from databases: 1,234 (OpenAlex 1,000; Web of Science & <Scopus> 234)\n" +
  "- Records identified from other sources: 6 (citation searching: 6)\n- **Duplicates removed**: 40\n- Records screened: 1,200\n" +
  "- Records excluded: 1,100 (off topic 1,000; wrong design 99)\n- Reports sought for retrieval: 100\n- Reports not retrieved: 5\n" +
  "- Reports assessed for eligibility: 95\n- reports excluded: 60 (not empirical 30; wrong population 30; no access)\n- Studies included in review: 30.\n\n## Later\n- Records screened: 7\n";
scenario("prisma", { config: null, noKey: true, files: { "notes/search_log.md": PRISMA_LOG } }, [["prisma"]], ([r], reqs, roots) => {
  assert.strictEqual(r.out, ["Wrote notes/prisma.svg (PRISMA 2020 flow diagram). Open it in a browser, or insert it in Word (Insert, Pictures).",
    "DOES NOT ADD UP: reports assessed (95) - reports excluded (60) = 35, but studies included = 30.",
    'DOES NOT ADD UP: the parts of "Records excluded" add up to 1099, not 1100.', ""].join("\n"));
  const svg = sameFile(roots, "notes/prisma.svg");
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="'), svg.slice(0, 80));
  for (const t of ["Databases (n = 1234)", "- Web of Science &amp; &lt;Scopus&gt; (n = 234)", "Other sources (n = 6)", "- citation searching (n = 6)", "Duplicate records (n = 40)",
    "Records excluded (n = 1100)", "Reports excluded (n = 60):", "- no access</text>", "Studies included in review (n = 30)", ">Identification<", ">Screening<", ">Included<"])
    assert.ok(svg.includes(t), t);
  assert.ok(!/\d\.\d/.test(svg.replace(/font-size="13"/, "")), "whole-number coordinates");
  assert.strictEqual((svg.match(/<rect /g) || []).length, 1 + 3 + 9, "background, 3 stage bars, 9 boxes");
});
scenario("prisma: counts missing", { config: null, noKey: true, files: { "notes/search_log.md": "## PRISMA counts\n- Records identified from databases: 10\n- Duplicates removed: 2\n- Records screened: 9\n" } }, [["prisma"]], ([r], reqs, roots) => {
  assert.strictEqual(r.out, ["Wrote notes/prisma.svg (PRISMA 2020 flow diagram). Open it in a browser, or insert it in Word (Insert, Pictures).",
    "MISSING: Records excluded", "MISSING: Reports sought for retrieval", "MISSING: Reports not retrieved", "MISSING: Reports assessed for eligibility",
    "MISSING: Reports excluded", "MISSING: Studies included in review", "DOES NOT ADD UP: identified (10) - duplicates (2) = 8, but records screened = 9.", ""].join("\n"));
  assert.ok(sameFile(roots, "notes/prisma.svg").includes("Records excluded (n = ?)"));
});
scenario("prisma: counts that add up", { config: null, noKey: true, files: { "notes/search_log.md": "## PRISMA Counts\r\n- Records identified from databases: 10\r\n- Duplicates removed: 2\r\n- Records screened: 8\r\n" +
  "- Records excluded: 3\r\n- Reports sought for retrieval: 5\r\n- Reports not retrieved: 0\r\n- Reports assessed for eligibility: 5\r\n- Reports excluded: 1 (wrong design 1)\r\n- Studies included in review: 4\r\n" } },
  [["prisma"]], ([r]) => {
  assert.strictEqual(r.out, "Wrote notes/prisma.svg (PRISMA 2020 flow diagram). Open it in a browser, or insert it in Word (Insert, Pictures).\nThe counts add up.\n");
});
scenario("prisma: no counts", { config: null, noKey: true, files: { "notes/search_log.md": "# Search log\n" } }, [["prisma"]], ([r]) => {
  assert.strictEqual(r.err, 'No "## PRISMA counts" section in notes/search_log.md. See the screen skill for its form.\n');
});

// ------------------------------------------------------------------ run
let failures = 0, ran = 0;
const t0 = Date.now();
try {
  for (const sc of scenarios) {
    if (ONLY && !sc.name.includes(ONLY)) continue;
    ran++;
    const roots = newProjects(sc);
    const sides = OTHER ? ["mac", OTHER] : ["mac"];
    const results = {}, reqs = {};
    for (const side of sides) {
      control(servers[side], "/__reset");
      if (sc.arm429) control(servers[side], "/__rate429?n=" + sc.arm429);
      if (sc.stale) control(servers[side], "/__stale?key=" + sc.stale);
      if (sc.upload) control(servers[side], "/__upload?" + sc.upload);
      if (sc.oa429) control(servers[side], "/__oa429");
      if (side === "real") setRealKeys(sc);
      results[side] = sc.steps.map((args) => (side === "mac" ? runMacSide(roots.mac, args, sc) : side === "real" ? runReal(roots.real, args) : runPs(roots.ps, roots.psHome, args, sc)));
      reqs[side] = requests(servers[side]).map(normReq);
    }
    try {
      if (OTHER) {
        const order = `(${SIDE_NAME[OTHER]} first, ${SIDE_NAME.mac} second)`;
        sc.steps.forEach((args, i) => {
          const m = results.mac[i], p = results[OTHER][i];
          const label = `step ${i + 1} (${args.join(" ")})`;
          assert.strictEqual(normPort(normPs(p.out)), normPort(m.out), `${label}: stdout differs ${order}` + (p.err !== m.err ? `; stderr: ${JSON.stringify(p.err)} / ${JSON.stringify(m.err)}` : ""));
          assert.strictEqual(normPort(normPs(p.err)), normPort(m.err), `${label}: stderr differs ${order}`);
          assert.strictEqual(p.code, m.code, `${label}: exit code differs`);
        });
        assert.deepStrictEqual(reqs[OTHER], reqs.mac, "the requests differ " + order);
        const log = (root) => { const p = path.join(root, "notes", "searches.md"); return fs.existsSync(p) ? normLog(fs.readFileSync(p, "utf8")) : null; };
        assert.strictEqual(log(roots[OTHER]), log(roots.mac), "notes/searches.md differs " + order);
      }
      sc.expect(results.mac, reqs.mac, OTHER ? [roots.mac, roots[OTHER]] : [roots.mac]);
      console.log("ok    " + sc.name);
    } catch (e) {
      failures++;
      console.log("FAIL  " + sc.name + "\n      " + String(e.message || e).split("\n").slice(0, 40).join("\n      "));
    }
    if (SHOW) sc.steps.forEach((args, i) => console.log(`  $ ${args.join(" ")}\n` + (results.mac[i].out + results.mac[i].err).replace(/^/gm, "    ")));
  }
  // The key never appears in a command line built by the Mac layer.
  if (shim.shellCommands.some((c) => c.includes("FAKE-KEY") || c.includes("FAKE-OA-KEY"))) { failures++; console.log("FAIL  a key appeared in a Mac command line"); }
} finally {
  Object.values(servers).forEach((s) => s && s.proc.kill());
  sleep(200);
  fs.rmSync(work, { recursive: true, force: true });
}
console.log(`\n${ran} scenarios, ${((Date.now() - t0) / 1000).toFixed(0)} s. ` + (failures ? `${failures} FAILED` : WINDOWS ? "Both helpers agree, and all expectations hold." : REAL_MAC ? "The real Mac and the stand-in agree, and all expectations hold." : "All expectations hold (Mac stand-in only)."));
process.exit(failures ? 1 : 0);
