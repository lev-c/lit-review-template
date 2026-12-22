// zotero-mac.js - the Zotero helper on a Mac. Started by ./zotero.sh with macOS's built-in JavaScript for Automation:
//   osascript -l JavaScript tools/zotero-mac.js <project folder> <command> [arguments]
// The logic is in tools/zotero-core.js; this file only connects it to the Mac:
//   * web requests with /usr/bin/curl;
//   * the key is read from the Keychain by /usr/bin/security and handed to curl through a pipe (never on a command
//     line, never printed, never stored in a variable here);
//   * the project's library choice is in zotero.json.
// Nothing else needs to be installed.

ObjC.import("Foundation");
ObjC.import("stdlib");

var SERVICE = "zotero-claude", ACCOUNT = "zotero-api-key";
var app = Application.currentApplication();
app.includeStandardAdditions = true;

function readText(path) {
  var s = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null);
  return s.isNil() ? null : s.js;
}
function writeText(path, text) {
  $(text).writeToFileAtomicallyEncodingError(path, true, $.NSUTF8StringEncoding, null);
}
function writeTo(handle, text) {
  handle.writeData($(text).dataUsingEncoding($.NSUTF8StringEncoding));
}
function quote(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }
function sh(command) { return app.doShellScript(command, { alteringLineEndings: false }); }

var workDir = null, counter = 0;
function tempDir() {
  if (!workDir) workDir = sh("/usr/bin/mktemp -d -t zotero-helper").trim();
  return workDir;
}

function hasKey() {
  try { sh("/usr/bin/security find-generic-password -s " + quote(SERVICE) + " -a " + quote(ACCOUNT) + " >/dev/null 2>&1"); return true; }
  catch (e) { return false; }
}

// One web request. Never throws: status 0 means no connection.
function http(method, url, opt) {
  var dir = tempDir(), n = ++counter;
  var headerFile = dir + "/headers" + n, outFile = dir + "/out" + n;
  var parts = ["/usr/bin/curl", "-sS", "--max-time", "60", "-X", method, "-D", quote(headerFile), "-o", quote(outFile), "-w", quote("%{http_code}")];
  var headers = opt.headers || {};
  Object.keys(headers).forEach(function (k) { parts.push("-H", quote(k + ": " + headers[k])); });
  if (opt.body !== null && opt.body !== undefined) {
    var bodyFile = dir + "/body" + n;
    writeText(bodyFile, opt.body);
    parts.push("--data-binary", quote("@" + bodyFile));
  }
  parts.push(quote(url));
  var command = parts.join(" ");
  if (opt.auth) {
    // The key goes from the Keychain straight into curl's configuration (read from the pipe), so it never
    // appears in a command line or in this script's memory.
    command = "/usr/bin/security find-generic-password -s " + quote(SERVICE) + " -a " + quote(ACCOUNT) + " -w" +
      " | /usr/bin/sed -e 's/[[:space:]]//g' -e 's/.*/header = \"Zotero-API-Key: &\"/' | " + command + " --config -";
  }
  var code;
  try { code = parseInt(sh(command), 10) || 0; } catch (e) { return { status: 0, headers: {}, text: "" }; }
  var headerMap = {};
  var blocks = (readText(headerFile) || "").split(/\r?\n\r?\n/).filter(function (b) { return b.trim(); });
  (blocks.length ? blocks[blocks.length - 1] : "").split(/\r?\n/).forEach(function (line) {
    var i = line.indexOf(":");
    if (i > 0) headerMap[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  });
  return { status: code, headers: headerMap, text: readText(outFile) || "" };
}

function run(argv) {
  var root = argv[0], command = argv[1] || "help", rest = argv.slice(2);
  var stdout = $.NSFileHandle.fileHandleWithStandardOutput, stderr = $.NSFileHandle.fileHandleWithStandardError;
  var exitCode = 0;
  try {
    var source = readText(root + "/tools/zotero-core.js");
    if (source === null) throw new Error("tools/zotero-core.js is missing.");
    var core = eval(source + "\n;ZoteroCore");
    var configPath = root + "/zotero.json";
    var io = {
      http: http,
      out: function (line) { writeTo(stdout, line + "\n"); },
      readConfig: function () { var t = readText(configPath); return t ? JSON.parse(t) : null; },
      writeConfig: function (obj) { writeText(configPath, JSON.stringify(obj, null, 2) + "\n"); },
      hasKey: hasKey,
      cmd: "./zotero.sh",
      setupHint: "Double-click setup-mac.command",
    };
    core.run(io, command, rest);
  } catch (e) {
    writeTo(stderr, (e && e.zotero ? e.message : "Unexpected error: " + (e && e.message ? e.message : e)) + "\n");
    exitCode = 1;
  } finally {
    if (workDir) { try { sh("/bin/rm -rf " + quote(workDir)); } catch (e2) { /* temporary folder; the system clears it */ } }
  }
  $.exit(exitCode);
}
