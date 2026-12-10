import { inflateRawSync } from "node:zlib";
import { audit, db, nowIso } from "./db";
import { DEMO_DISABLED, isDemo } from "./demo";
import { isManager } from "./staff";

/**
 * The lab's documents for Gaya: skills, instructions, policies, SOPs and others, uploaded by the chief scientist or the
 * administrator. Gaya searches them to answer staff (and, for documents marked for everyone, customers). Documents never
 * override Gaya's safety rules: emergencies and result interpretation are handled before any document is read.
 * Replacing a document keeps the old version (archived) so the lab can show which SOP version was in force.
 */
type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });
type By = { id: string; role: string };

export const DOC_KINDS = ["sop", "policy", "instruction", "skill", "other"] as const;
export type DocKind = (typeof DOC_KINDS)[number];
export const KIND_LABEL: Record<DocKind, string> = { sop: "SOP", policy: "Policy", instruction: "Instruction", skill: "Skill", other: "Other" };
export type DocAudience = "staff" | "everyone";
export const LIMITS = { fileBytes: 3 * 1024 * 1024, chars: 300_000, unzippedBytes: 20 * 1024 * 1024, activeChars: 3_000_000 };
export const ACCEPTED = ".txt, .md, .csv or Word .docx";

export type Doc = {
  id: string; title: string; kind: DocKind; audience: DocAudience; filename: string | null; chars: number; version: number;
  active: number; replaces: string | null; uploaded_by: string; uploaded_at: string; archived_at: string | null;
};

// ── Reading files ────────────────────────────────────────────────────────────────────────────────────────────────

const decodeXml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, "&");

/** One file from a zip archive (a .docx is a zip). Reads the central directory, so data descriptors don't matter. */
export function unzipEntry(buf: Buffer, name: string): Buffer | null {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65_535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    const entry = buf.subarray(p + 46, p + 46 + nlen).toString("utf8");
    if (entry === name) {
      if (usize > LIMITS.unzippedBytes || local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) return null;
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + csize);
      if (method === 0) return Buffer.from(data);
      if (method === 8) { try { return inflateRawSync(data, { maxOutputLength: LIMITS.unzippedBytes }); } catch { return null; } }
      return null;
    }
    p += 46 + nlen + elen + clen;
  }
  return null;
}

export function docxText(buf: Buffer): string | null {
  const xml = unzipEntry(buf, "word/document.xml");
  if (!xml) return null;
  return decodeXml(xml.toString("utf8")
    .replace(/<w:tab\/>/g, "\t").replace(/<w:br[^>]*\/>/g, "\n").replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, ""));
}

/** Plain text from an uploaded file, or why it can't be read. */
export function textFromFile(filename: string, bytes: Buffer): { ok: true; text: string } | Fail {
  const ext = filename.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? "";
  if (bytes.length === 0) return fail("That file is empty.");
  if (bytes.length > LIMITS.fileBytes) return fail("That file is larger than 3 MB. Split it into smaller documents.");
  let text: string | null;
  if ([".txt", ".md", ".csv"].includes(ext)) {
    text = bytes.toString("utf8").replace(/^﻿/, "");
    if (text.includes("\u0000")) return fail("That file isn't plain text.");
  } else if (ext === ".docx") {
    if (bytes.readUInt32LE(0) !== 0x04034b50) return fail("That isn't a Word .docx file.");
    text = docxText(bytes);
    if (text === null) return fail("That Word file couldn't be read. Save it again as .docx and retry.");
  } else if (ext === ".pdf") {
    return fail("PDFs can't be read yet. Open it, save it as Word (.docx) or text (.txt), then upload that.");
  } else {
    return fail(`Upload a ${ACCEPTED} file.`);
  }
  text = text.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length < 20) return fail("There's almost no text in that file.");
  if (text.length > LIMITS.chars) return fail(`That document has more than ${LIMITS.chars.toLocaleString()} characters. Split it into smaller documents.`);
  return { ok: true, text };
}

// ── Saving ───────────────────────────────────────────────────────────────────────────────────────────────────────

function nextDocId(): string {
  const n = (db().prepare("SELECT COUNT(*) n FROM lab_documents").get() as { n: number }).n;
  return `DOC-${String(n + 1).padStart(3, "0")}`;
}

export function chunk(text: string, size = 900): string[] {
  const out: string[] = [];
  let cur = "";
  for (const para of text.split(/\n{2,}|\n(?=\s*(?:\d+[.)]|[-•*])\s)/)) {
    const p = para.trim();
    if (!p) continue;
    if (cur && cur.length + p.length + 2 > size) { out.push(cur); cur = ""; }
    if (p.length > size) { for (let i = 0; i < p.length; i += size) out.push(p.slice(i, i + size)); continue; }
    cur = cur ? `${cur}\n\n${p}` : p;
  }
  if (cur) out.push(cur);
  return out;
}

export function saveDocument(input: { title: string; kind: string; audience: string; filename?: string; text: string; replaces?: string }, by: By): { ok: true; id: string; version: number } | Fail {
  if (isDemo()) return fail(DEMO_DISABLED);
  if (!isManager(by)) return fail("Only a chief scientist or administrator can add documents for Gaya.");
  const title = input.title.replace(/\s+/g, " ").trim();
  if (title.length < 3 || title.length > 120) return fail("Give the document a title of 3-120 characters.");
  if (!DOC_KINDS.includes(input.kind as DocKind)) return fail("Choose what kind of document this is.");
  if (input.audience !== "staff" && input.audience !== "everyone") return fail("Choose who Gaya may share it with.");
  const text = input.text.trim();
  if (text.length < 20) return fail("There's almost no text in that document.");
  if (text.length > LIMITS.chars) return fail("That document is too long. Split it into smaller documents.");
  let version = 1;
  let old: Doc | undefined;
  if (input.replaces) {
    old = db().prepare("SELECT * FROM lab_documents WHERE id = ? AND active = 1").get(input.replaces) as Doc | undefined;
    if (!old) return fail("The document you're replacing isn't in use any more.");
    version = old.version + 1;
  }
  const total = (db().prepare("SELECT COALESCE(SUM(chars),0) n FROM lab_documents WHERE active = 1").get() as { n: number }).n - (old?.chars ?? 0);
  if (total + text.length > LIMITS.activeChars) return fail("Gaya's library is full (3 million characters). Archive documents that are no longer in use first.");
  const id = nextDocId(), at = nowIso(), d = db();
  d.exec("BEGIN");
  try {
    if (old) d.prepare("UPDATE lab_documents SET active = 0, archived_by = ?, archived_at = ? WHERE id = ?").run(by.id, at, old.id);
    d.prepare(`INSERT INTO lab_documents (id, title, kind, audience, filename, body, chars, version, active, replaces, uploaded_by, uploaded_at)
      VALUES (?,?,?,?,?,?,?,?,1,?,?,?)`).run(id, title, input.kind, input.audience, input.filename?.slice(0, 160) ?? null, text, text.length, version, old?.id ?? null, by.id, at);
    const ins = d.prepare("INSERT INTO lab_doc_chunks (doc_id, n, text) VALUES (?,?,?)");
    chunk(text).forEach((c, i) => ins.run(id, i, c));
    d.exec("COMMIT");
  } catch (e) { d.exec("ROLLBACK"); throw e; }
  audit({ type: "human", id: by.id }, old ? "document.replaced" : "document.added",
    `${KIND_LABEL[input.kind as DocKind]} "${title}" v${version} (${text.length.toLocaleString()} characters, ${input.audience === "everyone" ? "staff and customers" : "staff only"})${old ? `, replacing ${old.id}` : ""}`, "document", id);
  return { ok: true, id, version };
}

export function archiveDocument(id: string, by: By): { ok: true } | Fail {
  if (isDemo()) return fail(DEMO_DISABLED);
  if (!isManager(by)) return fail("Only a chief scientist or administrator can archive documents.");
  const doc = db().prepare("SELECT title, version FROM lab_documents WHERE id = ? AND active = 1").get(id) as { title: string; version: number } | undefined;
  if (!doc) return fail("That document isn't in use.");
  db().prepare("UPDATE lab_documents SET active = 0, archived_by = ?, archived_at = ? WHERE id = ?").run(by.id, nowIso(), id);
  audit({ type: "human", id: by.id }, "document.archived", `"${doc.title}" v${doc.version} archived; Gaya no longer uses it`, "document", id);
  return { ok: true };
}

const plain = <T,>(rows: unknown[]) => rows.map((r) => ({ ...(r as object) })) as T[];
export const documents = (active = true) =>
  plain<Doc>(db().prepare(`SELECT id, title, kind, audience, filename, chars, version, active, replaces, uploaded_by, uploaded_at, archived_at
    FROM lab_documents WHERE active = ? ORDER BY kind, title`).all(active ? 1 : 0));
export const documentText = (id: string) =>
  db().prepare("SELECT id, title, kind, audience, version, body, uploaded_at, active FROM lab_documents WHERE id = ?").get(id) as
    (Pick<Doc, "id" | "title" | "kind" | "audience" | "version" | "uploaded_at" | "active"> & { body: string }) | undefined;

// ── Searching ────────────────────────────────────────────────────────────────────────────────────────────────────

const STOP = new Set("the and for are was were you your our with that this what when where which who how can could should would does did do have has had not but from into about than then them they their there here please tell want need just like also any all one get got may might will shall its it's i'm lab".split(" "));
const stem = (w: string) => w.replace(/(ings?|ed|es|s)$/, "").slice(0, 12);
export const terms = (s: string) => [...new Set(s.toLowerCase().replace(/[’']/g, "'").match(/[a-z0-9]+/g)?.filter((w) => w.length >= 3 && !STOP.has(w)).map(stem) ?? [])];

export type Hit = { doc_id: string; title: string; kind: DocKind; version: number; text: string; score: number; matched: number };

/** The best passages for a question. Customers only ever see documents marked for everyone. */
export function searchDocs(question: string, who: "staff" | "customer", limit = 3): Hit[] {
  const q = terms(question);
  if (!q.length) return [];
  const rows = db().prepare(`SELECT c.doc_id, c.text, d.title, d.kind, d.version FROM lab_doc_chunks c JOIN lab_documents d ON d.id = c.doc_id
    WHERE d.active = 1 ${who === "customer" ? "AND d.audience = 'everyone'" : ""}`).all() as { doc_id: string; text: string; title: string; kind: DocKind; version: number }[];
  if (!rows.length) return [];
  const sets = rows.map((r) => new Set(terms(`${r.title} ${r.text}`)));
  const df = new Map(q.map((t) => [t, sets.filter((s) => s.has(t)).length]));
  const need = Math.min(2, q.length);
  const hits: Hit[] = [];
  rows.forEach((r, i) => {
    const matched = q.filter((t) => sets[i].has(t));
    if (matched.length < need || matched.length / q.length < 0.5) return;
    const titleTerms = new Set(terms(r.title));
    const score = matched.reduce((s, t) => s + Math.log(1 + rows.length / (df.get(t) || 1)) * (titleTerms.has(t) ? 1.5 : 1), 0);
    hits.push({ doc_id: r.doc_id, title: r.title, kind: r.kind, version: r.version, text: r.text, score, matched: matched.length });
  });
  hits.sort((a, b) => b.score - a.score);
  const seen = new Map<string, number>();
  return hits.filter((h) => { const n = seen.get(h.doc_id) ?? 0; seen.set(h.doc_id, n + 1); return n < 2; }).slice(0, limit);
}

export const citation = (h: Pick<Hit, "kind" | "title" | "version">) => `${KIND_LABEL[h.kind]}: ${h.title} (v${h.version})`;
