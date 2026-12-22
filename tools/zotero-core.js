// zotero-core.js - the logic of the Mac Zotero helper. The Windows helper is tools/zotero.ps1: keep the two in step
// (same commands, same messages, same safety rules).
//
// Plain JavaScript with no access to the system: everything that touches the network, the Keychain, files or the
// screen goes through `io`, which tools/zotero-mac.js provides on a Mac (macOS's built-in JavaScript for Automation).
// Users do not need Node.js; the developer tests this file with Node.
//
// io = {
//   http(method, url, { auth, headers, body }) -> { status, headers (lower-case names), text }   status 0 = no connection
//   out(line)                      print a line
//   readConfig() -> object|null    this project's zotero.json
//   writeConfig(object)
//   hasKey() -> boolean            is a key saved (the key itself never passes through this file)
//   cmd, setupHint                 e.g. "./zotero.sh", "Double-click setup-mac.command"
//   apiBase                        optional, for tests
// }

var ZoteroCore = (function () {
  "use strict";

  function ZError(message) { this.message = message; this.zotero = true; }
  ZError.prototype = Object.create(Error.prototype);
  ZError.prototype.name = "ZError";
  function die(message) { throw new ZError(message); }
  function str(v) { return v === undefined || v === null ? "" : String(v); }

  function explainStatus(code) {
    switch (code) {
      case 403: return "Zotero says this key is not allowed to do that (for example no write permission), or this computer blocks api.zotero.org.";
      case 404: return "Zotero cannot find that library for this key. The key may lack permission for this group: edit the key at https://www.zotero.org/settings/keys.";
      case 429: return "Too many requests. Wait a minute and try again.";
      case 409: return "The library changed while working. Try again.";
      case 412: return "The item changed since it was read. Try again.";
      default: return "Unexpected response from Zotero.";
    }
  }

  function getLibrary(io) {
    var cfg = io.readConfig();
    if (cfg && cfg.library) return cfg.library;
    die("No library chosen for this project. " + io.setupHint + ".");
  }

  function requireKey(io) {
    if (!io.hasKey()) die("No Zotero key found. " + io.setupHint + " to enter it (one time).");
  }

  function randomHex(n) {
    var s = "";
    for (var i = 0; i < n; i++) s += Math.floor(Math.random() * 16).toString(16);
    return s;
  }

  // Calls the Zotero API. Returns { status, headers, data }. With raw, returns non-success statuses instead of stopping.
  function zotero(io, method, path, body, extra, raw) {
    requireKey(io);
    var headers = { "Zotero-API-Version": "3" };
    var k;
    for (k in (extra || {})) headers[k] = extra[k];
    if (body !== undefined && body !== null) {
      headers["Content-Type"] = "application/json; charset=utf-8";
      if (method === "POST") headers["Zotero-Write-Token"] = randomHex(32);
    }
    var r = io.http(method, (io.apiBase || "https://api.zotero.org") + path,
      { auth: true, headers: headers, body: body === undefined || body === null ? null : JSON.stringify(body) });
    if (r.status === 0) die("Could not reach api.zotero.org. Check your internet connection (or whether it is blocked here).");
    if (r.status >= 400 && !raw) die("Zotero error " + r.status + ". " + explainStatus(r.status));
    var data = null;
    if (r.text && r.status < 400) data = JSON.parse(r.text);
    return { status: r.status, headers: r.headers || {}, data: data };
  }

  // Fetches every page (100 at a time) of a list endpoint.
  function getAll(io, lib, path) {
    var all = [], start = 0;
    while (true) {
      var sep = path.indexOf("?") >= 0 ? "&" : "?";
      var r = zotero(io, "GET", "/" + lib + path + sep + "limit=100&start=" + start);
      if (r.data) all = all.concat(r.data);
      start += 100;
      var total = parseInt(r.headers["total-results"], 10) || 0;
      if (start >= total) break;
    }
    return all;
  }

  function normDoi(d) {
    return String(d).trim().replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:)/i, "").toLowerCase();
  }

  function libraryDois(io, lib) {
    var map = {};
    getAll(io, lib, "/items/top").forEach(function (i) { if (i.data && i.data.DOI) map[normDoi(i.data.DOI)] = i.key; });
    return map;
  }

  // Command-line pieces: --collection KEY, flags like --yes, and the remaining words.
  function parseArgs(rest) {
    var words = [], collection = null, flags = {};
    for (var i = 0; i < rest.length; i++) {
      if (rest[i] === "--collection") { collection = i + 1 < rest.length ? rest[i + 1] : null; i++; continue; }
      if (rest[i].indexOf("--") === 0) { flags[rest[i]] = true; continue; }
      words.push(rest[i]);
    }
    return { words: words, collection: collection, yes: !!flags["--yes"] };
  }
  function getOpt(rest, name) {
    var i = rest.indexOf(name);
    return i >= 0 && i + 1 < rest.length ? rest[i + 1] : null;
  }

  // ---------------------------------------------------------------- Crossref
  var ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: "\u00a0", ndash: "\u2013", mdash: "\u2014",
    lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201c", rdquo: "\u201d", hellip: "\u2026" };
  function htmlDecode(s) {
    return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, function (all, e) {
      if (e[0] === "#") {
        var code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return isNaN(code) ? all : String.fromCodePoint(code);
      }
      var v = ENTITIES[e.toLowerCase()];
      return v === undefined ? all : v;
    });
  }
  function clean(s) { return htmlDecode(str(s).replace(/<[^>]+>/g, "")).split("\u2010").join("-"); }

  function crossrefItem(io, doi) {
    // Encode each part of the DOI but keep the slashes (DOIs can contain # ? ; < > that break a URL).
    var path = doi.split("/").map(encodeURIComponent).join("/");
    var r = io.http("GET", "https://api.crossref.org/works/" + path, { auth: false, headers: {}, body: null });
    if (r.status !== 200) die("Crossref has no record for DOI " + doi + ". Not adding it.");
    var m = JSON.parse(r.text).message;
    if (!m.title || !m.title.length || !m.title[0]) die("Crossref's record for DOI " + doi + " has no title. Not adding it; add it by hand in Zotero.");
    var creators = [];
    ["author", "editor"].forEach(function (role) {
      (m[role] || []).forEach(function (a) {
        if (a.family) creators.push({ creatorType: role, firstName: str(a.given), lastName: str(a.family) });
        else if (a.name) creators.push({ creatorType: role, name: str(a.name) });
      });
    });
    var parts = m.issued && m.issued["date-parts"];
    var item = {
      title: clean(m.title[0]),
      creators: creators,
      date: str(parts && parts[0] && parts[0][0]),
      DOI: str(m.DOI),
      url: "https://doi.org/" + str(m.DOI),
      pages: str(m.page).split("-").join("\u2013"),
    };
    var cont = m["container-title"] && m["container-title"].length ? clean(m["container-title"][0]) : "";
    switch (m.type) {
      case "journal-article":
        item.itemType = "journalArticle"; item.publicationTitle = cont;
        item.volume = str(m.volume); item.issue = str(m.issue);
        break;
      case "book-chapter":
        item.itemType = "bookSection"; item.bookTitle = cont;
        if (m.publisher) item.publisher = str(m.publisher);
        break;
      case "proceedings-article":
        item.itemType = "conferencePaper"; item.proceedingsTitle = cont;
        break;
      case "posted-content":
        if (m.subtype && m.subtype !== "preprint") die("DOI " + doi + " is posted content of type '" + m.subtype + "', not a preprint. Add it by hand in Zotero.");
        item.itemType = "preprint";
        item.repository = m["group-title"] ? str(m["group-title"]) : (m.institution && m.institution.length ? str(m.institution[0].name) : str(m.publisher));
        delete item.pages;
        break;
      case "book": case "monograph": case "edited-book": case "reference-book":
        item.itemType = "book"; item.publisher = str(m.publisher);
        if (m["publisher-location"]) item.place = str(m["publisher-location"]);
        if (m.ISBN && m.ISBN.length) item.ISBN = str(m.ISBN[0]);
        if (cont) item.series = cont;
        delete item.pages;
        break;
      default:
        die("DOI " + doi + " is a '" + m.type + "'; this tool handles journal articles, book chapters, conference papers, preprints and books. Add it by hand in Zotero.");
    }
    return item;
  }

  // ---------------------------------------------------------------- commands
  function cmdTest(io) {
    var lib = getLibrary(io);
    var r = zotero(io, "GET", "/" + lib + "/items/top?limit=1");
    io.out("OK (HTTP " + r.status + "). Library " + lib + " has " + str(r.headers["total-results"]) + " top-level items.");
  }

  function cmdCollections(io) {
    var lib = getLibrary(io);
    getAll(io, lib, "/collections").forEach(function (c) {
      var sub = c.data.parentCollection ? "  (inside " + c.data.parentCollection + ")" : "";
      io.out(c.key + "  " + c.data.name + "  [" + str(c.meta && c.meta.numItems) + " items]" + sub);
    });
  }

  function cmdList(io, rest) {
    var lib = getLibrary(io);
    var coll = getOpt(rest, "--collection"), tag = getOpt(rest, "--tag");
    var path = coll ? "/collections/" + coll + "/items/top" : "/items/top";
    if (tag) path += "?tag=" + encodeURIComponent(tag);
    getAll(io, lib, path).forEach(function (i) {
      var d = i.data, who = "";
      if (d.creators && d.creators.length) who = d.creators[0].lastName || d.creators[0].name || "";
      var yr = (str(d.date).match(/\d{4}/) || [""])[0];
      var t = str(d.title); if (t.length > 90) t = t.slice(0, 90);
      var tags = d.tags && d.tags.length ? " [" + d.tags.map(function (x) { return x.tag; }).join(", ") + "]" : "";
      io.out(i.key + "  " + who + " (" + yr + ")  " + t + "  " + str(d.DOI) + tags);
    });
  }

  function cmdHas(io, rest) {
    if (!rest.length) die("Usage: has DOI [DOI ...]");
    var have = libraryDois(io, getLibrary(io));
    rest.forEach(function (d) {
      var n = normDoi(d);
      if (have.hasOwnProperty(n)) io.out("IN LIBRARY " + have[n] + "  " + d); else io.out("MISSING      " + d);
    });
  }

  function cmdAddDoi(io, rest) {
    var lib = getLibrary(io);
    var a = parseArgs(rest), coll = a.collection;
    if (!a.words.length) die("Usage: add-doi DOI [DOI ...] [--collection KEY] [--yes]");
    var have = libraryDois(io, lib), plan = [];
    a.words.forEach(function (d) {
      var n = normDoi(d);
      if (have.hasOwnProperty(n)) {
        var hint = coll ? "  (to put it in the collection: file " + have[n] + " --collection " + coll + ")" : "";
        io.out("SKIP (already in library, " + have[n] + "): " + d + hint);
        return;
      }
      var it = crossrefItem(io, n);
      if (coll) it.collections = [coll];
      plan.push(it);
      var au = it.creators.slice(0, 6).map(function (c) { return c.lastName || c.name; }).join(", ");
      var src = [it.publicationTitle, it.bookTitle, it.proceedingsTitle, it.repository, it.publisher].filter(function (x) { return x; })[0] || "";
      var vol = it.volume ? " " + it.volume + (it.issue ? "(" + it.issue + ")" : "") : "";
      var pg = it.pages ? ", " + it.pages : "";
      io.out("PLAN [" + it.itemType + "]: " + au + " (" + it.date + "). " + it.title + ". " + src + vol + pg + ". doi:" + it.DOI);
    });
    if (!plan.length) return;
    if (!a.yes) { io.out(""); io.out("Preview only - nothing was written. Check the records above, then repeat the command with --yes."); return; }
    var r = zotero(io, "POST", "/" + lib + "/items", plan);
    var ok = Object.keys(r.data.successful || {}).length, failed = r.data.failed || {}, bad = Object.keys(failed).length;
    io.out("Written: " + ok + "; failed: " + bad);
    Object.keys(failed).forEach(function (k) { io.out("  failed: " + failed[k].message); });
  }

  // Puts existing items into a collection (never removes them from other collections; makes no copies).
  function cmdFile(io, rest) {
    var a = parseArgs(rest), coll = a.collection;
    if (!coll || !a.words.length) die("Usage: file ITEMKEY [ITEMKEY ...] --collection KEY [--yes]");
    var lib = getLibrary(io);
    var names = {};
    getAll(io, lib, "/collections").forEach(function (c) { names[c.key] = c.data.name; });
    if (!names.hasOwnProperty(coll)) die("No collection with key " + coll + " in this library. Run: collections");
    io.out("Collection " + coll + " : " + names[coll]);
    var plan = [];
    a.words.forEach(function (k) {
      var r = zotero(io, "GET", "/" + lib + "/items/" + k);
      var d = r.data.data;
      if (d.parentItem) { io.out("SKIP " + k + " : a note or attachment, not a top-level item (file its parent item instead)"); return; }
      var current = (d.collections || []).filter(function (x) { return x; });
      var label = current.map(function (c) { return names.hasOwnProperty(c) ? names[c] : c; }).join(", ") || "(unfiled)";
      if (current.indexOf(coll) >= 0) { io.out("ALREADY THERE " + k + " : " + d.title); return; }
      io.out("PLAN " + k + " : " + d.title);
      io.out("     now in: " + label);
      plan.push({ key: k, version: str(r.data.version), collections: current.concat([coll]) });
    });
    if (!plan.length) return;
    if (!a.yes) { io.out(""); io.out("Preview only - nothing was written. Repeat the command with --yes to file these items."); return; }
    plan.forEach(function (p) {
      zotero(io, "PATCH", "/" + lib + "/items/" + p.key, { collections: p.collections }, { "If-Unmodified-Since-Version": p.version });
      io.out("Filed " + p.key);
    });
  }

  // Adds tags (never removes any). Use for read status: read-full, abstract-only, to-pull.
  function cmdTag(io, rest) {
    var lib = getLibrary(io);
    var a = parseArgs(rest);
    if (a.words.length < 2) die("Usage: tag ITEMKEY tag [tag ...] [--yes]");
    var key = a.words[0], wanted = a.words.slice(1);
    var r = zotero(io, "GET", "/" + lib + "/items/" + key);
    var existing = r.data.data.tags || [];
    var names = existing.map(function (t) { return t.tag; });
    var add = wanted.filter(function (t) { return names.indexOf(t) < 0; });
    io.out("Item " + key + " : " + r.data.data.title);
    io.out("  current tags: " + (names.length ? names.join(", ") : "(none)"));
    io.out("  would add:    " + (add.length ? add.join(", ") : "(nothing new)"));
    if (!add.length) return;
    if (!a.yes) { io.out("Preview only - repeat with --yes to apply."); return; }
    // Keep each existing tag exactly as it is (including its type: automatic tags must stay automatic).
    var tags = existing.map(function (t) { var o = { tag: t.tag }; if (t.type !== undefined && t.type !== null) o.type = Number(t.type); return o; })
      .concat(add.map(function (t) { return { tag: t }; }));
    zotero(io, "PATCH", "/" + lib + "/items/" + key, { tags: tags }, { "If-Unmodified-Since-Version": str(r.data.version) });
    io.out("Tags added.");
  }

  function help(io) {
    [
      "Commands (run as  " + io.cmd + " <command>):",
      "  setup                       one time: enter your key (hidden) and choose the library",
      "                              (" + io.setupHint.toLowerCase() + " instead of typing this)",
      "  test                        check the connection (read only)",
      "  collections                 list collections with their keys",
      "  list [--collection KEY] [--tag NAME]",
      "                              list items",
      "  has DOI [DOI ...]           say which DOIs are already in the library",
      "  add-doi DOI [DOI ...] [--collection KEY] [--yes]",
      "                              look each DOI up on Crossref, preview, and add with --yes",
      "                              (journal articles, book chapters, conference papers,",
      "                              preprints, books)",
      "  file ITEMKEY [ITEMKEY ...] --collection KEY [--yes]",
      "                              put items already in the library into a collection",
      "                              (keeps their other collections; makes no copies).",
      "                              Preview unless --yes.",
      "  tag ITEMKEY tag [tag ...] [--yes]",
      "                              add tags such as read-full, abstract-only, to-pull",
      "                              (adds only; never removes). Preview unless --yes.",
      "There is no delete command.",
    ].forEach(function (l) { io.out(l); });
  }

  // ---------------------------------------------------------------- setup (the key is already saved by setup-mac.command)
  function reachableLibraries(io) {
    var r = zotero(io, "GET", "/keys/current", null, null, true);
    if (r.status === 403 || r.status === 404) die("Zotero did not accept this key. Check that it was copied completely, or make a new one at https://www.zotero.org/settings/keys, then run setup again.");
    if (r.status >= 400) die("Zotero error " + r.status + ". " + explainStatus(r.status));
    var info = r.data;
    if (!info || !info.userID) die("That does not look like a valid Zotero key.");
    var uid = info.userID, access = info.access || {}, libs = [];
    if (access.user && access.user.library) libs.push({ path: "users/" + uid, name: "My personal library", write: !!access.user.write });
    var allWrite = false, perGroup = {};
    Object.keys(access.groups || {}).forEach(function (g) {
      if (g === "all") allWrite = !!access.groups[g].write; else perGroup[g] = !!access.groups[g].write;
    });
    var groups = zotero(io, "GET", "/users/" + uid + "/groups").data || [], hidden = 0;
    groups.forEach(function (g) {
      var gid = String(g.id);
      var probe = zotero(io, "GET", "/groups/" + gid + "/items/top?limit=1", null, null, true);
      if (probe.status > 0 && probe.status < 400) {
        libs.push({ path: "groups/" + gid, name: "Group: " + g.data.name, write: perGroup.hasOwnProperty(gid) ? perGroup[gid] : allWrite });
      } else hidden++;
    });
    if (!libs.length) die("This key cannot see any library. Edit the key at https://www.zotero.org/settings/keys and allow library access.");
    return { libs: libs, hidden: hidden };
  }

  function setupLibraries(io) {
    var found = reachableLibraries(io);
    io.out("");
    io.out("Libraries this key can reach:");
    found.libs.forEach(function (l, n) { io.out("  " + (n + 1) + ". " + l.name + "  (" + (l.write ? "read + write" : "read only") + ")"); });
    if (found.hidden) {
      io.out("");
      io.out("  Note: " + found.hidden + " of your groups are NOT reachable with this key. To use them, edit the key at");
      io.out("  https://www.zotero.org/settings/keys and set that group to Read only or Read/Write, then run setup again.");
    }
  }

  function setupChoose(io, pick) {
    var libs = reachableLibraries(io).libs;
    var idx = /^\s*\d+\s*$/.test(str(pick)) ? parseInt(pick, 10) : 0;
    if (idx < 1 || idx > libs.length) die("Please run setup again and type one of the numbers shown.");
    var chosen = libs[idx - 1];
    io.writeConfig({ library: chosen.path, name: chosen.name });
    var r = zotero(io, "GET", "/" + chosen.path + "/items/top?limit=1");
    io.out("");
    io.out("Done. Connected to: " + chosen.name + " - " + str(r.headers["total-results"]) + " items.");
    if (!chosen.write) io.out("This key is read-only, so Claude can look things up but not add items. That is the safe default.");
    io.out("You can now close this window and talk to Claude in VS Code.");
  }

  function run(io, command, rest) {
    switch (command) {
      case "test": return cmdTest(io);
      case "collections": return cmdCollections(io);
      case "list": return cmdList(io, rest);
      case "has": return cmdHas(io, rest);
      case "add-doi": return cmdAddDoi(io, rest);
      case "file": return cmdFile(io, rest);
      case "tag": return cmdTag(io, rest);
      case "setup-libraries": return setupLibraries(io);
      case "setup-choose": return setupChoose(io, rest[0]);
      case "setup": io.out(io.setupHint + " (it asks for the key hidden and saves it in this Mac's Keychain)."); return;
      default: return help(io);
    }
  }

  return { run: run, crossrefItem: crossrefItem, normDoi: normDoi, ZError: ZError };
})();

if (typeof module !== "undefined" && module.exports) module.exports = ZoteroCore;
