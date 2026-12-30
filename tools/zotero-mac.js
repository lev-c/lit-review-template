// zotero-mac.js - the Zotero helper on a Mac. Started by ./zotero.sh with macOS's built-in JavaScript for Automation:
//   osascript -l JavaScript tools/zotero-mac.js <project folder> <command> [arguments]
// The logic is in tools/zotero-core.js; this file only connects it to the Mac:
//   * web requests and downloads with /usr/bin/curl;
//   * the keys are read from the Keychain by /usr/bin/security and handed to curl through a pipe (never on a command
//     line, never printed, never stored in a variable here);
//   * the project's library choice is in zotero.json; files are read and written only inside the project folder
//     (and Zotero's own storage folder is only checked for existence).
// Nothing else needs to be installed.

ObjC.import("Foundation");
ObjC.import("stdlib");

var SERVICE = "zotero-claude";
var KEYS = {   // kind -> Keychain account and the request header that carries the key
  zotero: { account: "zotero-api-key", header: "Zotero-API-Key: " },
  openalex: { account: "openalex-api-key", header: "Authorization: Bearer " },
};
var app = Application.currentApplication();
app.includeStandardAdditions = true;

function readText(path) {
  var s = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null);
  return s.isNil() ? null : s.js.replace(/^\uFEFF/, "");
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

var keyKnown = {};
function hasKey(kind) {
  if (!KEYS[kind]) return false;
  if (!keyKnown.hasOwnProperty(kind)) {
    try { sh("/usr/bin/security find-generic-password -s " + quote(SERVICE) + " -a " + quote(KEYS[kind].account) + " >/dev/null 2>&1"); keyKnown[kind] = true; }
    catch (e) { keyKnown[kind] = false; }
  }
  return keyKnown[kind];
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
  if (opt.auth && KEYS[opt.auth]) {
    // The key goes from the Keychain straight into curl's configuration (read from the pipe), so it never
    // appears in a command line or in this script's memory.
    command = "/usr/bin/security find-generic-password -s " + quote(SERVICE) + " -a " + quote(KEYS[opt.auth].account) + " -w" +
      " | /usr/bin/sed -e 's/[[:space:]]//g' -e 's/.*/header = \"" + KEYS[opt.auth].header + "&\"/' | " + command + " --config -";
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
  function inProject(rel) { return rel.charAt(0) === "/" ? rel : root + "/" + rel; }
  try {
    var source = readText(root + "/tools/zotero-core.js");
    if (source === null) throw new Error("tools/zotero-core.js is missing.");
    var core = eval(source + "\n;ZoteroCore");
    var configPath = root + "/zotero.json";
    var io = {
      http: http,
      // Saves a download into the project; keeps it only if it really is a PDF.
      download: function (url, rel) {
        var dest = inProject(rel), status = 0;
        try {
          sh("/bin/mkdir -p " + quote(dest.replace(/\/[^\/]*$/, "")));
          status = parseInt(sh("/usr/bin/curl -sS -L --max-time 120 -o " + quote(dest) + " -w '%{http_code}' " + quote(url)), 10) || 0;
        } catch (e) { status = 0; }
        var isPdf = false;
        try { isPdf = status > 0 && status < 400 && sh("/usr/bin/head -c 4 " + quote(dest)) === "%PDF"; } catch (e) { isPdf = false; }
        if (!isPdf) { try { sh("/bin/rm -f " + quote(dest)); } catch (e) { /* nothing to remove */ } }
        return { status: status, isPdf: isPdf };
      },
      fileFacts: function (rel) {
        var path = quote(inProject(rel));
        try {
          var sizeTime = sh("/usr/bin/stat -f '%z %m' " + path).trim().split(" ");
          return { size: parseInt(sizeTime[0], 10), mtime: parseInt(sizeTime[1], 10) * 1000,
            md5: sh("/sbin/md5 -q " + path).trim().slice(0, 32), isPdf: sh("/usr/bin/head -c 4 " + path) === "%PDF" };
        } catch (e) { return null; }
      },
      // Sends a file to the storage address Zotero gave for it. The Zotero key is NOT sent (the address carries its own
      // one-time permission).
      sendFile: function (url, contentType, prefix, rel, suffix) {
        var base = tempDir() + "/send" + (++counter), body = quote(base + ".body");
        writeText(base + ".prefix", prefix);
        writeText(base + ".suffix", suffix);
        try {
          sh("/bin/cat " + quote(base + ".prefix") + " " + quote(inProject(rel)) + " " + quote(base + ".suffix") + " > " + body);
          return parseInt(sh("/usr/bin/curl -sS --max-time 600 -X POST -H " + quote("Content-Type: " + contentType) + " -H 'Expect:' --data-binary " +
            quote("@" + base + ".body") + " -o /dev/null -w '%{http_code}' " + quote(url)), 10) || 0;
        } catch (e) { return 0; }
        finally { try { sh("/bin/rm -f " + body); } catch (e2) { /* the temporary folder is removed at the end */ } }
      },
      out: function (line) { writeTo(stdout, line + "\n"); },
      readConfig: function () { var t = readText(configPath); return t ? JSON.parse(t) : null; },
      writeConfig: function (obj) { writeText(configPath, JSON.stringify(obj, null, 2) + "\n"); },
      readFile: function (rel) { return readText(inProject(rel)); },
      writeFile: function (rel, text) { writeText(inProject(rel), text); },
      fileExists: function (path) { return !!$.NSFileManager.defaultManager.fileExistsAtPath(path); },
      listDir: function (rel) {
        var names = $.NSFileManager.defaultManager.contentsOfDirectoryAtPathError(inProject(rel), null);
        return names.isNil() ? [] : names.js.map(function (s) { return ObjC.unwrap(s); });
      },
      home: $.NSHomeDirectory().js,
      hasKey: hasKey,
      sleep: function (seconds) { sh("/bin/sleep " + Math.max(0, Math.floor(seconds))); },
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
