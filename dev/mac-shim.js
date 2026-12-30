// Runs tools/zotero-mac.js WITHOUT a Mac, for the tests.
// Real: the layer's own code, the shell commands it builds (run by bash), curl, the pipes that carry the keys, header
// parsing, temporary files. Stand-ins: Apple's JavaScript bridge ($, ObjC, Application) and /usr/bin/security (a fake
// that returns "FAKE-KEY-123" for the Zotero key and "FAKE-OA-KEY" for the OpenAlex key when FAKE_OPENALEX_KEY=1).
// The web addresses in the commands are pointed at mock-server.js.
const { execSync } = require("child_process");
const fs = require("fs"), path = require("path"), vm = require("vm"), assert = require("assert");
const TEMPLATE = path.resolve(__dirname, "..");
const fwd = (p) => p.replace(/\\/g, "/");

function makeShim(work, port) {
  const fakeSecurity = path.join(work, "fake-security.sh");
  fs.writeFileSync(fakeSecurity, [
    "#!/bin/bash",
    'acct=""; prev=""; for a in "$@"; do [ "$prev" = "-a" ] && acct="$a"; prev="$a"; done',
    'if [ "$acct" = "zotero-api-key" ]; then [ -n "$FAKE_NO_KEY" ] && exit 44; k="FAKE-KEY-123";',
    'elif [ "$acct" = "openalex-api-key" ]; then [ -z "$FAKE_OPENALEX_KEY" ] && exit 44; k="FAKE-OA-KEY";',
    "else exit 44; fi",
    'for a in "$@"; do [ "$a" = "-w" ] && printf "  %s \\n" "$k"; done',
    "exit 0", ""].join("\n"));
  const shellCommands = [];
  let tmpN = 0;

  function runMac(root, args, env = {}) {
    const stdout = [], stderr = [];
    let exitCode = null;
    class Exit { constructor(c) { this.code = c; } }
    const wrap = (s) => ({
      js: s,
      writeToFileAtomicallyEncodingError: (p) => { fs.writeFileSync(p, s); return true; },
      dataUsingEncoding: () => Buffer.from(s, "utf8"),
    });
    const $ = (s) => wrap(String(s));
    $.NSUTF8StringEncoding = 4;
    $.NSString = { stringWithContentsOfFileEncodingError: (p) => (fs.existsSync(p) && fs.statSync(p).isFile() ? { isNil: () => false, js: fs.readFileSync(p, "utf8") } : { isNil: () => true }) };
    $.NSFileHandle = { fileHandleWithStandardOutput: { writeData: (b) => stdout.push(b.toString("utf8")) },
      fileHandleWithStandardError: { writeData: (b) => stderr.push(b.toString("utf8")) } };
    $.NSFileManager = { defaultManager: {
      fileExistsAtPath: (p) => fs.existsSync(p),
      contentsOfDirectoryAtPathError: (p) => (fs.existsSync(p) ? { isNil: () => false, js: fs.readdirSync(p).map((n) => ({ unwrapped: n })) } : { isNil: () => true }),
    } };
    $.NSHomeDirectory = () => ({ js: env.HOME_DIR || "/Users/tester" });
    $.exit = (c) => { throw new Exit(c); };
    const ObjC = { import() {}, unwrap: (o) => o.unwrapped };
    const app = {
      doShellScript(cmd, opts) {
        assert.ok(opts && opts.alteringLineEndings === false && Object.keys(opts).length === 1, "doShellScript options");
        shellCommands.push(cmd);
        if (cmd === "/usr/bin/mktemp -d -t zotero-helper") { const d = path.join(work, "tmp" + ++tmpN + "-" + Date.now()); fs.mkdirSync(d); return fwd(d) + "\n"; }
        const base = env.ZOTERO_DOWN ? "http://127.0.0.1:9" : "http://127.0.0.1:" + port;
        const bashCmd = cmd.split("/usr/bin/security").join("bash " + fwd(fakeSecurity))
          .split("/usr/bin/stat -f '%z %m'").join("stat -c '%s %Y'").split("/sbin/md5 -q ").join("md5sum < ").split("/bin/cat").join("cat")
          .split("/usr/bin/curl").join("curl").split("/usr/bin/sed").join("sed").split("/usr/bin/head").join("head")
          .split("/bin/rm").join("rm").split("/bin/mkdir").join("mkdir").split("/bin/sleep").join("sleep")
          .split("https://api.zotero.org").join(base).split("https://api.openalex.org").join(base + "/openalex")
          .split("https://api.crossref.org").join(base + "/crossref");
        try {
          return execSync(bashCmd, { shell: "bash", encoding: "utf8", env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "ignore"] });
        } catch (e) { throw new Error("shell command failed: " + e.status); }   // like doShellScript: a failing command throws
      },
    };
    const ctx = vm.createContext({ ObjC, $, Application: { currentApplication: () => app } });
    const run = vm.runInContext(fs.readFileSync(path.join(TEMPLATE, "tools", "zotero-mac.js"), "utf8") + "\n;run", ctx);
    try { run([fwd(root), ...args]); } catch (e) { if (e instanceof Exit) exitCode = e.code; else throw e; }
    return { out: stdout.join(""), err: stderr.join(""), code: exitCode };
  }
  return { runMac, shellCommands };
}

// A fresh project folder with the Mac helper's files.
function macProject(dir) {
  fs.mkdirSync(path.join(dir, "tools"), { recursive: true });
  fs.mkdirSync(path.join(dir, "pdfs"), { recursive: true });
  fs.mkdirSync(path.join(dir, "notes"), { recursive: true });
  fs.copyFileSync(path.join(TEMPLATE, "tools", "zotero-core.js"), path.join(dir, "tools", "zotero-core.js"));
  return dir;
}

module.exports = { makeShim, macProject, TEMPLATE, fwd };
