// zotero-core.js - the logic of the Mac Zotero helper. The Windows helper is tools/zotero.ps1: keep the two in step
// (same commands, same messages, same safety rules). dev/test-commands.js runs both and compares their output.
//
// Plain JavaScript with no access to the system: everything that touches the network, the Keychain, files or the
// screen goes through `io`, which tools/zotero-mac.js provides on a Mac (macOS's built-in JavaScript for Automation).
// Users do not need Node.js; the developer tests this file with Node.
//
// io = {
//   http(method, url, { auth, headers, body }) -> { status, headers (lower-case names), text }   status 0 = no connection
//        auth: "zotero" | "openalex" | null  (the layer adds the saved key; the key never passes through this file)
//   download(url, relPath) -> { status, isPdf }   saves a file in the project; removes it again if it is not a PDF
//   fileFacts(relPath) -> { size, md5, mtime, isPdf } | null   mtime: whole seconds, in milliseconds
//   sendFile(url, contentType, prefix, relPath, suffix) -> status   POSTs prefix + file + suffix, WITHOUT any key; 0 = no connection
//   out(line)                       print a line
//   readConfig() / writeConfig(obj) this project's zotero.json
//   readFile(relPath) -> text|null, writeFile(relPath, text)   files in the project folder
//   fileExists(absPath), listDir(relPath) -> [names], home      (home = the user's home folder)
//   hasKey(kind) -> boolean         kind "zotero" or "openalex"
//   sleep(seconds)
//   cmd, setupHint                  e.g. "./zotero.sh", "Double-click setup-mac.command"
//   apiBase, openalexBase, crossrefBase   optional, for tests
// }

var ZoteroCore = (function () {
  "use strict";

  var CACHE = ".zotero-cache.json";
  var STATUS_TAGS = ["read-full", "abstract-only", "to-pull"];
  var KEY_CHARS = "23456789ABCDEFGHIJKLMNPQRSTUVWXYZ";
  var WORK_FIELDS = "id,doi,display_name,publication_year,authorships,primary_location,cited_by_count,open_access,type";

  function ZError(message) { this.message = message; this.zotero = true; }
  ZError.prototype = Object.create(Error.prototype);
  ZError.prototype.name = "ZError";
  function die(message) { throw new ZError(message); }
  function stop(s) { return /[.?!]$/.test(s) ? s : s + "."; }   // ends a sentence without doubling its full stop
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function str(v) { return v === undefined || v === null ? "" : String(v); }
  function ordinal(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  // URL encoding (RFC 3986), the same as the Windows helper.
  function enc(s) { return encodeURIComponent(s).replace(/[!'()*]/g, function (c) { return "%" + c.charCodeAt(0).toString(16).toUpperCase(); }); }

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

  function config(io) { return io.readConfig() || {}; }
  function getLibrary(io) {
    var cfg = io.readConfig();
    if (cfg && cfg.library) return cfg.library;
    die("No library chosen for this project. " + io.setupHint + ".");
  }
  function readOnly(io) { return config(io).write === false; }
  var READ_ONLY_NOTE = "Note: this project's Zotero key can only read, so --yes will not work. Make the change by hand in Zotero, " +
    "or give the key write access at https://www.zotero.org/settings/keys and run setup again.";
  function guardWrite(io) {
    if (readOnly(io)) die("This project's Zotero key can only read, so nothing was changed. Make the change by hand in Zotero, " +
      "or give the key write access at https://www.zotero.org/settings/keys and run setup again.");
  }

  function randomHex(n) {
    var s = "";
    for (var i = 0; i < n; i++) s += Math.floor(Math.random() * 16).toString(16);
    return s;
  }

  // Calls the Zotero API. opts: body, form (already encoded form fields, instead of body), headers, raw (return errors instead of
  // stopping), text (do not parse JSON).
  // Waits and retries (twice) when Zotero says there were too many requests.
  function zotero(io, method, path, opts) {
    opts = opts || {};
    if (!io.hasKey("zotero")) die("No Zotero key found. " + io.setupHint + " to enter it (one time).");
    var headers = { "Zotero-API-Version": "3" }, k;
    for (k in (opts.headers || {})) headers[k] = opts.headers[k];
    var body = opts.body === undefined || opts.body === null ? null : JSON.stringify(opts.body);
    if (body !== null) {
      headers["Content-Type"] = "application/json; charset=utf-8";
      if (opts.create) headers["Zotero-Write-Token"] = randomHex(32);   // creating only (updates carry versions instead)
    } else if (opts.form) {
      body = opts.form;
      headers["Content-Type"] = "application/x-www-form-urlencoded";
    }
    var r;
    for (var attempt = 0; ; attempt++) {
      r = io.http(method, (io.apiBase || "https://api.zotero.org") + path, { auth: "zotero", headers: headers, body: body });
      if (r.status !== 429 || attempt >= 2) break;
      var wait = parseInt((r.headers || {})["retry-after"], 10);
      io.sleep(Math.min(isNaN(wait) ? 5 : wait, 30));
    }
    if (r.status === 0) die("Could not reach api.zotero.org. Check your internet connection (or whether it is blocked here).");
    if (r.status >= 400 && !opts.raw) die("Zotero error " + r.status + ". " + explainStatus(r.status));
    var data = null;
    if (r.text && r.status < 400) data = opts.text ? r.text : JSON.parse(r.text);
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
  // Titles compared without case, accents, punctuation or extra spaces (letters of every script are kept).
  function normTitle(t) {
    return str(t).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  }
  function asciiName(s) { return str(s).normalize("NFKD").replace(/[^A-Za-z]/g, ""); }

  // ---------------------------------------------------------------- local index of the library (.zotero-cache.json)
  // Keeps the fields the commands need. Updated on every use: Zotero says which items changed (format=versions),
  // and only those are downloaded again.
  function slim(i) {
    var d = i.data || {}, c = (d.creators || [])[0];
    return {
      key: i.key, version: i.version, itemType: str(d.itemType), title: str(d.title),
      creator: c ? str(c.lastName || c.name) : "", year: (str(d.date).match(/\d{4}/) || [""])[0], DOI: str(d.DOI),
      collections: (d.collections || []).filter(function (x) { return x; }),
      tags: (d.tags || []).map(function (t) { var o = { tag: t.tag }; if (t.type !== undefined && t.type !== null) o.type = Number(t.type); return o; }),
    };
  }
  function syncCache(io, lib) {
    var text = io.readFile(CACHE), c = null;
    try { c = text ? JSON.parse(text) : null; } catch (e) { c = null; }
    if (!c || c.library !== lib || !c.items) c = { library: lib, items: {} };
    if (!Object.keys(c.items).length) {
      getAll(io, lib, "/items/top").forEach(function (i) { c.items[i.key] = slim(i); });
    } else {
      var v = zotero(io, "GET", "/" + lib + "/items/top?format=versions").data || {};
      Object.keys(c.items).forEach(function (k) { if (!own(v, k)) delete c.items[k]; });
      var changed = Object.keys(v).filter(function (k) { return !c.items[k] || c.items[k].version !== v[k]; });
      for (var i = 0; i < changed.length; i += 50) {
        (zotero(io, "GET", "/" + lib + "/items?itemKey=" + changed.slice(i, i + 50).join(",")).data || [])
          .forEach(function (it) { if (own(v, it.key)) c.items[it.key] = slim(it); });
      }
    }
    io.writeFile(CACHE, JSON.stringify(c));
    return c;
  }
  function cachedItems(c) {
    return Object.keys(c.items).map(function (k) { return c.items[k]; }).sort(function (a, b) {
      return ordinal(a.creator.toLowerCase() + "\u0001" + a.year + "\u0001" + a.title.toLowerCase() + "\u0001" + a.key,
        b.creator.toLowerCase() + "\u0001" + b.year + "\u0001" + b.title.toLowerCase() + "\u0001" + b.key);
    });
  }
  function doiIndex(c) {
    var m = {};
    Object.keys(c.items).forEach(function (k) { if (c.items[k].DOI) m[normDoi(c.items[k].DOI)] = k; });
    return m;
  }
  function titleIndex(c) {
    var m = {};
    Object.keys(c.items).forEach(function (k) { var t = normTitle(c.items[k].title); if (t && !own(m, t)) m[t] = k; });
    return m;
  }
  function itemLabel(it) { return it.creator + " (" + it.year + ")  " + (it.title.length > 70 ? it.title.slice(0, 70) : it.title); }
  function hasTag(it, tag) { return it.tags.some(function (t) { return t.tag === tag; }); }

  // ---------------------------------------------------------------- arguments and collections
  var VALUE_OPTIONS = ["--collection", "--tag", "--parent", "--style", "--format", "--from", "--to", "--type", "--limit", "--sort", "--min", "--since"];
  function parseArgs(rest) {
    var words = [], opts = {}, flags = {};
    for (var i = 0; i < rest.length; i++) {
      if (VALUE_OPTIONS.indexOf(rest[i]) >= 0) { opts[rest[i]] = i + 1 < rest.length ? rest[i + 1] : ""; i++; continue; }
      if (rest[i].indexOf("--") === 0) { flags[rest[i]] = true; continue; }
      words.push(rest[i]);
    }
    var unique = [];
    words.forEach(function (w) { if (unique.indexOf(w) < 0) unique.push(w); });
    return { words: words, unique: unique, opts: opts, flags: flags, yes: !!flags["--yes"] };
  }
  function getCollections(io, lib) { return getAll(io, lib, "/collections"); }
  function collectionNames(cols) { var n = {}; cols.forEach(function (c) { n[c.key] = c.data.name; }); return n; }
  function collectionLabel(names, keys) { return keys.map(function (x) { return own(names, x) ? names[x] : x; }).join(", "); }

  // Reads items by key, 50 per request. Returns key -> item; keys that do not exist are simply absent.
  function validKey(k) { return /^[A-Z0-9]{8}$/.test(k); }
  function fetchItems(io, lib, keys) {
    var found = {}, ok = keys.filter(validKey);
    for (var i = 0; i < ok.length; i += 50) {
      (zotero(io, "GET", "/" + lib + "/items?itemKey=" + ok.slice(i, i + 50).join(",")).data || []).forEach(function (it) { found[it.key] = it; });
    }
    return found;
  }
  // Changes up to 50 objects per request. Each object has its key, its version and only the fields to change (Zotero leaves the
  // others as they are). An object changed by someone else since it was read is refused by Zotero and reported here.
  function batchWrite(io, lib, kind, objects, doneText) {
    for (var i = 0; i < objects.length; i += 50) {
      var batch = objects.slice(i, i + 50);
      var r = zotero(io, "POST", "/" + lib + "/" + kind, { body: batch });
      var failed = (r.data && r.data.failed) || {};
      batch.forEach(function (o, j) {
        var f = own(failed, String(j)) ? failed[String(j)] : null;
        if (f) io.out("FAILED " + o.key + " : " + str(f.message) + (Number(f.code) === 412 ? " (it changed in the meantime; run the command again)" : ""));
        else io.out(doneText(o));
      });
    }
  }
  // Accepts a collection key or its exact name (any case).
  function resolveCollection(cols, value) {
    var byKey = cols.filter(function (c) { return c.key === value; });
    if (byKey.length) return byKey[0];
    var byName = cols.filter(function (c) { return str(c.data.name).toLowerCase() === str(value).toLowerCase(); });
    if (byName.length === 1) return byName[0];
    if (byName.length > 1) die("Several collections are named \"" + value + "\": " + byName.map(function (c) { return c.key; }).join(", ") + ". Use the key.");
    // Then without case, accents, punctuation or spacing: "Hope's  politics" finds the name with a curly apostrophe, "R D" finds "R&D".
    var loose = normTitle(value), near = loose ? cols.filter(function (c) { return normTitle(c.data.name) === loose; }) : [];
    if (near.length === 1) return near[0];
    if (near.length > 1) die("Several collections match \"" + value + "\": " + near.map(function (c) { return c.key + " (" + str(c.data.name) + ")"; }).join(", ") + ". Use the key.");
    die("No collection with the key or name \"" + value + "\" in this library. Run: collections");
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
    var path = doi.split("/").map(enc).join("/");
    var r = io.http("GET", (io.crossrefBase || "https://api.crossref.org") + "/works/" + path, { auth: null, headers: {}, body: null });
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

  // ---------------------------------------------------------------- OpenAlex (search, citations, open-access copies)
  var OA_BUDGET = "OpenAlex's free daily allowance is used up (without a key it is shared by everyone on this network). " +
    "Get a free OpenAlex key at https://openalex.org/settings/api and add it by running setup again, or try again tomorrow.";
  // soft: a failure is returned as { error } instead of stopping the command.
  function openalex(io, path, allow404, soft) {
    var r = io.http("GET", (io.openalexBase || "https://api.openalex.org") + path,
      { auth: io.hasKey("openalex") ? "openalex" : null, headers: {}, body: null });
    var msg = "";
    if (r.status === 0) msg = "Could not reach api.openalex.org. Check your internet connection (or whether it is blocked here).";
    else if (r.status === 429) msg = OA_BUDGET;
    else if (r.status === 404 && allow404) return null;
    else if (r.status >= 400) msg = "OpenAlex error " + r.status + ".";
    if (msg) { if (soft) return { error: msg, data: null, headers: {} }; die(msg); }
    return { error: "", data: JSON.parse(r.text), headers: r.headers || {} };
  }
  // Looks works up by DOI (normalised): 50 per request; a DOI with , or | (which cannot go in a filter) on its own.
  function worksForDois(io, dois, fields, soft) {
    var want = {}, found = {}, last = null, i;
    dois.forEach(function (d) { want[d] = true; });
    var batchable = dois.filter(function (d) { return !/[,|]/.test(d); });
    for (i = 0; i < batchable.length; i += 50) {
      last = openalex(io, "/works?filter=doi:" + batchable.slice(i, i + 50).map(enc).join("%7C") + "&per_page=100&select=" + fields, false, soft);
      if (last.error) return { found: found, last: null, error: last.error };
      (last.data.results || []).forEach(function (w) { var d = workDoi(w); if (d && own(want, d) && !own(found, d)) found[d] = w; });
    }
    var singles = dois.filter(function (d) { return /[,|]/.test(d); });
    for (i = 0; i < singles.length; i++) {
      var r = openalex(io, "/works/doi:" + enc(singles[i]) + "?select=" + fields, true, soft);
      if (r && r.error) return { found: found, last: null, error: r.error };
      if (r) found[singles[i]] = r.data;
    }
    return { found: found, last: last, error: "" };
  }
  // The items to work on: those in --collection (in list order), then the keys given (unknown keys reported).
  function itemKeysFor(io, lib, c, a) {
    var keys = [];
    if (a.opts["--collection"]) {
      var coll = resolveCollection(getCollections(io, lib), a.opts["--collection"]);
      a.collectionName = str(coll.data.name);
      cachedItems(c).forEach(function (it) {
        if (it.itemType !== "note" && it.itemType !== "attachment" && it.collections.indexOf(coll.key) >= 0) keys.push(it.key);
      });
    }
    a.unique.forEach(function (k) {
      if (keys.indexOf(k) >= 0) return;
      if (own(c.items, k)) keys.push(k); else io.out("NOT FOUND " + k + " : no item with this key in the library");
    });
    return keys;
  }
  // Which of these items OpenAlex marks as retracted.
  function retractionCheck(io, c, keys, soft) {
    var byDoi = {}, dois = [], noDoi = [];
    keys.forEach(function (k) {
      var d = normDoi(c.items[k].DOI);
      if (!d) noDoi.push(k);
      else if (!own(byDoi, d)) { byDoi[d] = k; dois.push(d); }
    });
    var lk = worksForDois(io, dois, "id,doi,is_retracted", soft);
    if (lk.error) return { error: lk.error };
    var checked = [], notFound = [], retracted = [];
    dois.forEach(function (d) {
      if (!own(lk.found, d)) { notFound.push(byDoi[d]); return; }
      checked.push(byDoi[d]);
      if (lk.found[d].is_retracted === true) retracted.push(byDoi[d]);
    });
    return { error: "", checked: checked, noDoi: noDoi, notFound: notFound, retracted: retracted, last: lk.last };
  }
  function retractedLine(c, k) { return "RETRACTED          " + k + "  " + itemLabel(c.items[k]) + "  " + doiLink(normDoi(c.items[k].DOI)); }

  // Every OpenAlex search is added to notes/searches.md (a file only the helper writes), for the review's search record.
  var SEARCH_LOG = "notes/searches.md";
  var SEARCH_LOG_HEAD = ["# Searches", "",
    "Every OpenAlex search run through the Zotero helper, added automatically (newest last). Do not edit the rows; record notes, and searches in other databases, in search_log.md.",
    "", "| Date | Source | Query (as sent) | Filters | Results | Shown |", "|---|---|---|---|---|---|", ""].join("\n");
  function logSearch(io, cells) {
    var now = new Date(), p = function (x) { return (x < 10 ? "0" : "") + x; };
    var when = now.getFullYear() + "-" + p(now.getMonth() + 1) + "-" + p(now.getDate()) + " " + p(now.getHours()) + ":" + p(now.getMinutes());
    var row = "| " + [when].concat(cells).map(function (x) { return str(x).replace(/\|/g, "\\|").replace(/\s+/g, " ").trim(); }).join(" | ") + " |";
    var text = io.readFile(SEARCH_LOG);
    if (text === null || !text.trim()) text = SEARCH_LOG_HEAD;
    else if (!/\n$/.test(text)) text += "\n";
    try { io.writeFile(SEARCH_LOG, text + row + "\n"); } catch (e) { /* no notes folder: not recorded */ }
  }
  function shortId(id) { return str(id).replace(/^https:\/\/openalex\.org\//, ""); }
  function workDoi(w) { return w.doi ? normDoi(w.doi) : ""; }
  function lastName(n) { var p = str(n).trim().split(/\s+/); return p[p.length - 1]; }
  function formatWork(w, n, dois) {
    var names = (w.authorships || []).map(function (a) { return lastName(a.author && a.author.display_name); });
    var authors = names.length > 3 ? names.slice(0, 3).join(", ") + " et al." : names.join(", ");
    var venue = w.primary_location && w.primary_location.source ? str(w.primary_location.source.display_name) : "";
    var oa = w.open_access && w.open_access.is_oa ? ", open access" : "";
    var doi = workDoi(w), id = doi ? "doi:" + doi : "openalex:" + shortId(w.id);
    var inLib = doi && own(dois, doi) ? "  [IN LIBRARY " + dois[doi] + "]" : "";
    return n + ". " + (authors || "(no author)") + " (" + str(w.publication_year) + "). " + stop(clean(w.display_name)) +
      (venue ? " " + venue + "." : "") + " " + str(w.type) + ", cited " + str(w.cited_by_count) + oa + ". " + id + inLib;
  }
  function searchesLeft(h) {
    var left = parseInt(h["x-ratelimit-remaining"], 10);
    return isNaN(left) ? "" : " (OpenAlex searches left today: about " + Math.floor(left / 10) + ")";
  }
  function getLimit(a, dflt, max) {
    if (a.opts["--limit"] === undefined) return dflt;
    var n = /^\d+$/.test(a.opts["--limit"]) ? parseInt(a.opts["--limit"], 10) : 0;
    if (n < 1 || n > max) die("--limit must be a number from 1 to " + max + ".");
    return n;
  }
  function libraryDoisIfAvailable(io) {
    var cfg = io.readConfig();
    if (!cfg || !cfg.library || !io.hasKey("zotero")) return {};
    return doiIndex(syncCache(io, cfg.library));
  }
  function workByDoi(io, doi, fields) {
    var w = openalex(io, "/works/doi:" + enc(normDoi(doi)) + "?select=" + fields, true);
    if (!w) die("OpenAlex has no record for DOI " + normDoi(doi) + ".");
    return w.data;
  }

  // ---------------------------------------------------------------- commands
  function cmdTest(io) {
    var lib = getLibrary(io);
    var r = zotero(io, "GET", "/" + lib + "/items/top?limit=1");
    io.out("OK (HTTP " + r.status + "). Library " + lib + " has " + str(r.headers["total-results"]) + " top-level items.");
  }

  function cmdCollections(io) {
    var lib = getLibrary(io);
    getCollections(io, lib).forEach(function (c) {
      var sub = c.data.parentCollection ? "  (inside " + c.data.parentCollection + ")" : "";
      io.out(c.key + "  " + c.data.name + "  [" + str(c.meta && c.meta.numItems) + " items]" + sub);
    });
  }

  function cmdList(io, rest) {
    var lib = getLibrary(io), a = parseArgs(rest);
    var coll = a.opts["--collection"] ? resolveCollection(getCollections(io, lib), a.opts["--collection"]).key : null;
    var tag = a.opts["--tag"] || null;
    cachedItems(syncCache(io, lib)).forEach(function (it) {
      if (coll && it.collections.indexOf(coll) < 0) return;
      if (tag && !hasTag(it, tag)) return;
      var t = it.title.length > 90 ? it.title.slice(0, 90) : it.title;
      var tags = it.tags.length ? " [" + it.tags.map(function (x) { return x.tag; }).join(", ") + "]" : "";
      io.out(it.key + "  " + it.creator + " (" + it.year + ")  " + t + "  " + it.DOI + tags);
    });
  }

  // DOIs and titles (for items without a DOI).
  function cmdHas(io, rest) {
    if (!rest.length) die("Usage: has DOI-or-title [DOI-or-title ...]");
    var c = syncCache(io, getLibrary(io)), dois = doiIndex(c), titles = titleIndex(c);
    rest.forEach(function (q) {
      var n = normDoi(q);
      if (/^10\.\S+\/\S+$/.test(n)) {
        io.out(own(dois, n) ? "IN LIBRARY " + dois[n] + "  " + q : "MISSING      " + q);
        return;
      }
      var t = normTitle(q);
      if (t && own(titles, t)) { io.out("IN LIBRARY " + titles[t] + "  " + q); return; }
      if (t.length >= 20) {
        var similar = cachedItems(c).filter(function (it) {
          var x = normTitle(it.title);
          return x.length >= 20 && (x.indexOf(t) >= 0 || t.indexOf(x) >= 0);
        })[0];
        if (similar) { io.out("SIMILAR    " + similar.key + "  " + q + "  (library: " + similar.title + ")"); return; }
      }
      io.out("MISSING      " + q);
    });
  }

  function cmdAddDoi(io, rest) {
    var lib = getLibrary(io), a = parseArgs(rest);
    if (!a.words.length) die("Usage: add-doi DOI [DOI ...] [--collection KEY-or-name] [--yes]");
    var coll = a.opts["--collection"] ? resolveCollection(getCollections(io, lib), a.opts["--collection"]).key : null;
    var c = syncCache(io, lib), dois = doiIndex(c), titles = titleIndex(c), plan = [];
    a.words.forEach(function (d) {
      var n = normDoi(d);
      var hint = function (k) { return coll ? "  (to put it in the collection: file " + k + " --collection " + coll + ")" : ""; };
      if (own(dois, n)) { io.out("SKIP (already in library, " + dois[n] + "): " + d + hint(dois[n])); return; }
      var it = crossrefItem(io, n);
      var same = own(titles, normTitle(it.title)) ? titles[normTitle(it.title)] : null;
      if (same) { io.out("SKIP (same title already in library, " + same + "): " + d + hint(same)); return; }
      if (coll) it.collections = [coll];
      plan.push(it);
      var au = it.creators.slice(0, 6).map(function (x) { return x.lastName || x.name; }).join(", ");
      var src = [it.publicationTitle, it.bookTitle, it.proceedingsTitle, it.repository, it.publisher].filter(function (x) { return x; })[0] || "";
      var vol = it.volume ? " " + it.volume + (it.issue ? "(" + it.issue + ")" : "") : "";
      var pg = it.pages ? ", " + it.pages : "";
      io.out("PLAN [" + it.itemType + "]: " + au + " (" + it.date + "). " + stop(it.title) + " " + src + vol + pg + ". doi:" + it.DOI);
    });
    if (!plan.length) return;
    if (!a.yes) {
      io.out("");
      if (readOnly(io)) {
        io.out("Note: this project's Zotero key can only read, so --yes will not work. To add these yourself: in Zotero, click the");
        io.out("magic wand (Add Item by Identifier) and paste: " + plan.map(function (p) { return p.DOI; }).join(" "));
        return;
      }
      io.out("Preview only - nothing was written. Check the records above, then repeat the command with --yes.");
      return;
    }
    if (readOnly(io)) die("This project's Zotero key can only read, so nothing was added. To add these yourself: in Zotero, click the magic wand " +
      "(Add Item by Identifier) and paste: " + plan.map(function (p) { return p.DOI; }).join(" "));
    var r = zotero(io, "POST", "/" + lib + "/items", { body: plan, create: true });
    var ok = Object.keys(r.data.successful || {}).length, failed = r.data.failed || {}, bad = Object.keys(failed).length;
    io.out("Written: " + ok + "; failed: " + bad);
    Object.keys(failed).forEach(function (k) { io.out("  failed: " + failed[k].message); });
  }

  // The web pages in a file: a line with the address, then indented "field: value" lines. Lines starting with # are comments.
  function readWebFile(io, file) {
    var text = io.readFile(file), pages = [], cur = null;
    if (text === null) die("No file " + file + " in this project.");
    text.split(/\r?\n/).forEach(function (line, n) {
      if (!line.trim() || line.charAt(0) === "#") return;
      var u = /^(https?:\/\/\S+)\s*$/.exec(line), f = /^\s+([a-z]+):\s*(\S.*)$/.exec(line);
      if (u) { cur = { url: u[1], sets: [] }; pages.push(cur); }
      else if (f && cur) cur.sets.push({ field: f[1], value: f[2].trim() });
      else die("Line " + (n + 1) + " of " + file + " is not a web address or an indented \"field: value\". Nothing was added.");
    });
    return pages;
  }
  // Web addresses compared without http(s), www, a # part, a final slash or case.
  function normUrl(u) { return str(u).trim().replace(/#.*$/, "").replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "").toLowerCase(); }
  // Adds web pages and blog posts from the details given. The page itself is never opened: the details must come from the page.
  function cmdAddWeb(io, rest) {
    var USAGE = "Usage: add-web URL title=TITLE accessed=YYYY-MM-DD [author=\"Last, First\"] [org=NAME] [site=NAME] [date=DATE] [type=webpage|blogPost] [--collection KEY-or-name] [--yes]   or: add-web FILE [--collection KEY-or-name] [--yes]";
    var a = parseArgs(rest), pages;
    if (!a.words.length) die(USAGE);
    if (/^https?:\/\/\S+$/.test(a.words[0])) {
      if (a.words.length < 2) die(USAGE);
      pages = [{ url: a.words[0], sets: a.words.slice(1).map(function (w) {
        var m = /^([a-z]+)=\s*(\S[\s\S]*)$/.exec(w);
        if (!m) die(USAGE);
        return { field: m[1], value: m[2].trim() };
      }) }];
    } else pages = readWebFile(io, a.words[0]);
    if (pages.length > 50) die("Add at most 50 web pages at a time. Nothing was added.");
    var lib = getLibrary(io), coll = a.opts["--collection"] ? resolveCollection(getCollections(io, lib), a.opts["--collection"]) : null;
    var have = {}, plan = [];
    getAll(io, lib, "/items/top?itemType=webpage%20%7C%7C%20blogPost").forEach(function (i) { if (i.data.url) have[normUrl(i.data.url)] = i.key; });
    pages.forEach(function (p) {
      var u = normUrl(p.url);
      if (own(have, u)) {
        if (!have[u]) { io.out("SKIP (listed twice): " + p.url); return; }
        io.out("SKIP (already in library, " + have[u] + "): " + p.url + (coll ? "  (to put it in the collection: file " + have[u] + " --collection " + coll.key + ")" : ""));
        return;
      }
      var v = { type: "webpage", title: "", site: "", date: "", accessed: "" }, creators = [], problems = [];
      p.sets.forEach(function (s) {
        if (s.field === "org") creators.push({ creatorType: "author", name: s.value });
        else if (s.field === "author") {
          var m = /^([^,]+),\s*(\S.*)$/.exec(s.value);
          if (m) creators.push({ creatorType: "author", firstName: m[2].trim(), lastName: m[1].trim() });
          else problems.push("author must be written \"Last, First\" (for an organization, use org)");
        } else if (own(v, s.field)) v[s.field] = s.value;
        else problems.push("unknown field " + s.field);
      });
      if (!v.title) problems.push("no title");
      if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v.accessed)) problems.push("accessed must be the date the page was read, as YYYY-MM-DD");
      if (v.type !== "webpage" && v.type !== "blogPost") problems.push("type must be webpage or blogPost");
      if (problems.length) { io.out("CANNOT ADD " + p.url + " : " + problems.join("; ")); return; }
      have[u] = "";
      var o = { itemType: v.type, title: v.title, creators: creators };
      if (v.site) o[v.type === "blogPost" ? "blogTitle" : "websiteTitle"] = v.site;
      if (v.date) o.date = v.date;
      o.url = p.url; o.accessDate = v.accessed;
      if (coll) o.collections = [coll.key];
      plan.push(o);
      var au = creators.map(function (c) { return own(c, "name") ? c.name : c.lastName + ", " + c.firstName; }).join("; ");
      io.out("PLAN [" + v.type + "]: " + (au || "(no author)") + " (" + (v.date || "no date") + "). " + stop(v.title) + (v.site ? " " + stop(v.site) : "") + " " + p.url + " (accessed " + v.accessed + ")");
    });
    if (!plan.length) return;
    if (coll) io.out("Collection: " + coll.data.name);
    if (!a.yes) { io.out(""); io.out(readOnly(io) ? READ_ONLY_NOTE : "Preview only - nothing was written. Repeat the command with --yes to add these " + plan.length + " items."); return; }
    guardWrite(io);
    var r = zotero(io, "POST", "/" + lib + "/items", { body: plan, create: true }), good = r.data.successful || {}, failed = r.data.failed || {};
    plan.forEach(function (o, j) {
      if (own(good, String(j))) io.out("ADDED " + good[String(j)].key + " : " + o.title);
      else io.out("FAILED " + o.url + " : " + (own(failed, String(j)) ? str(failed[String(j)].message) : "no answer from Zotero for this item"));
    });
  }

  // Puts existing items into a collection (never removes them from other collections; makes no copies).
  function cmdFile(io, rest) {
    var a = parseArgs(rest);
    if (!a.opts["--collection"] || !a.words.length) die("Usage: file ITEMKEY [ITEMKEY ...] --collection KEY-or-name [--yes]");
    var lib = getLibrary(io), cols = getCollections(io, lib), coll = resolveCollection(cols, a.opts["--collection"]).key, names = collectionNames(cols);
    io.out("Collection " + coll + " : " + names[coll]);
    var items = fetchItems(io, lib, a.unique), plan = [];
    a.unique.forEach(function (k) {
      if (!own(items, k)) { io.out("NOT FOUND " + k + " : no item with this key in the library"); return; }
      var d = items[k].data;
      if (d.parentItem) { io.out("SKIP " + k + " : a note or attachment, not a top-level item (file its parent item instead)"); return; }
      var current = (d.collections || []).filter(function (x) { return x; });
      if (current.indexOf(coll) >= 0) { io.out("ALREADY THERE " + k + " : " + d.title); return; }
      io.out("PLAN " + k + " : " + d.title);
      io.out("     now in: " + (collectionLabel(names, current) || "(unfiled)"));
      plan.push({ key: k, version: items[k].version, collections: current.concat([coll]) });
    });
    if (!plan.length) return;
    if (!a.yes) { io.out(""); io.out(readOnly(io) ? READ_ONLY_NOTE : "Preview only - nothing was written. Repeat the command with --yes to file these items."); return; }
    guardWrite(io);
    batchWrite(io, lib, "items", plan, function (p) { return "Filed " + p.key; });
  }

  // Takes items out of one collection. They stay in the library and in their other collections.
  function cmdUnfile(io, rest) {
    var a = parseArgs(rest);
    if (!a.opts["--collection"] || !a.words.length) die("Usage: unfile ITEMKEY [ITEMKEY ...] --collection KEY-or-name [--yes]");
    var lib = getLibrary(io), cols = getCollections(io, lib), coll = resolveCollection(cols, a.opts["--collection"]).key, names = collectionNames(cols);
    io.out("Collection " + coll + " : " + names[coll]);
    var items = fetchItems(io, lib, a.unique), plan = [];
    a.unique.forEach(function (k) {
      if (!own(items, k)) { io.out("NOT FOUND " + k + " : no item with this key in the library"); return; }
      var d = items[k].data;
      if (d.parentItem) { io.out("SKIP " + k + " : a note or attachment, not a top-level item (unfile its parent item instead)"); return; }
      var current = (d.collections || []).filter(function (x) { return x; });
      if (current.indexOf(coll) < 0) { io.out("NOT THERE " + k + " : " + d.title); return; }
      var remaining = current.filter(function (x) { return x !== coll; });
      io.out("PLAN " + k + " : " + d.title);
      io.out("     stays in: " + (collectionLabel(names, remaining) || "(no collection: it stays in the library, under Unfiled Items)"));
      plan.push({ key: k, version: items[k].version, collections: remaining });
    });
    if (!plan.length) return;
    if (!a.yes) { io.out(""); io.out(readOnly(io) ? READ_ONLY_NOTE : "Preview only - nothing was written. Repeat the command with --yes to take these items out of the collection."); return; }
    guardWrite(io);
    batchWrite(io, lib, "items", plan, function (p) { return "Unfiled " + p.key; });
  }

  // Moves items from one collection to another (their other collections stay).
  function cmdMove(io, rest) {
    var a = parseArgs(rest);
    if (!a.opts["--from"] || !a.opts["--to"] || !a.words.length) die("Usage: move ITEMKEY [ITEMKEY ...] --from KEY-or-name --to KEY-or-name [--yes]");
    var lib = getLibrary(io), cols = getCollections(io, lib), names = collectionNames(cols);
    var from = resolveCollection(cols, a.opts["--from"]).key, to = resolveCollection(cols, a.opts["--to"]).key;
    if (from === to) die("--from and --to are the same collection.");
    io.out("From " + from + " : " + names[from] + "   To " + to + " : " + names[to]);
    var items = fetchItems(io, lib, a.unique), plan = [];
    a.unique.forEach(function (k) {
      if (!own(items, k)) { io.out("NOT FOUND " + k + " : no item with this key in the library"); return; }
      var d = items[k].data;
      if (d.parentItem) { io.out("SKIP " + k + " : a note or attachment, not a top-level item (move its parent item instead)"); return; }
      var current = (d.collections || []).filter(function (x) { return x; });
      if (current.indexOf(from) < 0) { io.out("NOT IN " + names[from] + " " + k + " : " + d.title + "  (to add it: file " + k + " --collection " + to + ")"); return; }
      var after = current.filter(function (x) { return x !== from; });
      if (after.indexOf(to) < 0) after.push(to);
      io.out("PLAN " + k + " : " + d.title);
      io.out("     " + collectionLabel(names, current) + "  ->  " + collectionLabel(names, after));
      plan.push({ key: k, version: items[k].version, collections: after });
    });
    if (!plan.length) return;
    if (!a.yes) { io.out(""); io.out(readOnly(io) ? READ_ONLY_NOTE : "Preview only - nothing was written. Repeat the command with --yes to move these items."); return; }
    guardWrite(io);
    batchWrite(io, lib, "items", plan, function (p) { return "Moved " + p.key; });
  }

  // Adds tags (never removes any).
  function cmdTag(io, rest) {
    var lib = getLibrary(io), a = parseArgs(rest);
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
    if (!a.yes) { io.out(readOnly(io) ? READ_ONLY_NOTE : "Preview only - repeat with --yes to apply."); return; }
    guardWrite(io);
    zotero(io, "PATCH", "/" + lib + "/items/" + key, { body: { tags: keepTags(existing).concat(add.map(function (t) { return { tag: t }; })) },
      headers: { "If-Unmodified-Since-Version": str(r.data.version) } });
    io.out("Tags added.");
  }
  // Each existing tag exactly as it is (including its type: automatic tags must stay automatic).
  function keepTags(tags) {
    return tags.map(function (t) { var o = { tag: t.tag }; if (t.type !== undefined && t.type !== null) o.type = Number(t.type); return o; });
  }

  // Sets the reading status: one of the three status tags replaces the others; every other tag stays.
  function cmdStatus(io, rest) {
    var a = parseArgs(rest), status = a.words[0], keys = a.words.slice(1);
    if (STATUS_TAGS.indexOf(status) < 0 || !keys.length) die("Usage: status read-full|abstract-only|to-pull ITEMKEY [ITEMKEY ...] [--yes]");
    var lib = getLibrary(io), plan = [], unique = parseArgs(keys).unique, items = fetchItems(io, lib, unique);
    unique.forEach(function (k) {
      if (!own(items, k)) { io.out("NOT FOUND " + k + " : no item with this key in the library"); return; }
      var d = items[k].data, tags = d.tags || [];
      var current = tags.map(function (t) { return t.tag; }).filter(function (t) { return STATUS_TAGS.indexOf(t) >= 0; });
      if (current.length === 1 && current[0] === status) { io.out("ALREADY " + status + " " + k + " : " + d.title); return; }
      io.out("PLAN " + k + " : " + d.title);
      io.out("     status: " + (current.length ? current.join(", ") : "(none)") + " -> " + status);
      var others = keepTags(tags.filter(function (t) { return STATUS_TAGS.indexOf(t.tag) < 0; }));
      plan.push({ key: k, version: items[k].version, tags: others.concat([{ tag: status }]) });
    });
    if (!plan.length) return;
    if (!a.yes) { io.out(""); io.out(readOnly(io) ? READ_ONLY_NOTE : "Preview only - nothing was written. Repeat the command with --yes to apply."); return; }
    guardWrite(io);
    batchWrite(io, lib, "items", plan, function (p) { return "Set " + p.key + " to " + status; });
  }

  function collectionPlace(names, parentKey) { return parentKey ? "inside " + names[parentKey] : "top level"; }
  function siblingClash(cols, self, parentKey, name) {
    return cols.filter(function (c) {
      return c.key !== self && (c.data.parentCollection || false) === parentKey && str(c.data.name).toLowerCase() === name.toLowerCase();
    })[0];
  }

  // Renames a collection.
  function cmdRenameCollection(io, rest) {
    var a = parseArgs(rest), name = a.words.slice(1).join(" ").trim();
    if (a.words.length < 2 || !name) die("Usage: rename-collection KEY-or-name NEW NAME [--yes]");
    var lib = getLibrary(io), cols = getCollections(io, lib), c = resolveCollection(cols, a.words[0]);
    if (c.data.name === name) { io.out("ALREADY named \"" + name + "\": " + c.key); return; }
    var clash = siblingClash(cols, c.key, c.data.parentCollection || false, name);
    if (clash) die("A collection named \"" + clash.data.name + "\" already exists there (" + clash.key + ").");
    io.out("PLAN rename " + c.key + " : " + c.data.name + " -> " + name);
    if (!a.yes) { io.out(readOnly(io) ? READ_ONLY_NOTE : "Preview only - nothing was written. Repeat the command with --yes to rename it."); return; }
    guardWrite(io);
    batchWrite(io, lib, "collections", [{ key: c.key, version: c.version, name: name }], function () { return "Renamed " + c.key; });
  }

  // Moves a collection inside another one, or to the top level (with everything in it).
  function cmdMoveCollection(io, rest) {
    var a = parseArgs(rest), top = !!a.flags["--top"];
    if (!a.words.length || top === !!a.opts["--parent"]) die("Usage: move-collection KEY-or-name --parent KEY-or-name | --top [--yes]");
    var lib = getLibrary(io), cols = getCollections(io, lib), names = collectionNames(cols), c = resolveCollection(cols, a.words.join(" "));
    var target = top ? false : resolveCollection(cols, a.opts["--parent"]).key;
    if (target) {
      var p = target, steps = 0, byKey = {};
      cols.forEach(function (x) { byKey[x.key] = x; });
      while (p && steps++ < 1000) {
        if (p === c.key) die("A collection cannot go inside itself or one of its own sub-collections.");
        p = own(byKey, p) ? byKey[p].data.parentCollection || false : false;
      }
    }
    var current = c.data.parentCollection || false;
    if (current === target) { io.out("ALREADY there: " + c.key + " : " + c.data.name + " (" + collectionPlace(names, target) + ")"); return; }
    var clash = siblingClash(cols, c.key, target, str(c.data.name));
    if (clash) die("A collection named \"" + clash.data.name + "\" already exists there (" + clash.key + ").");
    io.out("PLAN move collection " + c.key + " : " + c.data.name + "  (" + collectionPlace(names, current) + " -> " + collectionPlace(names, target) + ")");
    if (!a.yes) { io.out(readOnly(io) ? READ_ONLY_NOTE : "Preview only - nothing was written. Repeat the command with --yes to move it."); return; }
    guardWrite(io);
    batchWrite(io, lib, "collections", [{ key: c.key, version: c.version, parentCollection: target }], function () { return "Moved collection " + c.key; });
  }

  // Full details of items, with their abstracts (for sorting and screening).
  function cmdDetails(io, rest) {
    var a = parseArgs(rest);
    if (!a.words.length && !a.opts["--collection"]) die("Usage: details ITEMKEY [ITEMKEY ...] | --collection KEY-or-name");
    var lib = getLibrary(io), cols = getCollections(io, lib), names = collectionNames(cols), keys = a.unique.slice();
    if (a.opts["--collection"]) {
      var coll = resolveCollection(cols, a.opts["--collection"]).key;
      cachedItems(syncCache(io, lib)).forEach(function (it) {
        if (it.itemType !== "note" && it.itemType !== "attachment" && it.collections.indexOf(coll) >= 0 && keys.indexOf(it.key) < 0) keys.push(it.key);
      });
    }
    var items = fetchItems(io, lib, keys);
    keys.forEach(function (k, n) {
      if (n) io.out("");
      if (!own(items, k)) { io.out("NOT FOUND " + k + " : no item with this key in the library"); return; }
      var d = items[k].data, cr = (d.creators || []).map(function (c) { return str(c.lastName || c.name); });
      var who = cr.length ? (cr.length > 3 ? cr.slice(0, 3).join(", ") + " et al." : cr.join(", ")) : "(no author)";
      var year = (str(d.date).match(/\d{4}/) || [""])[0];
      var pub = [d.publicationTitle, d.bookTitle, d.proceedingsTitle, d.repository, d.publisher].filter(function (x) { return x; })[0] || "";
      var tags = (d.tags || []).map(function (t) { return t.tag; });
      io.out(k + "  " + who + " (" + year + ")  " + str(d.title));
      io.out("     Type: " + str(d.itemType) + (pub ? "   In: " + pub : "") + (d.DOI ? "   DOI: " + d.DOI : ""));
      io.out("     Collections: " + (collectionLabel(names, (d.collections || []).filter(function (x) { return x; })) || "(none)") +
        "   Tags: " + (tags.length ? tags.join(", ") : "(none)"));
      var abs = str(d.abstractNote).replace(/\s+/g, " ").trim();
      io.out("     Abstract: " + (abs || "(no abstract in Zotero)"));
    });
  }

  // Creates a collection (there is no command to delete one).
  function cmdNewCollection(io, rest) {
    var a = parseArgs(rest), name = a.words.join(" ").trim();
    if (!name) die("Usage: new-collection NAME [--parent KEY-or-name] [--yes]");
    var lib = getLibrary(io), cols = getCollections(io, lib);
    var parent = a.opts["--parent"] ? resolveCollection(cols, a.opts["--parent"]) : null;
    var parentKey = parent ? parent.key : false;
    var clash = cols.filter(function (c) { return (c.data.parentCollection || false) === parentKey && str(c.data.name).toLowerCase() === name.toLowerCase(); })[0];
    if (clash) die("A collection named \"" + clash.data.name + "\" already exists there (" + clash.key + ").");
    io.out("PLAN new collection: " + name + (parent ? " (inside " + parent.data.name + ")" : " (top level)"));
    if (!a.yes) { io.out(readOnly(io) ? READ_ONLY_NOTE : "Preview only - nothing was written. Repeat the command with --yes to create it."); return; }
    guardWrite(io);
    var r = zotero(io, "POST", "/" + lib + "/collections", { body: [{ name: name, parentCollection: parentKey }], create: true });
    var made = (r.data.successful || {})["0"];
    if (!made) die("Zotero did not create the collection.");
    io.out("Created " + made.key + "  " + name);
  }

  // The entries of a formatted reference list from Zotero (HTML), as plain text with *italics*.
  function bibEntries(html) {
    var out = [];
    str(html).split(/<div class="csl-entry"[^>]*>/).slice(1).forEach(function (part) {
      var t = part.replace(/<\/?(i|em)>/g, "*").replace(/<\/?(b|strong)>/g, "**").replace(/<\/div>/g, " ").replace(/<[^>]+>/g, "");
      t = htmlDecode(t).replace(/\s+/g, " ").trim();
      if (t) out.push(t);
    });
    return out;
  }
  var STYLE_HELP = "Use a style ID from https://www.zotero.org/styles (for example apa, chicago-author-date, modern-language-association).";

  // Formatted references from Zotero's own citation styles (or BibTeX/RIS).
  function cmdCite(io, rest) {
    var lib = getLibrary(io), a = parseArgs(rest);
    var style = a.opts["--style"] || "apa", format = a.opts["--format"] || "text";
    if (["text", "bibtex", "ris"].indexOf(format) < 0) die("--format must be text, bibtex or ris.");
    var keys = a.words.slice();
    if (a.opts["--collection"]) {
      var coll = resolveCollection(getCollections(io, lib), a.opts["--collection"]).key;
      cachedItems(syncCache(io, lib)).forEach(function (it) { if (it.collections.indexOf(coll) >= 0 && keys.indexOf(it.key) < 0) keys.push(it.key); });
    }
    if (!keys.length) die("Usage: cite ITEMKEY [ITEMKEY ...] | --collection KEY-or-name  [--style apa] [--format text|bibtex|ris]");
    var lines = [], blocks = [];
    for (var i = 0; i < keys.length; i += 50) {
      var q = "/" + lib + "/items?itemKey=" + keys.slice(i, i + 50).join(",") +
        (format === "text" ? "&format=bib&style=" + enc(style) : "&format=" + format);
      var r = zotero(io, "GET", q, { raw: true, text: true });
      if (r.status === 400 && format === "text") die("Zotero does not know the citation style \"" + style + "\". " + STYLE_HELP);
      if (r.status >= 400) die("Zotero error " + r.status + ". " + explainStatus(r.status));
      if (format === "text") lines = lines.concat(bibEntries(r.data));
      else if (str(r.data).trim()) blocks.push(str(r.data).replace(/\r\n/g, "\n").trim());
    }
    if (format === "text") {
      if (keys.length > 50) lines.sort(ordinal);
      lines.forEach(function (l) { io.out(l); });
    } else io.out(blocks.join("\n\n"));
  }

  // A PDF in pdfs/ for this item: KEY.pdf or KEY_anything.pdf.
  function localPdf(name, key) { return /\.pdf$/i.test(name) && (name.indexOf(key + "_") === 0 || name === key + ".pdf"); }
  // A DOI as a web address (only the characters that would break a link are encoded).
  function doiLink(doi) {
    return "https://doi.org/" + doi.replace(/[%"#<>?{}|\\^`\[\] \t]/g, function (c) { return encodeURIComponent(c); });
  }
  // The items (in a collection, or the whole library) without a PDF in Zotero or in pdfs/, each with its full reference and a
  // link to open in the browser (through the library's proxy if zotero.json has "proxy").
  function cmdMissingPdfs(io, rest) {
    var lib = getLibrary(io), a = parseArgs(rest), style = a.opts["--style"] || "apa";
    var coll = a.opts["--collection"] ? resolveCollection(getCollections(io, lib), a.opts["--collection"]) : null;
    var items = cachedItems(syncCache(io, lib)).filter(function (it) {
      return it.itemType !== "note" && it.itemType !== "attachment" && (!coll || it.collections.indexOf(coll.key) >= 0);
    });
    var have = {};
    getAll(io, lib, "/items?itemType=attachment").forEach(function (att) {
      var d = att.data || {};
      if (d.parentItem && d.contentType === "application/pdf" && d.linkMode !== "linked_url") have[d.parentItem] = true;
    });
    var local = io.listDir("pdfs") || [];
    var missing = items.filter(function (it) {
      return !own(have, it.key) && !local.some(function (f) { return localPdf(f, it.key); });
    });
    var where = coll ? "in " + coll.data.name : "in the library";
    if (!missing.length) { io.out("Every item " + where + " has a PDF (" + items.length + " items)."); return; }
    var entries = [];
    for (var i = 0; i < missing.length; i += 50) {
      var keys = missing.slice(i, i + 50).map(function (it) { return it.key; });
      var r = zotero(io, "GET", "/" + lib + "/items?itemKey=" + keys.join(",") + "&include=bib,data&style=" + enc(style), { raw: true });
      if (r.status === 400) die("Zotero does not know the citation style \"" + style + "\". " + STYLE_HELP);
      if (r.status >= 400) die("Zotero error " + r.status + ". " + explainStatus(r.status));
      (r.data || []).forEach(function (x) {
        var d = x.data || {};
        entries.push({ key: x.key, cite: bibEntries(x.bib)[0] || stop(str(d.title)), doi: str(d.DOI).trim().replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:)/i, ""), url: str(d.url).trim() });
      });
    }
    entries.sort(function (x, y) { return ordinal(x.cite, y.cite) || ordinal(x.key, y.key); });
    var proxy = str(config(io).proxy).trim();
    io.out(missing.length + " of " + items.length + " items " + where + " have no PDF:");
    entries.forEach(function (e) {
      io.out("");
      io.out(e.key + "  " + e.cite);
      if (e.doi) io.out("          " + proxy + doiLink(e.doi));
      else if (e.url) io.out("          " + proxy + e.url);
      else io.out("          (no DOI or web address: search for the title in your library's catalogue)");
    });
    io.out("");
    io.out("To add a PDF: open the link (on campus, or signed in to your library), download the PDF, and drag it onto the item in Zotero.");
    io.out("Or save it in pdfs/ named KEY_Author.pdf (for example " + entries[0].key + "_Author.pdf).");
  }

  // Checks the [@ITEMKEY] citations in a note: every source must be in the library, and read in full.
  function cmdCheck(io, rest) {
    var file = rest[0];
    if (!file) die("Usage: check FILE   (a note in this project that cites sources as [@ITEMKEY] or [@ITEMKEY, p. 12])");
    var text = io.readFile(file);
    if (text === null) die("No file " + file + " in this project.");
    var keys = [], re = /\[[^\[\]]*\]/g, m;
    while ((m = re.exec(text)) !== null) {
      var t = /@([2-9A-Z]{8})(?![A-Za-z0-9])/g, k;
      while ((k = t.exec(m[0])) !== null) {
        var ok = k[1].split("").every(function (ch) { return KEY_CHARS.indexOf(ch) >= 0; });
        if (ok && keys.indexOf(k[1]) < 0) keys.push(k[1]);
      }
    }
    if (!keys.length) { io.out("No citations like [@ABCD2345] found in " + file + "."); return; }
    var c = syncCache(io, getLibrary(io)), n = { read: 0, abstract: 0, pull: 0, none: 0, missing: 0 };
    keys.forEach(function (key) {
      var it = own(c.items, key) ? c.items[key] : null;
      if (!it) { n.missing++; io.out("NOT IN LIBRARY     " + key); return; }
      var label = key + "  " + itemLabel(it);
      if (hasTag(it, "read-full")) { n.read++; io.out("OK (read in full)  " + label); }
      else if (hasTag(it, "abstract-only")) { n.abstract++; io.out("ABSTRACT ONLY      " + label); }
      else if (hasTag(it, "to-pull")) { n.pull++; io.out("NOT READ (to-pull) " + label); }
      else { n.none++; io.out("NO READ STATUS     " + label); }
    });
    io.out("");
    io.out(keys.length + " sources cited: " + n.read + " read in full, " + n.abstract + " abstract only, " + n.pull + " not read yet, " +
      n.none + " without a status, " + n.missing + " not in the library.");
    var rc = retractionCheck(io, c, keys.filter(function (k) { return own(c.items, k); }), true);
    if (rc.error) { io.out("Retractions not checked: " + rc.error); return; }
    io.out("Retractions (OpenAlex): " + rc.checked.length + " checked, " + (rc.noDoi.length + rc.notFound.length) + " not checked (no DOI, or not in OpenAlex), " +
      rc.retracted.length + " retracted.");
    rc.retracted.forEach(function (k) { io.out(retractedLine(c, k)); });
  }

  // Where to find each item's PDF: in pdfs/ or in the local Zotero storage.
  function cmdPdf(io, rest) {
    if (!rest.length) die("Usage: pdf ITEMKEY [ITEMKEY ...]");
    var lib = getLibrary(io), c = syncCache(io, lib), cfg = config(io);
    var dataDir = str(cfg.zoteroDataDir || (str(io.home).replace(/\\/g, "/") + "/Zotero")).replace(/\\/g, "/");
    var local = (io.listDir("pdfs") || []).slice().sort(ordinal);
    rest.forEach(function (key) {
      var it = own(c.items, key) ? c.items[key] : null;
      if (!it) { io.out("NOT IN LIBRARY " + key); return; }
      var found = false;
      local.filter(function (f) { return localPdf(f, key); }).forEach(function (f) { found = true; io.out("IN PROJECT     " + key + "  pdfs/" + f); });
      getAll(io, lib, "/items/" + key + "/children").forEach(function (ch) {
        var d = ch.data || {};
        if (d.itemType !== "attachment" || d.contentType !== "application/pdf") return;
        found = true;
        if (d.linkMode === "linked_file") {
          var p = str(d.path).replace(/\\/g, "/");
          io.out((io.fileExists(p) ? "IN ZOTERO      " + key + "  " : "LINKED, MISSING " + key + "  ") + p);
        } else if (d.linkMode === "imported_file" || d.linkMode === "imported_url") {
          var path = dataDir + "/storage/" + ch.key + "/" + str(d.filename);
          if (io.fileExists(path)) io.out("IN ZOTERO      " + key + "  " + path);
          else io.out("NOT SYNCED     " + key + "  " + str(d.filename) + " (Zotero has it, but it is not in " + dataDir + "/storage on this computer: open Zotero and let it sync, or try: fulltext " + key + ")");
        }
      });
      if (!found) io.out("NO PDF         " + key + "  " + itemLabel(it) + "  (try: fetch-oa " + key + ")");
    });
  }

  // The user's own highlights, comments and notes on items, from Zotero (annotations made in Zotero's PDF reader, and child notes).
  var COLORS = { "#ffd400": "yellow", "#ff6666": "red", "#5fb236": "green", "#2ea8e5": "blue", "#a28ae5": "purple", "#e56eee": "magenta",
    "#f19837": "orange", "#aaaaaa": "gray" };
  function oneLine(s) { return str(s).replace(/\s+/g, " ").trim(); }
  function noteLines(html) {
    var s = str(html).replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|h[1-6]|li|blockquote|pre|tr)>/gi, "\n").replace(/<li[^>]*>/gi, "- ");
    return clean(s).split("\n").map(oneLine).filter(function (l) { return l; });
  }
  function cmdHighlights(io, rest) {
    var a = parseArgs(rest);
    if (!a.words.length && !a.opts["--collection"]) die("Usage: highlights ITEMKEY [ITEMKEY ...] | --collection KEY-or-name");
    var lib = getLibrary(io), c = syncCache(io, lib), keys = a.unique.slice();
    if (a.opts["--collection"]) {
      var coll = resolveCollection(getCollections(io, lib), a.opts["--collection"]).key;
      cachedItems(c).forEach(function (it) {
        if (it.itemType !== "note" && it.itemType !== "attachment" && it.collections.indexOf(coll) >= 0 && keys.indexOf(it.key) < 0) keys.push(it.key);
      });
    }
    keys.forEach(function (k, n) {
      if (n) io.out("");
      if (!own(c.items, k)) { io.out("NOT FOUND " + k + " : no item with this key in the library"); return; }
      io.out(k + "  " + itemLabel(c.items[k]));
      var found = false, children = getAll(io, lib, "/items/" + k + "/children");
      children.forEach(function (ch) {
        var d = ch.data || {};
        if (d.itemType !== "attachment") return;
        var anns = getAll(io, lib, "/items/" + ch.key + "/children").filter(function (x) { return (x.data || {}).itemType === "annotation"; });
        if (!anns.length) return;
        found = true;
        anns.sort(function (x, y) { return ordinal(str(x.data.annotationSortIndex), str(y.data.annotationSortIndex)) || ordinal(x.key, y.key); });
        io.out("  From " + (str(d.filename) || str(d.title) || ch.key) + ":");
        anns.forEach(function (an) {
          var x = an.data, type = str(x.annotationType), hex = str(x.annotationColor).toLowerCase();
          var color = own(COLORS, hex) ? COLORS[hex] : hex, text = oneLine(x.annotationText), comment = oneLine(x.annotationComment);
          var head = "    p. " + (str(x.annotationPageLabel) || "?") + ", " + (color ? color + " " : "") + type;
          if (type === "highlight" || type === "underline") {
            io.out(head + ": \"" + text + "\"");
            if (comment) io.out("      comment: " + comment);
          } else if (type === "note" || type === "text") {
            io.out(head + ": " + (comment || text || "(empty)"));
          } else {
            io.out(head + " (a marked area or drawing: open it in Zotero to see it)");
            if (comment) io.out("      comment: " + comment);
          }
        });
      });
      children.forEach(function (ch) {
        var d = ch.data || {};
        if (d.itemType !== "note") return;
        var lines = noteLines(d.note);
        if (!lines.length) return;
        found = true;
        io.out("  Note:");
        lines.forEach(function (l) { io.out("    " + l); });
      });
      if (!found) io.out("  (no highlights, comments or notes in Zotero)");
    });
  }

  // Saves the text Zotero extracted from an item's PDF (Zotero's full-text index, synced between computers) as
  // pdfs/KEY_zotero-text.txt: for reading a paper whose PDF is not on this computer.
  function cmdFulltext(io, rest) {
    var a = parseArgs(rest);
    if (!a.words.length) die("Usage: fulltext ITEMKEY [ITEMKEY ...]");
    var lib = getLibrary(io), c = syncCache(io, lib);
    a.unique.forEach(function (k) {
      if (!own(c.items, k)) { io.out("NOT IN LIBRARY " + k); return; }
      var it = c.items[k], pdfs = getAll(io, lib, "/items/" + k + "/children").filter(function (ch) {
        return ch.data && ch.data.itemType === "attachment" && ch.data.contentType === "application/pdf";
      });
      if (!pdfs.length) { io.out("NO PDF         " + k + "  " + itemLabel(it) + "  (try: fetch-oa " + k + ")"); return; }
      for (var i = 0; i < pdfs.length; i++) {
        var r = zotero(io, "GET", "/" + lib + "/items/" + pdfs[i].key + "/fulltext", { raw: true });
        if (r.status === 404) continue;
        if (r.status >= 400) die("Zotero error " + r.status + ". " + explainStatus(r.status));
        var ft = r.data || {}, text = str(ft.content).replace(/\r\n?/g, "\n");
        if (!text.trim()) continue;
        var file = "pdfs/" + k + "_zotero-text.txt";
        io.writeFile(file, text);
        var total = Number(ft.totalPages) || 0, done = Number(ft.indexedPages) || 0;
        var pages = !total ? "number of pages not known" : done >= total ? "all " + total + " pages" : "only " + done + " of " + total + " pages: Zotero indexed part of it";
        io.out("SAVED          " + file + "  (Zotero's text of " + (str(pdfs[i].data.filename) || pdfs[i].key) + ", " + pages + ")");
        return;
      }
      io.out("NO TEXT        " + k + "  " + itemLabel(it) + "  (Zotero has no text of its PDF: open the PDF once in Zotero on a computer that has it, and let it sync)");
    });
  }

  // Downloads legal open-access copies (found by OpenAlex) into pdfs/.
  function cmdFetchOa(io, rest) {
    if (!rest.length) die("Usage: fetch-oa ITEMKEY-or-DOI [ITEMKEY-or-DOI ...]");
    var cfg = io.readConfig(), c = cfg && cfg.library && io.hasKey("zotero") ? syncCache(io, cfg.library) : { items: {} };
    var dois = doiIndex(c), local = io.listDir("pdfs") || [];
    rest.forEach(function (arg) {
      var key = own(c.items, arg) ? arg : null, doi;
      if (key) {
        doi = normDoi(c.items[key].DOI);
        if (!doi) { io.out("NO DOI         " + key + "  " + itemLabel(c.items[key]) + "  (find the PDF by hand)"); return; }
      } else {
        doi = normDoi(arg);
        if (!/^10\.\S+\/\S+$/.test(doi)) { io.out("NOT FOUND      " + arg + " (not a DOI, and no item with this key in the library)"); return; }
        key = dois[doi] || null;
      }
      var it = key ? c.items[key] : null;
      var name = key ? key + "_" + asciiName(it.creator) + it.year : doi.replace(/[^a-z0-9.]+/g, "_");
      var file = "pdfs/" + name + ".pdf";
      if (local.indexOf(name + ".pdf") >= 0) { io.out("ALREADY        " + file); return; }
      var w = openalex(io, "/works/doi:" + enc(doi) + "?select=id,doi,best_oa_location,locations,primary_location", true);
      if (!w) { io.out("NOT IN OPENALEX doi:" + doi); return; }
      var urls = [], landing = "";
      [w.data.best_oa_location].concat(w.data.locations || []).forEach(function (l) {
        if (l && l.pdf_url && urls.indexOf(l.pdf_url) < 0) urls.push(l.pdf_url);
        if (l && l.is_oa && l.landing_page_url && !landing) landing = l.landing_page_url;
      });
      if (!urls.length) { io.out("NO OPEN COPY   doi:" + doi + (landing ? "  (open-access page: " + landing + ")" : "  (paywalled? tag it to-pull and download it through your library)")); return; }
      for (var i = 0; i < urls.length; i++) {
        if (io.download(urls[i], file).isPdf) { io.out("SAVED          " + file + "  (from " + urls[i].replace(/^https?:\/\/([^\/]+).*$/, "$1") + ")"); return; }
      }
      io.out("COULD NOT DOWNLOAD doi:" + doi + "  open " + (landing || urls[0]) + " in your browser and save the PDF as " + file);
    });
  }

  // The corrections in a file: a line with an item key, then indented "field: value" lines. Lines starting with # are comments.
  function readEdits(io, file) {
    var text = io.readFile(file), edits = [], cur = null;
    if (text === null) die("No file " + file + " in this project.");
    text.split(/\r?\n/).forEach(function (line, n) {
      if (!line.trim() || line.charAt(0) === "#") return;
      var k = /^([A-Z0-9]{8})(\s|$)/.exec(line), f = /^\s+([A-Za-z]+[0-9]*):\s*(\S.*)$/.exec(line);
      if (k) { cur = { key: k[1], sets: [] }; edits.push(cur); }
      else if (f && cur) cur.sets.push({ field: f[1], value: f[2].trim() });
      else die("Line " + (n + 1) + " of " + file + " is not an item key or an indented \"field: value\". Nothing was changed.");
    });
    return edits;
  }
  // Corrects bibliographic fields of items (title, date, DOI ..., itemType, authorN). Never empties a field.
  function cmdEdit(io, rest) {
    var USAGE = "Usage: edit ITEMKEY FIELD=VALUE [FIELD=VALUE ...] [--yes]   or: edit FILE [--yes]   (fields: title, date, DOI, itemType, author2=\"Last, First\" ...)";
    var a = parseArgs(rest), edits;
    if (!a.words.length) die(USAGE);
    if (validKey(a.words[0])) {
      edits = [{ key: a.words[0], sets: a.words.slice(1).map(function (w) {
        var m = /^([A-Za-z]+[0-9]*)=\s*(\S[\s\S]*)$/.exec(w);
        if (!m) die(USAGE);
        return { field: m[1], value: m[2].trim() };
      }) }];
      if (!edits[0].sets.length) die(USAGE);
    } else edits = readEdits(io, a.words[0]);
    var lib = getLibrary(io), items = fetchItems(io, lib, edits.map(function (e) { return e.key; })), fieldsOf = {}, plan = [], seen = {};
    function typeFields(type) {
      if (!own(fieldsOf, type)) {
        var r = zotero(io, "GET", "/itemTypeFields?itemType=" + enc(type), { raw: true });
        fieldsOf[type] = r.status === 200 ? (r.data || []).map(function (f) { return str(f.field); }) : null;
        if (r.status === 403 || r.status >= 500) die("Zotero error " + r.status + ". " + explainStatus(r.status));
      }
      return fieldsOf[type];
    }
    edits.forEach(function (e) {
      var k = e.key;
      if (own(seen, k)) { io.out("SKIP " + k + " : listed twice; only the first is used"); return; }
      seen[k] = true;
      if (!own(items, k)) { io.out("NOT FOUND " + k + " : no item with this key in the library"); return; }
      var d = items[k].data;
      if (d.itemType === "note" || d.itemType === "attachment" || d.itemType === "annotation") { io.out("SKIP " + k + " : a note or attachment, not a bibliographic item"); return; }
      var type = str(d.itemType), problems = [], lines = [], o = { key: k, version: items[k].version }, creators = null;
      e.sets.forEach(function (s) { if (s.field === "itemType") type = s.value; });
      var valid = typeFields(type);
      if (!valid) { io.out("CANNOT EDIT " + k + " : Zotero has no item type \"" + type + "\""); return; }
      if (type !== d.itemType) {
        lines.push("     itemType: " + d.itemType + " -> " + type);
        o.itemType = type;
        typeFields(str(d.itemType)).forEach(function (f) { if (str(d[f]) && valid.indexOf(f) < 0) problems.push("a " + type + " has no field " + f + " (now: " + str(d[f]) + ")"); });
      }
      e.sets.forEach(function (s) {
        if (s.field === "itemType") return;
        var m = /^author([0-9]+)$/.exec(s.field);
        if (m) {
          var all = creators || (d.creators || []).map(function (c) { var x = {}; Object.keys(c).forEach(function (p) { x[p] = c[p]; }); return x; });
          var c = all.filter(function (x) { return x.creatorType === "author"; })[Number(m[1]) - 1], name = /^([^,]+),\s*(\S.*)$/.exec(s.value);
          if (!c) { problems.push("there is no " + s.field); return; }
          if (!name) { problems.push(s.field + " must be written \"Last, First\""); return; }
          var was = own(c, "name") ? str(c.name) : str(c.lastName) + ", " + str(c.firstName), now = name[1].trim() + ", " + name[2].trim();
          if (was === now) return;
          delete c.name; c.lastName = name[1].trim(); c.firstName = name[2].trim();
          creators = all;
          lines.push("     " + s.field + ": " + was + " -> " + now);
        } else if (valid.indexOf(s.field) < 0) problems.push("a " + type + " has no field " + s.field);
        else if (str(d[s.field]) !== s.value) {
          o[s.field] = s.value;
          lines.push("     " + s.field + ": " + (str(d[s.field]) || "(empty)") + " -> " + s.value);
        }
      });
      if (problems.length) { io.out("CANNOT EDIT " + k + " : " + problems.join("; ")); return; }
      if (!lines.length) { io.out("ALREADY CORRECT " + k + " : " + str(d.title)); return; }
      if (creators) o.creators = creators;
      io.out("PLAN " + k + " : " + str(d.title));
      lines.forEach(function (l) { io.out(l); });
      plan.push(o);
    });
    if (!plan.length) return;
    if (!a.yes) { io.out(""); io.out(readOnly(io) ? READ_ONLY_NOTE : "Preview only - nothing was written. Repeat the command with --yes to change these " + plan.length + " items."); return; }
    guardWrite(io);
    batchWrite(io, lib, "items", plan, function (o) { return "Changed " + o.key; });
  }

  // A size in MB with one decimal (at least 0.1), the same on both helpers.
  function sizeText(bytes) {
    var t = Math.max(1, Math.floor(bytes / 1048576 * 10 + 0.5));
    return Math.floor(t / 10) + "." + (t % 10) + " MB";
  }
  // Attaches PDFs from pdfs/ to their items in Zotero. Items that already have a PDF in Zotero are left alone; nothing is replaced.
  function cmdUpload(io, rest) {
    var a = parseArgs(rest);
    if (!a.words.length && !a.opts["--collection"]) die("Usage: upload ITEMKEY [ITEMKEY ...] | --collection KEY-or-name [--yes]");
    var lib = getLibrary(io), c = syncCache(io, lib), keys = itemKeysFor(io, lib, c, a);
    if (!keys.length) return;
    // An attachment record without its file (an upload that stopped halfway) is finished, not made again.
    var have = {}, unfinished = {};
    getAll(io, lib, "/items?itemType=attachment").forEach(function (att) {
      var d = att.data || {};
      if (!d.parentItem || d.contentType !== "application/pdf" || d.linkMode === "linked_url") return;
      if (d.linkMode === "imported_file" && !d.md5 && localPdf(str(d.filename), d.parentItem)) unfinished[d.parentItem + "/" + d.filename] = att.key;
      else have[d.parentItem] = true;
    });
    var local = (io.listDir("pdfs") || []).slice().sort(ordinal), plan = [], total = 0;
    keys.forEach(function (k) {
      var label = itemLabel(c.items[k]);
      if (own(have, k)) { io.out("ALREADY IN ZOTERO " + k + "  " + label); return; }
      var files = local.filter(function (f) { return localPdf(f, k); });
      if (!files.length) { io.out("NO PDF IN pdfs/ " + k + "  " + label); return; }
      if (files.length > 1) { io.out("SEVERAL PDFS " + k + " : " + files.join(", ") + "  (keep one with this key in its name)"); return; }
      var facts = io.fileFacts("pdfs/" + files[0]);
      if (!facts) { io.out("CANNOT READ pdfs/" + files[0]); return; }
      if (!facts.isPdf) { io.out("NOT A PDF pdfs/" + files[0]); return; }
      io.out("PLAN upload pdfs/" + files[0] + " (" + sizeText(facts.size) + ")");
      io.out("     to: " + k + "  " + label);
      total += facts.size;
      plan.push({ key: k, name: files[0], facts: facts, att: own(unfinished, k + "/" + files[0]) ? unfinished[k + "/" + files[0]] : "" });
    });
    if (!plan.length) return;
    io.out("");
    io.out(plan.length + " PDFs to upload, " + sizeText(total) + " in all. They use the Zotero storage of the library's owner, and everyone in a group library can open them.");
    if (!a.yes) { io.out(readOnly(io) ? READ_ONLY_NOTE : "Preview only - nothing was written. Repeat the command with --yes to upload these files."); return; }
    guardWrite(io);
    var done = 0, isNew = { "If-None-Match": "*" };   // * : only if Zotero has no file there yet
    plan.forEach(function (p) {
      var att = p.att, r;
      if (!att) {
        r = zotero(io, "POST", "/" + lib + "/items", { create: true,
          body: [{ itemType: "attachment", parentItem: p.key, linkMode: "imported_file", title: p.name, contentType: "application/pdf", filename: p.name }] });
        var made = r.data && r.data.successful && r.data.successful["0"], f = r.data && r.data.failed && r.data.failed["0"];
        if (!made) { io.out("FAILED " + p.key + " : Zotero did not make the attachment. " + (f ? str(f.message) : "")); return; }
        att = made.key;
      }
      var left = "The attachment record " + att + " has no file yet: run the same command again to finish it, or delete it in Zotero.";
      var path = "/" + lib + "/items/" + att + "/file";
      r = zotero(io, "POST", path, { raw: true, headers: isNew,
        form: "md5=" + p.facts.md5 + "&filename=" + enc(p.name) + "&filesize=" + p.facts.size + "&mtime=" + p.facts.mtime });
      if (r.status === 403) die("Stopped at " + p.key + ": Zotero does not allow file uploads here (HTTP 403). The key may lack write permission, or the group does not allow file editing. " + left);
      if (r.status === 413) die("Stopped at " + p.key + ": the file does not fit in the Zotero storage of the library's owner (HTTP 413). " + left);
      if (r.status >= 400) { io.out("FAILED " + p.key + " : Zotero error " + r.status + ". " + left); return; }
      if (!r.data.exists) {
        var status = io.sendFile(str(r.data.url), str(r.data.contentType), str(r.data.prefix), "pdfs/" + p.name, str(r.data.suffix));
        if (status < 200 || status >= 300) { io.out("FAILED " + p.key + " : the file did not reach Zotero's storage (" + (status ? "HTTP " + status : "no connection") + "). " + left); return; }
        r = zotero(io, "POST", path, { raw: true, headers: isNew, form: "upload=" + enc(str(r.data.uploadKey)) });
        if (r.status >= 400) { io.out("FAILED " + p.key + " : Zotero did not register the file (HTTP " + r.status + "). " + left); return; }
      }
      done++;
      io.out("UPLOADED " + p.key + "  pdfs/" + p.name);
    });
    io.out("Uploaded: " + done + "; failed: " + (plan.length - done));
  }

  function cmdSearch(io, rest) {
    // An argument with spaces is an exact phrase ("politics of hope"): the quotes are added here, because some shells drop them.
    var a = parseArgs(rest), q = a.words.map(function (w) { w = w.trim(); return /\s/.test(w) && !/^".*"$/.test(w) ? "\"" + w + "\"" : w; }).join(" ").trim();
    if (!q) die("Usage: search WORDS [--from YEAR] [--to YEAR] [--type article|book|book-chapter|preprint|review] [--sort relevance|cited|newest] [--limit N]");
    var limit = getLimit(a, 20, 100), filters = [], shown = [];
    ["--from", "--to"].forEach(function (o) {
      if (a.opts[o] === undefined) return;
      if (!/^\d{4}$/.test(a.opts[o])) die(o + " must be a year, like 2015.");
      filters.push(o === "--from" ? "from_publication_date:" + a.opts[o] + "-01-01" : "to_publication_date:" + a.opts[o] + "-12-31");
      shown.push(o.slice(2) + " " + a.opts[o]);
    });
    if (a.opts["--type"]) { filters.push("type:" + enc(a.opts["--type"])); shown.push("type " + a.opts["--type"]); }
    var sortName = a.opts["--sort"] || "relevance";
    if (["relevance", "cited", "newest"].indexOf(sortName) < 0) die("--sort must be relevance, cited or newest.");
    var sort = { relevance: "", cited: "cited_by_count:desc", newest: "publication_date:desc" }[sortName];
    var path = "/works?search=" + enc(q) + "&per_page=" + limit + "&select=" + WORK_FIELDS +
      (filters.length ? "&filter=" + filters.join(",") : "") + (sort ? "&sort=" + sort : "");
    var dois = libraryDoisIfAvailable(io), r = openalex(io, path, false), results = r.data.results || [];
    io.out(str(r.data.meta && r.data.meta.count) + " works found for \"" + q + "\"; showing " + results.length + "." + searchesLeft(r.headers));
    results.forEach(function (w, i) { io.out(formatWork(w, i + 1, dois)); });
    if (sort) shown.push("sort " + sortName);
    logSearch(io, ["OpenAlex search", q, shown.join("; "), str(r.data.meta && r.data.meta.count), results.length]);
  }

  function cmdCitedBy(io, rest) {
    var a = parseArgs(rest);
    if (a.words.length !== 1) die("Usage: cited-by DOI [--limit N]");
    var limit = getLimit(a, 25, 100), w = workByDoi(io, a.words[0], "id,display_name,cited_by_count");
    var dois = libraryDoisIfAvailable(io);
    var r = openalex(io, "/works?filter=cites:" + shortId(w.id) + "&sort=cited_by_count:desc&per_page=" + limit + "&select=" + WORK_FIELDS, false);
    var results = r.data.results || [];
    io.out("\"" + clean(w.display_name) + "\" is cited by " + str(r.data.meta && r.data.meta.count) + " works in OpenAlex; showing the " + results.length + " most cited.");
    results.forEach(function (x, i) { io.out(formatWork(x, i + 1, dois)); });
    logSearch(io, ["OpenAlex cited-by", "doi:" + normDoi(a.words[0]) + " \"" + clean(w.display_name) + "\"", "most cited first", str(r.data.meta && r.data.meta.count), results.length]);
  }

  function cmdReferences(io, rest) {
    var a = parseArgs(rest);
    if (a.words.length !== 1) die("Usage: references DOI [--limit N]");
    var limit = getLimit(a, 100, 500), w = workByDoi(io, a.words[0], "id,display_name,referenced_works");
    var ids = (w.referenced_works || []).map(shortId), what = "doi:" + normDoi(a.words[0]) + " \"" + clean(w.display_name) + "\"";
    if (!ids.length) { io.out("OpenAlex lists no references for \"" + clean(w.display_name) + "\"."); logSearch(io, ["OpenAlex references", what, "", 0, 0]); return; }
    var dois = libraryDoisIfAvailable(io), works = [];
    for (var i = 0; i < ids.length; i += 50) {
      works = works.concat(openalex(io, "/works?filter=openalex_id:" + ids.slice(i, i + 50).join("%7C") + "&per_page=50&select=" + WORK_FIELDS, false).data.results || []);
    }
    works.sort(function (x, y) { return (y.cited_by_count || 0) - (x.cited_by_count || 0) || ordinal(shortId(x.id), shortId(y.id)); });
    works = works.slice(0, limit);
    io.out("\"" + clean(w.display_name) + "\" has " + ids.length + " references in OpenAlex; showing " + works.length + ", most cited first.");
    works.forEach(function (x, j) { io.out(formatWork(x, j + 1, dois)); });
    logSearch(io, ["OpenAlex references", what, "most cited first", ids.length, works.length]);
  }

  // Works cited by several of the given papers that are not in the library: what the user's reading points to but
  // they do not have yet. One OpenAlex request per 50 papers, and one per 50 works shown.
  function cmdGaps(io, rest) {
    var a = parseArgs(rest);
    if (!a.words.length && !a.opts["--collection"]) die("Usage: gaps --collection KEY-or-name | ITEMKEY [ITEMKEY ...] [--min N] [--limit N]");
    var limit = getLimit(a, 20, 100), min = 2;
    if (a.opts["--min"] !== undefined) {
      min = /^\d+$/.test(a.opts["--min"]) ? parseInt(a.opts["--min"], 10) : 0;
      if (min < 1 || min > 1000) die("--min must be a number from 1 to 1000.");
    }
    var lib = getLibrary(io), c = syncCache(io, lib), keys = itemKeysFor(io, lib, c, a);
    var what = (a.collectionName ? "collection \"" + a.collectionName + "\", " : "") + keys.length + " items";
    var byDoi = {}, dois = [], noDoi = [];
    keys.forEach(function (k) {
      var d = normDoi(c.items[k].DOI);
      if (!d) noDoi.push(k);
      else if (!own(byDoi, d)) { byDoi[d] = k; dois.push(d); }
    });
    var lk = worksForDois(io, dois, "id,doi,referenced_works", false), seeds = lk.found, last = lk.last, i;
    var found = dois.filter(function (d) { return own(seeds, d); });
    var notFound = dois.filter(function (d) { return !own(seeds, d); }).map(function (d) { return byDoi[d]; });
    io.out(keys.length + (keys.length === 1 ? " item: " : " items: ") + found.length + " found in OpenAlex, " + noDoi.length + " without a DOI, " + notFound.length + " not in OpenAlex." +
      (last ? searchesLeft(last.headers) : ""));
    if (noDoi.length) io.out("Without a DOI (add one in Zotero to include them): " + noDoi.join(", "));
    if (notFound.length) io.out("Not in OpenAlex: " + notFound.join(", "));
    var filterText = "cited by at least " + min + "; not in the library";
    if (!found.length) { logSearch(io, ["OpenAlex gaps", what, filterText, 0, 0]); return; }
    var seedIds = {}, counts = {}, citers = {}, ids = [];
    found.forEach(function (d) { seedIds[shortId(seeds[d].id)] = true; });
    found.forEach(function (d) {
      var seen = {};
      (seeds[d].referenced_works || []).forEach(function (id) {
        id = shortId(id);
        if (!id || own(seen, id) || own(seedIds, id)) return;
        seen[id] = true;
        if (!own(counts, id)) { counts[id] = 0; citers[id] = []; ids.push(id); }
        counts[id]++;
        citers[id].push(byDoi[d]);
      });
    });
    var cand = ids.filter(function (id) { return counts[id] >= min; }).sort(function (x, y) { return counts[y] - counts[x] || ordinal(x, y); });
    var capped = cand.length > 200, works = [];
    cand = cand.slice(0, 200);
    for (i = 0; i < cand.length; i += 50) {
      works = works.concat(openalex(io, "/works?filter=openalex_id:" + cand.slice(i, i + 50).join("%7C") + "&per_page=50&select=" + WORK_FIELDS, false).data.results || []);
    }
    var dIdx = doiIndex(c), tIdx = titleIndex(c), inLib = 0;
    works = works.filter(function (w) {
      var d = workDoi(w), t = normTitle(clean(w.display_name));
      if ((d && own(dIdx, d)) || (t && own(tIdx, t))) { inLib++; return false; }
      return own(counts, shortId(w.id));
    });
    works.sort(function (x, y) {
      var X = shortId(x.id), Y = shortId(y.id);
      return counts[Y] - counts[X] || (y.cited_by_count || 0) - (x.cited_by_count || 0) || ordinal(X, Y);
    });
    io.out("Together they cite " + ids.length + " other works. Cited by at least " + min + " of them: " + cand.length + (capped ? "+" : "") +
      ", of which " + inLib + " are already in your library." + (capped ? " (Only the 200 cited most often were checked; raise --min to narrow.)" : ""));
    logSearch(io, ["OpenAlex gaps", what, filterText, works.length, Math.min(limit, works.length)]);
    if (!works.length) { io.out("Nothing cited by at least " + min + " of these papers is missing from your library."); return; }
    var shown = works.slice(0, limit);
    io.out("Not in your library (showing " + shown.length + " of " + works.length + ", most cited by these papers first):");
    shown.forEach(function (w, j) {
      var by = citers[shortId(w.id)];
      io.out(formatWork(w, j + 1, {}) + "  [cited by " + by.length + ": " + by.slice(0, 5).join(", ") + (by.length > 5 ? " +" + (by.length - 5) + " more" : "") + "]");
    });
  }

  // Which of these papers OpenAlex marks as retracted (its data comes from Retraction Watch and the publishers).
  function cmdRetractions(io, rest) {
    var a = parseArgs(rest);
    if (!a.words.length && !a.opts["--collection"]) die("Usage: retractions --collection KEY-or-name | ITEMKEY [ITEMKEY ...]");
    var lib = getLibrary(io), c = syncCache(io, lib), keys = itemKeysFor(io, lib, c, a);
    var rc = retractionCheck(io, c, keys, false);
    io.out(keys.length + (keys.length === 1 ? " item: " : " items: ") + rc.checked.length + " checked in OpenAlex, " + rc.noDoi.length + " without a DOI, " +
      rc.notFound.length + " not in OpenAlex." + (rc.last ? searchesLeft(rc.last.headers) : ""));
    if (rc.noDoi.length) io.out("Without a DOI (not checked): " + rc.noDoi.join(", "));
    if (rc.notFound.length) io.out("Not in OpenAlex (not checked): " + rc.notFound.join(", "));
    rc.retracted.forEach(function (k) { io.out(retractedLine(c, k)); });
    if (!rc.checked.length) return;
    io.out(rc.retracted.length ? rc.retracted.length + " of the " + rc.checked.length + " checked " + (rc.retracted.length === 1 ? "is" : "are") +
      " marked retracted. Open the link to read the retraction notice before relying on " + (rc.retracted.length === 1 ? "it." : "them.")
      : "None of the " + rc.checked.length + " checked is marked retracted.");
  }

  // ---------------------------------------------------------------- notes in the project (no Zotero needed)
  function stripMd(s) { return str(s).split("**").join("").split("__").join(""); }
  // The lines under "# title" or "## title" (any case), up to the next heading of level 1 or 2; null if there is none.
  function mdSection(text, title) {
    var lines = str(text).replace(/\r\n?/g, "\n").split("\n"), out = null;
    for (var i = 0; i < lines.length; i++) {
      var h = lines[i].match(/^#{1,2}\s+(.*?)\s*$/);
      if (h) {
        if (out) break;
        if (stripMd(h[1]).toLowerCase() === title.toLowerCase()) out = [];
        continue;
      }
      if (out) out.push(lines[i]);
    }
    return out;
  }
  // "- Name: value" -> [name, value]
  function bulletField(line) {
    var m = stripMd(line).match(/^\s*[-*+]\s+([^:]+?)\s*:\s*(.*)$/);
    return m ? [m[1].trim(), m[2].trim()] : null;
  }
  // The cells of a Markdown table row ("\|" is a | inside a cell); null if the line is not a row.
  function splitRow(line) {
    var t = str(line).trim(), cells = [], cur = "";
    if (t.charAt(0) !== "|") return null;
    for (var i = 1; i < t.length; i++) {
      var ch = t.charAt(i);
      if (ch === "\\" && t.charAt(i + 1) === "|") { cur += "|"; i++; }
      else if (ch === "|") { cells.push(cur.trim()); cur = ""; }
      else cur += ch;
    }
    if (cur.trim()) cells.push(cur.trim());
    return cells;
  }
  function csvCell(v) { v = str(v); return /[",\r\n]/.test(v) || v !== v.trim() ? "\"" + v.split("\"").join("\"\"") + "\"" : v; }

  // Collects the "## Data extraction" sections of the paper notes (notes/papers/KEY.md, lines "- Field: value (p. X)") into
  // notes/extraction.csv, one row per paper, with the columns of the brief's "## Data extraction form".
  function cmdExtractionTable(io) {
    var form = [], formIndex = {};
    (mdSection(io.readFile("notes/00_project_brief.md"), "Data extraction form") || []).forEach(function (l) {
      var m = stripMd(l).match(/^\s*[-*+]\s+([^:]+?)\s*(:.*)?$/);
      if (!m || !m[1].trim()) return;
      var name = m[1].trim(), low = name.toLowerCase();
      if (!own(formIndex, low)) { formIndex[low] = form.length; form.push(name); }
    });
    var names = (io.listDir("notes/papers") || []).filter(function (n) { return /\.md$/i.test(n); }).sort(ordinal);
    var papers = [], extras = [], extraIndex = {}, extraFirst = {};
    names.forEach(function (n) {
      var text = io.readFile("notes/papers/" + n), sec = mdSection(text, "Data extraction");
      if (!sec) return;
      var values = {}, last = null, key = n.replace(/\.md$/i, "");
      var title = (str(text).replace(/\r\n?/g, "\n").split("\n").filter(function (l) { return /^#\s/.test(l); })[0] || "").replace(/^#\s+/, "");
      sec.forEach(function (l) {
        var b = bulletField(l);
        if (b) {
          last = b[0].toLowerCase();
          values[last] = own(values, last) && values[last] ? values[last] + "; " + b[1] : b[1];
          if (!own(formIndex, last) && !own(extraIndex, last)) { extraIndex[last] = extras.length; extras.push(b[0]); extraFirst[last] = key; }
        } else if (last && /^\s+\S/.test(l)) {
          values[last] = (values[last] + " " + stripMd(l).trim()).trim();
        }
      });
      papers.push({ key: key, title: stripMd(title).trim(), values: values });
    });
    if (!papers.length) die("No paper notes with a \"## Data extraction\" section in notes/papers/. See the extract-data skill.");
    var cols = form.concat(extras), lows = cols.map(function (c) { return c.toLowerCase(); });
    var lines = [["Item key", "Study"].concat(cols).map(csvCell).join(",")];
    papers.forEach(function (p) {
      lines.push([p.key, p.title].concat(lows.map(function (c) { return own(p.values, c) ? p.values[c] : ""; })).map(csvCell).join(","));
    });
    io.writeFile("notes/extraction.csv", "\ufeff" + lines.join("\r\n") + "\r\n");
    io.out("Wrote notes/extraction.csv: " + papers.length + (papers.length === 1 ? " study, " : " studies, ") + cols.length + " fields" +
      (form.length ? " (" + form.length + " from the form in the brief" + (extras.length ? ", " + extras.length + " not in it" : "") + ")." :
        " (in the order found: the brief has no \"## Data extraction form\" section)."));
    var check = form.length ? form : extras, gaps = [];
    papers.forEach(function (p) {
      var miss = check.filter(function (c) { var low = c.toLowerCase(); return !own(p.values, low) || !p.values[low]; });
      if (miss.length) gaps.push(p.key + ": " + miss.join(", "));
    });
    if (gaps.length) io.out("Missing (no line, or no value; write NR when a paper does not report it): " + gaps.join("; "));
    if (form.length && extras.length) io.out("Not in the brief's form (extra columns): " + extras.map(function (e) { return e + " (" + extraFirst[e.toLowerCase()] + ")"; }).join(", "));
  }

  // Runs the recorded searches (notes/searches.md) again, for works published since each was last run.
  function cmdWhatsNew(io, rest) {
    var a = parseArgs(rest), limit = getLimit(a, 10, 50), since = a.opts["--since"];
    if (since !== undefined && !/^\d{4}-\d\d-\d\d$/.test(since)) die("--since must be a date, like 2026-01-31.");
    var specs = [], byKey = {};
    str(io.readFile(SEARCH_LOG)).replace(/\r\n?/g, "\n").split("\n").forEach(function (line) {
      var c = splitRow(line);
      if (!c || c.length < 4 || !/^\d{4}-\d\d-\d\d/.test(c[0])) return;
      var m = c[1].match(/^OpenAlex (search|cited-by)(, new since \d{4}-\d\d-\d\d)?$/);
      if (!m) return;
      var key = m[1] + "\u0001" + c[2] + "\u0001" + c[3], day = c[0].slice(0, 10);
      if (!own(byKey, key)) { byKey[key] = { kind: m[1], query: c[2], filters: c[3], last: day, order: specs.length }; specs.push(byKey[key]); }
      else if (ordinal(day, byKey[key].last) > 0) byKey[key].last = day;
    });
    if (!specs.length) die("No searches recorded yet in " + SEARCH_LOG + ". Run a search (or cited-by) first; this command then runs it again for newer works.");
    var run = specs, MAX = 25;
    if (specs.length > MAX) {
      run = specs.slice().sort(function (x, y) { return ordinal(y.last, x.last) || x.order - y.order; }).slice(0, MAX)
        .sort(function (x, y) { return x.order - y.order; });
    }
    var dois = libraryDoisIfAvailable(io);
    io.out(specs.length + " searches recorded in " + SEARCH_LOG + "; running " + (run.length < specs.length ? "the " + run.length + " most recent" : "each") +
      " again for works published since " + (since ? since : "its last run") + ".");
    run.forEach(function (sp) {
      var from = since || sp.last, r, label;
      io.out("");
      if (sp.kind === "search") {
        var fl = {};
        sp.filters.split(";").forEach(function (p) { p = p.trim(); var i = p.indexOf(" "); if (i > 0) fl[" " + p.slice(0, i)] = p.slice(i + 1); });
        label = "search " + sp.query + (sp.filters ? "  [" + sp.filters + "]" : "");
        var fromDate = own(fl, " from") && ordinal(fl[" from"] + "-01-01", from) > 0 ? fl[" from"] + "-01-01" : from;
        if (own(fl, " to") && ordinal(fl[" to"] + "-12-31", fromDate) < 0) { io.out(label + ": SKIPPED (it covers works up to " + fl[" to"] + " only)."); return; }
        var filters = ["from_publication_date:" + fromDate];
        if (own(fl, " to")) filters.push("to_publication_date:" + fl[" to"] + "-12-31");
        if (own(fl, " type")) filters.push("type:" + enc(fl[" type"]));
        var sort = fl[" sort"] === "cited" ? "cited_by_count:desc" : fl[" sort"] === "newest" ? "publication_date:desc" : "";
        r = openalex(io, "/works?search=" + enc(sp.query) + "&per_page=" + limit + "&select=" + WORK_FIELDS + "&filter=" + filters.join(",") + (sort ? "&sort=" + sort : ""), false);
        from = fromDate;
      } else {
        label = "cited-by " + sp.query;
        var doi = (sp.query.match(/^doi:(\S+)/) || [])[1];
        var w = doi ? openalex(io, "/works/doi:" + enc(doi) + "?select=id,display_name", true) : null;
        if (!w) { io.out(label + ": SKIPPED (OpenAlex no longer finds this DOI)."); return; }
        r = openalex(io, "/works?filter=cites:" + shortId(w.data.id) + ",from_publication_date:" + from + "&sort=publication_date:desc&per_page=" + limit + "&select=" + WORK_FIELDS, false);
      }
      var results = r.data.results || [], count = Number(r.data.meta && r.data.meta.count) || 0;
      io.out(label + ": last run " + sp.last + "; " + (count ? count + " published since " + from + (results.length < count ? ", showing " + results.length : "") : "nothing published since " + from) + ".");
      results.forEach(function (x, i) { io.out(formatWork(x, i + 1, dois)); });
      logSearch(io, ["OpenAlex " + sp.kind + ", new since " + from, sp.query, sp.filters, count, results.length]);
    });
  }

  // The PRISMA 2020 flow diagram (notes/prisma.svg), from the "## PRISMA counts" section of notes/search_log.md.
  var PRISMA = [["identified", "Records identified from databases"], ["other", "Records identified from other sources"], ["duplicates", "Duplicates removed"],
    ["screened", "Records screened"], ["excluded1", "Records excluded"], ["sought", "Reports sought for retrieval"], ["notRetrieved", "Reports not retrieved"],
    ["assessed", "Reports assessed for eligibility"], ["excluded2", "Reports excluded"], ["included", "Studies included in review"]];
  function xml(s) { return str(s).split("&").join("&amp;").split("<").join("&lt;").split(">").join("&gt;").split("\"").join("&quot;"); }
  function wrapText(s, width) {
    // "(n = 12)" is kept on one line.
    var words = str(s).replace(/\s+/g, " ").trim().split("(n = ").join("(n\u0001=\u0001").split(" "), lines = [], cur = "";
    words.forEach(function (w) {
      if (!cur) cur = w;
      else if ((cur + " " + w).length <= width) cur += " " + w;
      else { lines.push(cur); cur = w; }
    });
    lines.push(cur);
    return lines.map(function (l) { return l.split("\u0001").join(" "); });
  }
  function prismaSvg(rows) {
    var LX = 50, LW = 400, RX = 500, RW = 290, LINE = 18, PAD = 12, GAP = 36, y = 20, body = [], stages = [], prev = -1;
    function box(x, top, w, h, lines) {
      body.push('<rect x="' + x + '" y="' + top + '" width="' + w + '" height="' + h + '" fill="#ffffff" stroke="#000000"/>');
      lines.forEach(function (l, i) { body.push('<text x="' + (x + 10) + '" y="' + (top + PAD + 13 + i * LINE) + '">' + xml(l) + "</text>"); });
    }
    function arrow(x1, y1, x2, y2) { body.push('<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" stroke="#000000" marker-end="url(#arrow)"/>'); }
    rows.forEach(function (row) {
      var left = [], right = [];
      row.left.forEach(function (l) { left = left.concat(wrapText(l, 52)); });
      (row.right || []).forEach(function (l) { right = right.concat(wrapText(l, 36)); });
      var h = Math.max(PAD * 2 + Math.max(left.length, right.length) * LINE, 72);   // 72: room for a stage's name
      if (prev >= 0) arrow(LX + LW / 2, prev, LX + LW / 2, y);
      box(LX, y, LW, h, left);
      if (row.right) { box(RX, y, RW, h, right); arrow(LX + LW, y + h / 2, RX, y + h / 2); }
      var st = stages[stages.length - 1];
      if (st && st.name === row.stage) st.bottom = y + h; else stages.push({ name: row.stage, top: y, bottom: y + h });
      prev = y + h;
      y += h + GAP;
    });
    var H = y - GAP + 20, out = [];
    out.push('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="' + H + '" viewBox="0 0 800 ' + H + '" font-family="Arial, Helvetica, sans-serif" font-size="13">');
    out.push('<defs><marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z"/></marker></defs>');
    out.push('<rect width="800" height="' + H + '" fill="#ffffff"/>');
    stages.forEach(function (st) {
      var mid = st.top + (st.bottom - st.top) / 2;
      out.push('<rect x="10" y="' + st.top + '" width="28" height="' + (st.bottom - st.top) + '" fill="#dce6f2" stroke="#000000"/>');
      out.push('<text x="24" y="' + mid + '" transform="rotate(-90 24 ' + mid + ')" text-anchor="middle" dominant-baseline="middle" font-weight="bold">' + xml(st.name) + "</text>");
    });
    return out.concat(body, ["</svg>", ""]).join("\n");
  }
  function cmdPrisma(io) {
    var sec = mdSection(io.readFile("notes/search_log.md"), "PRISMA counts");
    if (!sec) die("No \"## PRISMA counts\" section in notes/search_log.md. See the screen skill for its form.");
    var c = {};
    sec.forEach(function (l) {
      var m = stripMd(l).match(/^\s*[-*+]\s+(.+?)\s*:\s*([0-9][0-9,]*)\s*(\((.*)\))?\s*\.?\s*$/);
      if (!m) return;
      PRISMA.forEach(function (p) {
        if (p[1].toLowerCase() !== m[1].toLowerCase()) return;
        var parts = (m[4] || "").split(";").map(function (x) { return x.trim(); }).filter(function (x) { return x; }).map(function (x) {
          var d = x.match(/^(.*?)[\s:=]*([0-9][0-9,]*)$/);
          return d && d[1].trim() ? { name: d[1].trim(), n: parseInt(d[2].split(",").join(""), 10) } : { name: x, n: null };
        });
        c[p[0]] = { n: parseInt(m[2].split(",").join(""), 10), parts: parts };
      });
    });
    function n(k) { return own(c, k) ? String(c[k].n) : "?"; }
    function partLines(k) { return own(c, k) ? c[k].parts.map(function (p) { return "- " + p.name + (p.n === null ? "" : " (n = " + p.n + ")"); }) : []; }
    var ident = ["Records identified from:", "Databases (n = " + n("identified") + ")"].concat(partLines("identified"));
    if (own(c, "other")) ident = ident.concat(["Other sources (n = " + n("other") + ")"], partLines("other"));
    var rows = [
      { stage: "Identification", left: ident, right: ["Records removed before screening:", "Duplicate records (n = " + n("duplicates") + ")"] },
      { stage: "Screening", left: ["Records screened (n = " + n("screened") + ")"], right: ["Records excluded (n = " + n("excluded1") + ")"].concat(partLines("excluded1")) },
      { stage: "Screening", left: ["Reports sought for retrieval (n = " + n("sought") + ")"], right: ["Reports not retrieved (n = " + n("notRetrieved") + ")"].concat(partLines("notRetrieved")) },
      { stage: "Screening", left: ["Reports assessed for eligibility (n = " + n("assessed") + ")"], right: ["Reports excluded (n = " + n("excluded2") + "):"].concat(partLines("excluded2")) },
      { stage: "Included", left: ["Studies included in review (n = " + n("included") + ")"], right: null },
    ];
    io.writeFile("notes/prisma.svg", prismaSvg(rows));
    io.out("Wrote notes/prisma.svg (PRISMA 2020 flow diagram). Open it in a browser, or insert it in Word (Insert, Pictures).");
    var problems = [];
    PRISMA.forEach(function (p) { if (p[0] !== "other" && !own(c, p[0])) problems.push("MISSING: " + p[1]); });
    function v(k) { return own(c, k) ? c[k].n : null; }
    function step(text, value, k, label) {
      if (value === null || v(k) === null || value === v(k)) return;
      problems.push("DOES NOT ADD UP: " + text + " = " + value + ", but " + label + " = " + v(k) + ".");
    }
    var other = own(c, "other") ? c.other.n : 0;
    if (v("identified") !== null && v("duplicates") !== null)
      step("identified (" + v("identified") + (own(c, "other") ? " + " + other + " other" : "") + ") - duplicates (" + v("duplicates") + ")", v("identified") + other - v("duplicates"), "screened", "records screened");
    if (v("screened") !== null && v("excluded1") !== null) step("records screened (" + v("screened") + ") - records excluded (" + v("excluded1") + ")", v("screened") - v("excluded1"), "sought", "reports sought");
    if (v("sought") !== null && v("notRetrieved") !== null) step("reports sought (" + v("sought") + ") - not retrieved (" + v("notRetrieved") + ")", v("sought") - v("notRetrieved"), "assessed", "reports assessed");
    if (v("assessed") !== null && v("excluded2") !== null) step("reports assessed (" + v("assessed") + ") - reports excluded (" + v("excluded2") + ")", v("assessed") - v("excluded2"), "included", "studies included");
    PRISMA.forEach(function (p) {
      if (!own(c, p[0]) || !c[p[0]].parts.length || c[p[0]].parts.some(function (x) { return x.n === null; })) return;
      var sum = c[p[0]].parts.reduce(function (t, x) { return t + x.n; }, 0);
      if (sum !== c[p[0]].n) problems.push("DOES NOT ADD UP: the parts of \"" + p[1] + "\" add up to " + sum + ", not " + c[p[0]].n + ".");
    });
    problems.forEach(function (p) { io.out(p); });
    if (!problems.length) io.out("The counts add up.");
  }

  function help(io) {
    [
      "Commands (run as  " + io.cmd + " <command>). --collection takes a collection's key or its name.",
      "  setup                       one time: enter your key (hidden) and choose the library",
      "                              (" + io.setupHint.toLowerCase() + " instead of typing this)",
      "  test                        check the connection (read only)",
      "Your library (read only):",
      "  collections                 list collections with their keys",
      "  list [--collection C] [--tag NAME]",
      "                              list items",
      "  has DOI-or-title [...]      say which papers are already in the library",
      "  details ITEMKEY [...] | --collection C",
      "                              full details of items, with their abstracts",
      "  highlights ITEMKEY [...] | --collection C",
      "                              your highlights, comments and notes on items, from Zotero",
      "  pdf ITEMKEY [...]           where each item's PDF is: in pdfs/ or in Zotero's storage",
      "  fulltext ITEMKEY [...]      save Zotero's text of an item's PDF in pdfs/ (when the PDF is not here)",
      "  missing-pdfs [--collection C] [--style apa]",
      "                              items without a PDF: full reference and a link to download it",
      "  cite ITEMKEY [...] | --collection C  [--style apa] [--format text|bibtex|ris]",
      "                              formatted references, made by Zotero",
      "  check FILE                  check the [@ITEMKEY] citations in a note: in the library? read in full?",
      "                              retracted? (OpenAlex)",
      "  retractions --collection C | ITEMKEY [...]",
      "                              which of these papers are marked retracted (OpenAlex)",
      "Finding papers (OpenAlex; read only; each search is added to notes/searches.md):",
      "  search WORDS [--from YEAR] [--to YEAR] [--type T] [--sort relevance|cited|newest] [--limit N]",
      "  cited-by DOI [--limit N]    newer works that cite this one (most cited first)",
      "  references DOI [--limit N]  the works this one cites",
      "  gaps --collection C | ITEMKEY [...] [--min 2] [--limit N]",
      "                              works cited by several of these papers that are not in your library",
      "  whats-new [--since YYYY-MM-DD] [--limit N]",
      "                              run the recorded searches again, for works published since",
      "Your notes (in this folder; no Zotero needed):",
      "  extraction-table            notes/extraction.csv from the papers' \"Data extraction\" sections",
      "  prisma                      notes/prisma.svg (PRISMA flow diagram) from the counts in search_log.md",
      "  fetch-oa ITEMKEY-or-DOI [...]",
      "                              save legal open-access PDFs into pdfs/",
      "Changing your library (preview first; writes only with --yes):",
      "  add-doi DOI [DOI ...] [--collection C] [--yes]",
      "                              look each DOI up on Crossref, preview, and add with --yes",
      "                              (journal articles, book chapters, conference papers,",
      "                              preprints, books)",
      "  add-web URL title=T accessed=YYYY-MM-DD [author=\"Last, First\"] [org=NAME] [site=NAME] [date=D]",
      "          [type=blogPost] | FILE  [--collection C] [--yes]",
      "                              add web pages or blog posts from the details you give",
      "  upload ITEMKEY [...] | --collection C [--yes]",
      "                              attach the PDFs in pdfs/ to their items in Zotero (items that already",
      "                              have a PDF there are left alone)",
      "  edit ITEMKEY FIELD=VALUE [...] | FILE [--yes]",
      "                              correct details of items (title, date, DOI, itemType, author2 ...);",
      "                              shows old and new values; never empties a field",
      "  file ITEMKEY [ITEMKEY ...] --collection C [--yes]",
      "                              put items already in the library into a collection",
      "                              (keeps their other collections; makes no copies)",
      "  unfile ITEMKEY [ITEMKEY ...] --collection C [--yes]",
      "                              take items out of a collection (they stay in the library)",
      "  move ITEMKEY [ITEMKEY ...] --from C --to C [--yes]",
      "                              move items from one collection to another",
      "  tag ITEMKEY tag [tag ...] [--yes]",
      "                              add tags (adds only; never removes)",
      "  status read-full|abstract-only|to-pull ITEMKEY [...] [--yes]",
      "                              set the reading status (replaces the other two status tags)",
      "  new-collection NAME [--parent C] [--yes]",
      "                              create a collection",
      "  rename-collection C NEW NAME [--yes]",
      "  move-collection C --parent C | --top [--yes]",
      "                              rename a collection, or move it inside another or to the top",
      "There is no delete command.",
    ].forEach(function (l) { io.out(l); });
  }

  // ---------------------------------------------------------------- setup (the key is already saved by setup-mac.command)
  function reachableLibraries(io) {
    var r = zotero(io, "GET", "/keys/current", { raw: true });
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
      var probe = zotero(io, "GET", "/groups/" + gid + "/items/top?limit=1", { raw: true });
      if (probe.status > 0 && probe.status < 400) {
        libs.push({ path: "groups/" + gid, name: "Group: " + g.data.name, write: own(perGroup, gid) ? perGroup[gid] : allWrite });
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
    var chosen = libs[idx - 1], old = io.readConfig() || {}, cfg = { library: chosen.path, name: chosen.name, write: chosen.write };
    ["zoteroDataDir", "proxy"].forEach(function (k) { if (old[k]) cfg[k] = old[k]; });   // the user's own settings stay
    io.writeConfig(cfg);
    var r = zotero(io, "GET", "/" + chosen.path + "/items/top?limit=1");
    io.out("");
    io.out("Done. Connected to: " + chosen.name + " - " + str(r.headers["total-results"]) + " items.");
    if (!chosen.write) io.out("This key is read-only, so Claude can look things up but not add items. That is the safe default.");
  }

  function run(io, command, rest) {
    switch (command) {
      case "test": return cmdTest(io);
      case "collections": return cmdCollections(io);
      case "list": return cmdList(io, rest);
      case "has": return cmdHas(io, rest);
      case "add-doi": return cmdAddDoi(io, rest);
      case "add-web": return cmdAddWeb(io, rest);
      case "upload": return cmdUpload(io, rest);
      case "edit": return cmdEdit(io, rest);
      case "file": return cmdFile(io, rest);
      case "unfile": return cmdUnfile(io, rest);
      case "move": return cmdMove(io, rest);
      case "rename-collection": return cmdRenameCollection(io, rest);
      case "move-collection": return cmdMoveCollection(io, rest);
      case "details": return cmdDetails(io, rest);
      case "tag": return cmdTag(io, rest);
      case "status": return cmdStatus(io, rest);
      case "new-collection": return cmdNewCollection(io, rest);
      case "cite": return cmdCite(io, rest);
      case "missing-pdfs": return cmdMissingPdfs(io, rest);
      case "check": return cmdCheck(io, rest);
      case "pdf": return cmdPdf(io, rest);
      case "fetch-oa": return cmdFetchOa(io, rest);
      case "search": return cmdSearch(io, rest);
      case "cited-by": return cmdCitedBy(io, rest);
      case "references": return cmdReferences(io, rest);
      case "gaps": return cmdGaps(io, rest);
      case "retractions": return cmdRetractions(io, rest);
      case "whats-new": return cmdWhatsNew(io, rest);
      case "extraction-table": return cmdExtractionTable(io);
      case "prisma": return cmdPrisma(io);
      case "highlights": return cmdHighlights(io, rest);
      case "fulltext": return cmdFulltext(io, rest);
      case "setup-libraries": return setupLibraries(io);
      case "setup-choose": return setupChoose(io, rest[0]);
      case "setup": io.out(io.setupHint + " (it asks for the key hidden and saves it in this Mac's Keychain)."); return;
      default: return help(io);
    }
  }

  return { run: run, crossrefItem: crossrefItem, normDoi: normDoi, normTitle: normTitle, ZError: ZError };
})();

if (typeof module !== "undefined" && module.exports) module.exports = ZoteroCore;
