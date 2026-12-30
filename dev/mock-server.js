// A stand-in for api.zotero.org, api.openalex.org (under /openalex), api.crossref.org (under /crossref) and a few
// downloadable files (under /files), used by the tests. Deterministic; POST /__reset restores the starting state.
//   node mock-server.js <port file> <request log file> <zotero data folder>
// Zotero accepts only the key "FAKE-KEY-123". OpenAlex accepts an optional "Authorization: Bearer FAKE-OA-KEY".
// The Zotero data folder gets storage/<attachment key>/<file>.pdf for the attachments that are "on this computer".
const crypto = require("crypto");
const http = require("http"), fs = require("fs"), path = require("path");
const [portFile, logFile, dataDir] = process.argv.slice(2);
const KEY = "FAKE-KEY-123";
const ALPHA = "23456789ABCDEFGHIJKLMNPQRSTUVWXYZ";
const keyFor = (prefix, n) => { let s = ""; for (let i = 0; i < 4; i++) { s = ALPHA[n % 33] + s; n = Math.floor(n / 33); } return prefix + s; };
const K = (n) => keyFor("PAPR", n);          // item keys: PAPR2223, PAPR2224, ...
const PREFIX = "--mock\r\nContent-Disposition: form-data; name=\"file\"\r\n\r\n", SUFFIX = "\r\n--mock--", UPLOAD_TYPE = "multipart/form-data; boundary=mock";
let port = 0, state, rate429 = 0, stale = null, oa429 = false;

function fresh() {
  const items = {};
  for (let n = 1; n <= 120; n++) {
    const key = K(n);
    items[key] = { key, version: 100 + n, data: { key, itemType: "journalArticle", title: `Paper ${n} on democratic hope`, date: String(2000 + (n % 20)),
      creators: [{ creatorType: "author", firstName: "A", lastName: `Author${n}` }], DOI: `10.5555/p.${n}`, tags: [], collections: [] } };
  }
  const d = (n) => items[K(n)].data;
  Object.assign(d(1), { title: "Esperanza y política: un análisis", creators: [{ creatorType: "author", firstName: "Ana", lastName: "Pérez" }], date: "2019-05-01",
    collections: ["COLLA"], tags: [{ tag: "read-full" }] });
  d(2).tags = [{ tag: "auto", type: 1 }, { tag: "abstract-only" }];
  d(3).tags = [{ tag: "to-pull" }, { tag: "manual" }];
  Object.assign(d(4), { DOI: "", title: "Hope and the Politics of the Possible in Modern Democracies", url: "https://example.org/hope-paper" });
  Object.assign(d(16), { DOI: "10.1002/(SICI)1097-4571<16>#x", collections: ["COLLB"] });
  Object.assign(d(17), { DOI: "", collections: ["COLLB"] });   // neither DOI nor web address
  d(5).collections = ["COLLA", "COLLB"];
  d(11).creators = [{ creatorType: "author", name: "World Health Organization" }];
  d(12).creators = [];
  d(1).abstractNote = "Este artículo  analiza\n la esperanza.";
  d(2).abstractNote = "Hope is a political emotion.";
  d(18).DOI = "10.5555/a,b18";   // a DOI with a comma (cannot go in an OpenAlex filter)
  const children = {   // parent key -> attachments and notes
    [K(5)]: [{ key: "ATT22222", data: { itemType: "attachment", parentItem: K(5), linkMode: "imported_file", contentType: "application/pdf", filename: "Author5 - 2005.pdf" } },
      { key: "NOTE2224", data: { itemType: "note", parentItem: K(5), note: "<h1>Summary</h1><p>Hope &amp; fear,&nbsp;together.</p><ul><li>one</li><li>two</li></ul><p></p>" } }],
    // annotations made in Zotero's PDF reader are children of the attachment
    ATT22222: [
      { key: "ANN22222", data: { itemType: "annotation", parentItem: "ATT22222", annotationType: "highlight", annotationColor: "#ffd400", annotationPageLabel: "3",
        annotationSortIndex: "00002|000100|00050", annotationText: "Hope is\n a  practice.", annotationComment: "Key claim" } },
      { key: "ANN22223", data: { itemType: "annotation", parentItem: "ATT22222", annotationType: "note", annotationColor: "#2EA8E5", annotationPageLabel: "1",
        annotationSortIndex: "00000|000010|00010", annotationText: "", annotationComment: "Read this first" } },
      { key: "ANN22224", data: { itemType: "annotation", parentItem: "ATT22222", annotationType: "image", annotationColor: "#5fb236", annotationPageLabel: "",
        annotationSortIndex: "00004|000000|00000", annotationComment: "" } },
      { key: "ANN22225", data: { itemType: "annotation", parentItem: "ATT22222", annotationType: "underline", annotationColor: "#123456", annotationPageLabel: "iv",
        annotationSortIndex: "00002|000100|00050", annotationText: "despair", annotationComment: "" } }],
    ATT22224: [{ key: "ANN22226", data: { itemType: "annotation", parentItem: "ATT22224", annotationType: "text", annotationColor: "", annotationPageLabel: "2",
      annotationSortIndex: "00001|000000|00000", annotationText: "", annotationComment: "" } }],
    [K(6)]: [{ key: "ATT22223", data: { itemType: "attachment", parentItem: K(6), linkMode: "linked_file", contentType: "application/pdf", path: dataDir.replace(/\\/g, "/") + "/elsewhere/paper6.pdf" } }],
    [K(7)]: [{ key: "ATT22224", data: { itemType: "attachment", parentItem: K(7), linkMode: "imported_url", contentType: "application/pdf", filename: "paper7.pdf" } },
      { key: "NOTE2222", data: { itemType: "note", parentItem: K(7), note: "<p>hi</p>" } }],
    [K(9)]: [{ key: "ATT22225", data: { itemType: "attachment", parentItem: K(9), linkMode: "linked_url", contentType: "text/html", url: "https://example.org" } }],
  };
  items.NOTE2223 = { key: "NOTE2223", version: 5, data: { key: "NOTE2223", itemType: "note", parentItem: K(1), collections: [], tags: [] } };
  const collections = [
    { key: "COLLA", version: 1, meta: { numItems: 2 }, data: { name: "Hope", parentCollection: false } },
    { key: "COLLB", version: 1, meta: { numItems: 1 }, data: { name: "Skepticism", parentCollection: false } },
    { key: "COLLC", version: 1, meta: { numItems: 0 }, data: { name: "Methods", parentCollection: "COLLA" } },
    { key: "COLLD", version: 1, meta: { numItems: 0 }, data: { name: "Notes", parentCollection: false } },
    { key: "COLLE", version: 1, meta: { numItems: 0 }, data: { name: "Notes", parentCollection: "COLLA" } },
  ];
  return { items, children, collections, newCount: 0, version: 1000, uploads: {}, storageFails: null, uploadStatus: 0 };
}
state = fresh();
fs.mkdirSync(path.join(dataDir, "storage", "ATT22222"), { recursive: true });
fs.writeFileSync(path.join(dataDir, "storage", "ATT22222", "Author5 - 2005.pdf"), "%PDF-1.4 fake");
fs.mkdirSync(path.join(dataDir, "elsewhere"), { recursive: true });
fs.writeFileSync(path.join(dataDir, "elsewhere", "paper6.pdf"), "%PDF-1.4 fake");

// ---------------------------------------------------------------- OpenAlex works
const works = {};
function work(n, extra = {}) {
  const inLib = n <= 30;
  works["W" + n] = Object.assign({ id: "https://openalex.org/W" + n, doi: inLib ? `https://doi.org/10.5555/p.${n}` : n % 7 === 0 ? null : `https://doi.org/10.7777/x.${n}`,
    display_name: n === 41 ? "Hope &amp; <i>despair</i> in politics" : `Work ${n} about hope`, publication_year: 1990 + (n % 30),
    authorships: Array.from({ length: n % 5 }, (_, i) => ({ author: { display_name: `Given${i} M. Family${n}x${i}` } })),
    primary_location: n % 4 === 0 ? null : { source: { display_name: n % 3 === 0 ? "Political Psychology" : "Journal of Hope Studies" } },
    cited_by_count: (n * 37) % 500, open_access: { is_oa: n % 2 === 0 }, type: n % 6 === 0 ? "book-chapter" : "article",
    referenced_works: [], best_oa_location: null, locations: [], is_retracted: n === 3 }, extra);
}
for (let n = 1; n <= 80; n++) work(n);
work(999, { doi: "https://doi.org/10.5555/seed", display_name: "The seed paper", referenced_works: Array.from({ length: 60 }, (_, i) => "https://openalex.org/W" + (i + 1)) });
work(998, { doi: "https://doi.org/10.5555/norefs", display_name: "A paper without references" });
const files = (p) => `http://127.0.0.1:__PORT__/files/${p}`;   // the port is filled in when sent
work(8, { best_oa_location: { pdf_url: files("good.pdf"), landing_page_url: files("landing8"), is_oa: true } });
work(9, { best_oa_location: { pdf_url: files("page.html"), landing_page_url: files("landing9"), is_oa: true }, locations: [{ pdf_url: files("page.html"), is_oa: true }] });
work(10, { open_access: { is_oa: false } });
work(13, { best_oa_location: { pdf_url: null, landing_page_url: files("landing13"), is_oa: true }, locations: [{ landing_page_url: files("landing13"), is_oa: true }] });
work(14, { best_oa_location: { pdf_url: files("missing.pdf"), is_oa: true }, locations: [{ pdf_url: files("missing.pdf") }, { pdf_url: files("good.pdf"), is_oa: true }] });
// Reference lists for the gaps command: the library's papers 1 and 5 (collection Hope) and 18.
work(1, { referenced_works: [31, 32, 33, 41, 5, 7, 40, 60].map((n) => "https://openalex.org/W" + n) });
work(5, { referenced_works: [31, 32, 41, 7, 50, 31, 60].map((n) => "https://openalex.org/W" + n) });
work(18, { doi: "https://doi.org/10.5555/a,b18", referenced_works: [31, 33, 70].map((n) => "https://openalex.org/W" + n) });
work(60, { display_name: "Paper 9 on democratic hope" });   // the same title as the library's paper 9, another DOI
const worksByDoi = {};
Object.values(works).forEach((w) => { if (w.doi) worksByDoi[w.doi.replace("https://doi.org/", "")] = w; });
const pick = (w, select) => { if (!select) return w; const o = {}; select.split(",").forEach((f) => (o[f] = w[f])); return o; };

// ---------------------------------------------------------------- Crossref records
const crossref = {
  "10.1037/0033-295x.84.2.191": { DOI: "10.1037/0033-295X.84.2.191", type: "journal-article", title: ["Self-efficacy: Toward a unifying theory of behavioral change."],
    author: [{ given: "Albert", family: "Bandura" }], issued: { "date-parts": [[1977]] }, "container-title": ["Psychological Review"], volume: "84", issue: "2", page: "191-215" },
  "10.9999/dup.title": { DOI: "10.9999/dup.title", type: "journal-article", title: ["Hope and the politics of the possible in modern democracies"],
    author: [{ given: "B", family: "Someone" }], issued: { "date-parts": [[2020]] }, "container-title": ["Some Journal"] },
  "10.9999/book.1": { DOI: "10.9999/book.1", type: "book", title: ["A Book &amp; Its <i>Title</i>"], editor: [{ name: "The Hope Collective" }],
    issued: { "date-parts": [[2011]] }, publisher: "Example Press", "publisher-location": "Jerusalem", ISBN: ["9780000000001"] },
};

// ---------------------------------------------------------------- server
function bib(items, style) {
  return '<div class="csl-bib-body" style="line-height: 2; padding-left: 1em; text-indent:-1em;">\n' + items.map((i) => {
    const c = (i.data.creators || [])[0], who = c ? c.lastName || c.name : "Anon";
    return `  <div class="csl-entry">${who}, A. (${(i.data.date || "").slice(0, 4)}). <i>${i.data.title.replace(/&/g, "&amp;")}</i>${style === "chicago-author-date" ? " Chicago." : ""} &#8220;x&#8221; https://doi.org/${i.data.DOI}</div>\n`;
  }).join("") + "</div>";
}

http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const rawBody = Buffer.concat(chunks), body = rawBody.toString("utf8");
    const isJson = /json/.test(req.headers["content-type"] || "");
    const u = new URL(req.url, "http://x"), p = u.pathname, q = u.searchParams;
    const send = (status, data, headers = {}, type = "application/json") => {
      res.writeHead(status, { "Content-Type": type, ...headers });
      res.end(data === undefined ? "" : typeof data === "string" ? data : JSON.stringify(data).split("__PORT__").join(String(port)));
    };
    if (p === "/__stale") { stale = q.get("key"); return send(200, {}); }   // the next batch update of this object fails as changed
    if (p === "/__oa429") { oa429 = true; return send(200, {}); }   // OpenAlex refuses everything (allowance used up)
    if (p === "/__upload") { state.uploadStatus = Number(q.get("status") || 0); state.storageFails = q.get("storageFails"); return send(200, {}); }   // refuse uploads (status), or one parent's file
    if (p === "/__reset") { state = fresh(); rate429 = 0; stale = null; oa429 = false; fs.writeFileSync(logFile, ""); return send(200, {}); }
    if (p === "/__rate429") { rate429 = Number(q.get("n")); return send(200, {}); }
    fs.appendFileSync(logFile, JSON.stringify({ method: req.method, path: req.url, key: req.headers["zotero-api-key"] || null, auth: req.headers.authorization || null,
      version: req.headers["zotero-api-version"] || null, ifVersion: req.headers["if-unmodified-since-version"] || null,
      writeToken: req.headers["zotero-write-token"] || null, ifNoneMatch: req.headers["if-none-match"] || null, contentType: req.headers["content-type"] || null,
      body: body ? (isJson ? JSON.parse(body) : body) : null }) + "\n");

    // The storage that file uploads go to (not Zotero itself): the body must be prefix + the announced file + suffix.
    if (p.startsWith("/storage/")) {
      const up = state.uploads[p.slice("/storage/".length)];
      if (!up || req.headers["zotero-api-key"] || up.key === state.storageFails) return send(403, "AccessDenied", {}, "text/plain");
      const file = rawBody.subarray(PREFIX.length, rawBody.length - SUFFIX.length);
      const whole = body.startsWith(PREFIX) && body.endsWith(SUFFIX) && String(file.length) === up.filesize && crypto.createHash("md5").update(file).digest("hex") === up.md5;
      if (!whole || req.headers["content-type"] !== UPLOAD_TYPE) return send(400, "Bad upload", {}, "text/plain");
      up.stored = true;
      return send(201);
    }

    if (p.startsWith("/files/")) {
      if (p === "/files/good.pdf") return send(200, "%PDF-1.5\nfake pdf\n", {}, "application/pdf");
      if (p === "/files/page.html") return send(200, "<html>Please log in</html>", {}, "text/html");
      return send(404, "not found", {}, "text/plain");
    }
    if (p.startsWith("/crossref/works/")) {
      const doi = decodeURIComponent(p.slice("/crossref/works/".length)).toLowerCase();
      return crossref[doi] ? send(200, { status: "ok", message: crossref[doi] }) : send(404, "Resource not found.", {}, "text/plain");
    }
    if (p.startsWith("/openalex/")) {
      const auth = req.headers.authorization;
      if (auth && auth !== "Bearer FAKE-OA-KEY") return send(401, { error: "bad key" });
      if (oa429) return send(429, { error: "Rate limit exceeded" });
      const headers = { "X-RateLimit-Remaining": auth ? "9990" : "950" };
      if (p.startsWith("/openalex/works/doi:")) {
        const w = worksByDoi[decodeURIComponent(p.slice("/openalex/works/doi:".length)).toLowerCase()];
        return w ? send(200, pick(w, q.get("select")), headers) : send(404, { error: "not found" });
      }
      if (p === "/openalex/works") {
        if (q.get("search") === "budget") return send(429, { error: "Rate limit exceeded" }, { "Retry-After": "3600" });
        let arr = Object.values(works).filter((w) => w.id !== "https://openalex.org/W999" && w.id !== "https://openalex.org/W998");
        const s = q.get("search");
        if (s) arr = s.includes("hope") ? arr : s.includes("despair") ? arr.filter((w) => Number(w.id.slice(22)) % 3 === 0) : [];
        (q.get("filter") || "").split(",").filter(Boolean).forEach((f) => {
          const [k, v] = [f.slice(0, f.indexOf(":")), f.slice(f.indexOf(":") + 1)];
          if (k === "cites") arr = v === "W999" ? arr.filter((w) => Number(w.id.slice(22)) > 50) : [];
          else if (k === "doi") { const ds = v.split("|").map((x) => x.toLowerCase()); arr = Object.values(works).filter((w) => w.doi && ds.includes(w.doi.slice(16).toLowerCase())); }
          else if (k === "openalex_id") { const ids = v.split("|"); arr = Object.values(works).filter((w) => ids.includes(w.id.slice(21))); }
          else if (k === "from_publication_date") arr = arr.filter((w) => w.publication_year >= Number(v.slice(0, 4)));
          else if (k === "to_publication_date") arr = arr.filter((w) => w.publication_year <= Number(v.slice(0, 4)));
          else if (k === "type") arr = arr.filter((w) => w.type === v);
          else arr = [];
        });
        if (q.get("sort") === "cited_by_count:desc") arr.sort((a, b) => b.cited_by_count - a.cited_by_count);
        if (q.get("sort") === "publication_date:desc") arr.sort((a, b) => b.publication_year - a.publication_year);
        const per = Math.min(Number(q.get("per_page") || 25), 200);
        return send(200, { meta: { count: arr.length }, results: arr.slice(0, per).map((w) => pick(w, q.get("select"))) }, headers);
      }
      return send(404, { error: "not found" });
    }

    // ---- Zotero
    if (req.headers["zotero-api-key"] !== KEY) return send(403, "Forbidden", {}, "text/plain");
    if (rate429 > 0) { rate429--; return send(429, "Too many requests", { "Retry-After": "0" }, "text/plain"); }
    const page = (arr) => { const s = Number(q.get("start") || 0), l = Number(q.get("limit") || 25); send(200, arr.slice(s, s + l), { "Total-Results": String(arr.length) }); };
    const top = () => Object.values(state.items).filter((i) => !i.data.parentItem);
    if (p === "/itemTypeFields") {
      const common = ["title", "date", "DOI", "url", "abstractNote"], T = { journalArticle: [...common, "publicationTitle", "volume", "issue", "pages"], manuscript: [...common, "manuscriptType"], book: [...common, "publisher"] };
      return T[q.get("itemType")] ? send(200, T[q.get("itemType")].map((field) => ({ field, localized: field }))) : send(400, "Invalid item type", {}, "text/plain");
    }
    if (p === "/keys/current") return send(200, { userID: 777, access: { user: { library: true, write: true }, groups: { all: { library: true, write: false }, "43": { library: true, write: true } } } });
    if (p === "/users/777/groups") return send(200, [{ id: 42, data: { name: "Lab group" } }, { id: 43, data: { name: "Writing group" } }, { id: 44, data: { name: "Hidden group" } }]);
    if (/^\/groups\/(43|44)\/items\/top$/.test(p)) return p.includes("44") ? send(403, {}) : send(200, [], { "Total-Results": "7" });
    if (p === "/users/777/items/top") return send(200, [], { "Total-Results": "5" });
    if (!p.startsWith("/groups/42/")) return send(404, "Not found", {}, "text/plain");
    const rest = p.slice("/groups/42".length);
    if (rest === "/collections" && req.method === "GET") return page(state.collections);
    // Batch update (objects with a key): only the fields sent change; each object is checked against its version.
    const batchUpdate = (arr, find) => {
      const successful = {}, failed = {};
      arr.forEach((o, i) => {
        const obj = find(o.key);
        if (!obj) { failed[i] = { key: o.key, code: 404, message: "Not found" }; return; }
        if (o.version !== obj.version || stale === o.key) { if (stale === o.key) stale = null; failed[i] = { key: o.key, code: 412, message: `Object has been modified since specified version (expected ${o.version}, found ${obj.version + 1})` }; return; }
        const { key, version, ...fields } = o;
        Object.assign(obj.data, fields); obj.version = ++state.version; successful[i] = obj;
      });
      return send(200, { successful, success: {}, unchanged: {}, failed });
    };
    if (req.method === "POST" && (rest === "/items" || rest === "/collections")) {
      const arr = JSON.parse(body);
      if (arr.length > 50) return send(413, "Too many", {}, "text/plain");
      if (arr.every((o) => o.key)) return batchUpdate(arr, (k) => (rest === "/items" ? state.items[k] : state.collections.find((c) => c.key === k)));
    }
    if (rest === "/collections" && req.method === "POST") {
      const successful = {};
      JSON.parse(body).forEach((c, i) => { const key = keyFor("NEWC", ++state.newCount); state.collections.push({ key, version: 1, meta: { numItems: 0 }, data: c }); successful[i] = { key, data: c }; });
      return send(200, { successful, success: {}, unchanged: {}, failed: {} });
    }
    if (rest === "/items/top") {
      if (q.get("format") === "versions") { const v = {}; top().forEach((i) => (v[i.key] = i.version)); return send(200, v); }
      return page(top());
    }
    if (rest === "/items" && req.method === "GET" && q.get("itemType") === "attachment") {
      const atts = [];
      Object.values(state.children).forEach((list) => list.forEach((c) => { if (c.data.itemType === "attachment") atts.push({ key: c.key, version: 1, data: c.data }); }));
      return page(atts);
    }
    if (rest === "/items" && req.method === "GET") {
      const keys = (q.get("itemKey") || "").split(",").filter(Boolean);
      if (keys.length > 50) return send(400, "Too many keys", {}, "text/plain");
      const list = keys.map((k) => state.items[k]).filter(Boolean);
      const fmt = q.get("format");
      if (fmt === "bib") {
        if (!["apa", "chicago-author-date"].includes(q.get("style"))) return send(400, "Invalid style", {}, "text/plain");
        list.sort((a, b) => ((a.data.creators[0] || {}).lastName || "").localeCompare((b.data.creators[0] || {}).lastName || ""));
        return send(200, bib(list, q.get("style")), {}, "text/html");
      }
      if (fmt === "bibtex") return send(200, "\n" + list.map((i) => `@article{${i.key.toLowerCase()},\n\ttitle = {${i.data.title}},\n}`).join("\n\n") + "\n", {}, "text/plain");
      if (fmt === "ris") return send(200, list.map((i) => `TY  - JOUR\r\nTI  - ${i.data.title}\r\nER  - \r\n`).join("\r\n"), {}, "text/plain");
      if (q.get("include") === "bib,data") {
        if (!["apa", "chicago-author-date"].includes(q.get("style"))) return send(400, "Invalid style", {}, "text/plain");
        return send(200, list.map((i) => ({ ...i, bib: bib([i], q.get("style")) })), { "Total-Results": String(list.length) });
      }
      return send(200, list, { "Total-Results": String(list.length) });
    }
    if (rest === "/items" && req.method === "POST") {
      const successful = {};
      JSON.parse(body).forEach((b, i) => { const key = keyFor("NEWI", ++state.newCount);
        if (b.itemType === "attachment") { (state.children[b.parentItem] = state.children[b.parentItem] || []).push({ key, data: { ...b, md5: null } }); successful[i] = { key }; return; }
        state.items[key] = { key, version: ++state.version, data: Object.assign({ key, tags: [], collections: [] }, b) }; successful[i] = { key }; });
      return send(200, { successful, success: {}, unchanged: {}, failed: {} });
    }
    let m = rest.match(/^\/items\/(\w+)\/file$/);
    if (m && req.method === "POST") {   // file upload: ask for permission, then (after the storage) register
      const att = Object.values(state.children).flat().find((c) => c.key === m[1]), f = Object.fromEntries(new URLSearchParams(body));
      if (!att) return send(404, "Not found", {}, "text/plain");
      if (req.headers["if-none-match"] !== "*") return send(428, "Precondition required", {}, "text/plain");
      if (att.data.md5) return send(412, "File exists", {}, "text/plain");
      if (f.upload) {
        const up = state.uploads[f.upload];
        if (!up || !up.stored) return send(400, "Not uploaded", {}, "text/plain");
        att.data.md5 = up.md5;
        return send(204);
      }
      if (state.uploadStatus) return send(state.uploadStatus, "Refused", {}, "text/plain");
      if (!/^[0-9a-f]{32}$/.test(f.md5) || !/^\d+000$/.test(f.mtime) || f.filename !== att.data.filename) return send(400, "Bad request", {}, "text/plain");
      if (att.data.parentItem === K(10)) { att.data.md5 = f.md5; return send(200, { exists: 1 }); }   // Zotero already has the same file
      state.uploads["up-" + m[1]] = { ...f, key: att.data.parentItem };
      return send(200, { url: "http://127.0.0.1:__PORT__/storage/up-" + m[1], contentType: UPLOAD_TYPE, prefix: PREFIX, suffix: SUFFIX, uploadKey: "up-" + m[1] });
    }
    m = rest.match(/^\/items\/(\w+)\/children$/);
    const isChild = (k) => Object.values(state.children).some((l) => l.some((c) => c.key === k));
    if (m) return state.items[m[1]] || isChild(m[1]) ? page(state.children[m[1]] || []) : send(404, "Not found", {}, "text/plain");
    m = rest.match(/^\/items\/(\w+)\/fulltext$/);
    if (m) {
      const FULLTEXT = { ATT22222: { content: "Page one.\r\nPage two: hope.", indexedPages: 2, totalPages: 2 }, ATT22224: { content: "Partial text.", indexedPages: 3, totalPages: 10 } };
      return FULLTEXT[m[1]] ? send(200, FULLTEXT[m[1]]) : send(404, "Not found", {}, "text/plain");
    }
    m = rest.match(/^\/items\/(\w+)$/);
    if (m && req.method === "GET") return state.items[m[1]] ? send(200, state.items[m[1]]) : send(404, "Not found", {}, "text/plain");
    if (m && req.method === "PATCH") {
      const it = state.items[m[1]];
      if (!it) return send(404, "Not found", {}, "text/plain");
      if (req.headers["if-unmodified-since-version"] !== String(it.version)) return send(412, "", {}, "text/plain");
      Object.assign(it.data, JSON.parse(body)); it.version = ++state.version;
      return send(204);
    }
    send(404, "Not found", {}, "text/plain");
  });
}).listen(0, "127.0.0.1", function () { port = this.address().port; fs.writeFileSync(portFile, String(port)); });
