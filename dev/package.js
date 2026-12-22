// Builds the two downloads of the literature-review template from the one source folder:
//   node dev/package.js
//   -> dev/dist/lit-review-template-windows.zip   (without the Mac helper)
//   -> dev/dist/lit-review-template-mac.zip       (without the Windows helper; Mac scripts marked executable)
// Leaves out anything personal or project-specific (zotero.json, notes and PDFs other than the placeholders, git data).
// No packages needed: the zip files are written by this script.
const fs = require("fs"), path = require("path"), zlib = require("zlib");

const SRC = path.resolve(__dirname, "..");
const OUT = path.join(__dirname, "dist");
const TOP = "lit-review-template"; // folder name inside the zip

const WINDOWS_ONLY = ["zotero.cmd", "setup-windows.bat", "tools/zotero.ps1"];
// zotero.sh is in both: on Windows it is the entry for Git Bash (see the file).
const MAC_ONLY = ["setup-mac.command", "tools/zotero-mac.js", "tools/zotero-core.js"];
const EXECUTABLE = ["zotero.sh", "setup-mac.command"];
const NEVER = (rel) => rel === ".git" || rel.startsWith(".git/") || rel === "dev" || rel.startsWith("dev/") || rel === ".github" || rel.startsWith(".github/") || rel === "zotero.json" || rel === ".zotero-cache.json" || rel === ".claude/settings.local.json" ||
  (rel.startsWith("notes/") && rel !== "notes/00_project_brief.md" && rel !== "notes/STATUS.md") || (rel.startsWith("pdfs/") && rel !== "pdfs/.gitkeep") ||
  /(^|\/)(\.DS_Store|Thumbs\.db)$/.test(rel) || /\.(key|dat|env)$/.test(rel);

function listFiles(dir, base = "") {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (NEVER(rel)) return [];
    return e.isDirectory() ? listFiles(path.join(dir, e.name), rel) : [rel];
  });
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

function writeZip(file, entries) { // entries: [{ name, data, mode }]
  const local = [], central = [];
  let offset = 0;
  const DOS_TIME = 0, DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // fixed date: identical builds give identical zips
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8"), packed = zlib.deflateRawSync(e.data, { level: 9 }), crc = crc32(e.data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
    h.writeUInt16LE(DOS_TIME, 10); h.writeUInt16LE(DOS_DATE, 12); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(packed.length, 18); h.writeUInt32LE(e.data.length, 22); h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
    local.push(h, name, packed);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE((3 << 8) | 20, 4); // made by Unix, so the file modes below are used
    c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10); c.writeUInt16LE(DOS_TIME, 12); c.writeUInt16LE(DOS_DATE, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(packed.length, 20); c.writeUInt32LE(e.data.length, 24);
    c.writeUInt16LE(name.length, 28); c.writeUInt16LE(0, 30); c.writeUInt16LE(0, 32); c.writeUInt16LE(0, 34); c.writeUInt16LE(0, 36);
    c.writeUInt32LE(((0o100000 | e.mode) << 16) >>> 0, 38); c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += h.length + name.length + packed.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  fs.writeFileSync(file, Buffer.concat([...local, cd, end]));
}

const all = listFiles(SRC).sort();
for (const f of [...WINDOWS_ONLY, ...MAC_ONLY, "README.md", "CLAUDE.md", "VERSION", ".claude/settings.json", "notes/STATUS.md",
  ".claude/skills/start-review/SKILL.md", ".claude/skills/find-papers/SKILL.md", ".claude/skills/screen/SKILL.md", ".claude/skills/read-paper/SKILL.md",
  ".claude/skills/synthesize/SKILL.md", ".claude/skills/cite-and-export/SKILL.md", ".claude/skills/update-template/SKILL.md", ".claude/skills/organize-library/SKILL.md", ".claude/skills/extract-data/SKILL.md"]) {
  if (!all.includes(f)) { console.error(`Missing in the template: ${f}`); process.exit(1); }
}
fs.mkdirSync(OUT, { recursive: true });
for (const [system, leaveOut] of [["windows", MAC_ONLY], ["mac", WINDOWS_ONLY]]) {
  const entries = all.filter((f) => !leaveOut.includes(f)).map((f) => {
    const data = fs.readFileSync(path.join(SRC, f));
    if (system === "mac" && /\.(sh|command|js)$/.test(f) && data.includes(13)) { console.error(`${f} has Windows line endings; a Mac cannot run it.`); process.exit(1); }
    return { name: `${TOP}/${f}`, data, mode: system === "mac" && EXECUTABLE.includes(f) ? 0o755 : 0o644 };
  });
  const file = path.join(OUT, `lit-review-template-${system}.zip`);
  writeZip(file, entries);
  console.log(`${path.relative(process.cwd(), file)}: ${entries.length} files`);
}
