import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

type DocData = ApiResponse<typeof api, "getDocument">;
type Term = DocData["terms"][number];
type Tab = "shelf" | "read" | "dict" | "marks";

interface Chapter {
title: string;
paragraphs: string[];
}

const HEADING_PATTERNS: RegExp[] = [
/^#{1,3}\s+\S/,
/^第[0-9一二三四五六七八九十百零两]+[章节卷篇部条回]\s*[、.．:：]?\s*\S*/,
/^[一二三四五六七八九十]+[、.．]\s*\S/,
  /^【[^】]{1,30}】$/, 
/^(总则|附则|前言|序言|引言|结语|尾声|附录[一二三四五六七八九十0-9]*|名词解释|术语表)$/,
];

function isHeading(line: string): boolean {
const t = line.trim();
if (!t || t.length > 60) return false;
return HEADING_PATTERNS.some((re) => re.test(t));
}

function parseChapters(body: string, docTitle: string): Chapter[] {
const chapters: Chapter[] = [];
let current: Chapter | null = null;
for (const raw of body.split(/\r?\n/)) {
const line = raw.trim();
if (!line) continue;
if (isHeading(line)) {
current = { title: line.replace(/^#+\s*/, ""), paragraphs: []};
chapters.push(current);
} else {
if (!current) {
current = { title: "开篇", paragraphs: []};
chapters.push(current);
}
if (current.title === "开篇" && current.paragraphs.length === 0 && line === docTitle) continue;
current.paragraphs.push(line);
}
}
const nonEmpty = chapters.filter((c) => c.paragraphs.length > 0 || chapters.length === 1);
if (nonEmpty.length === 1 && nonEmpty[0]?.title === "开篇" && (nonEmpty[0]?.paragraphs.length?? 0) > 6) {
const paras = nonEmpty[0].paragraphs;
const chunked: Chapter[] = [];
for (let i = 0; i < paras.length; i += 6) {
chunked.push({ title: `第${chunked.length + 1}节`, paragraphs: paras.slice(i, i + 6)});
}
return chunked;
}
return nonEmpty.length? nonEmpty: [{ title: "全文", paragraphs: []}];
}

function countExtractable(body: string): number {
const set = new Set<string>();
const re = /[【「]([^】」]{1,16})[】」]\s*[：:]\s*[^\n]{2,200}/g;
let m: RegExpExecArray | null;
while ((m = re.exec(body))!== null) if (m[1]) set.add(m[1].trim());
return set.size;
}

function errText(e: unknown): string {
return e instanceof Error? e.message: "操作失败，请重试。";
}

const FONT_SIZES = [16, 18, 20, 22];

export function App() {
const queryClient = useQueryClient();
const [tab, setTab] = useState<Tab>("read");
const [docId, setDocId] = useState<number | null>(null);
const [chapterIdx, setChapterIdx] = useState(0);
const [fontStep, setFontStep] = useState(1);
const [showToc, setShowToc] = useState(false);
const [showSearch, setShowSearch] = useState(false);
const [searchQ, setSearchQ] = useState("");
const [highlightQ, setHighlightQ] = useState("");
const [activeTerm, setActiveTerm] = useState<Term | null>(null);
const [notice, setNotice] = useState("");
const [showNew, setShowNew] = useState(false);
const [newTitle, setNewTitle] = useState("");
const [newBody, setNewBody] = useState("");
const [newError, setNewError] = useState("");
const [confirmDeleteDoc, setConfirmDeleteDoc] = useState<number | null>(null);
const [confirmClear, setConfirmClear] = useState(false);
const [showBookmarkForm, setShowBookmarkForm] = useState(false);
const [bookmarkNote, setBookmarkNote] = useState("");
const [dictFilter, setDictFilter] = useState("");
const [termName, setTermName] = useState("");
const [termDef, setTermDef] = useState("");
const [termError, setTermError] = useState("");
const [editingTermId, setEditingTermId] = useState<number | null>(null);
const [confirmDeleteTerm, setConfirmDeleteTerm] = useState<number | null>(null);
const [editingDoc, setEditingDoc] = useState(false);
const [editTitle, setEditTitle] = useState("");
const [editBody, setEditBody] = useState("");
const loadedDocRef = useRef<number | null>(null);

const docsQuery = useQuery({ queryKey: ["documents"], queryFn: () => api.listDocuments({})});
const docs = docsQuery.data?.documents?? [];

useEffect(() => {
if (docId === null && docs.length > 0) setDocId(docs[0]?.id?? null);
}, [docs, docId]);

const docQuery = useQuery({
queryKey: ["document", docId],
queryFn: () => api.getDocument({ id: docId as number}),
enabled: docId!== null,
});
const docData = docQuery.data;
const doc = docData?.document;
const terms = useMemo(() => docData?.terms?? [], [docData]);
const bookmarks = docData?.bookmarks?? [];

const chapters = useMemo(
() => (doc? parseChapters(doc.body, doc.title): []),
[doc],
);
const safeChapterIdx = Math.min(chapterIdx, Math.max(0, chapters.length - 1));
const chapter = chapters[safeChapterIdx];

useEffect(() => {
if (doc && loadedDocRef.current!== doc.id) {
loadedDocRef.current = doc.id;
setChapterIdx(Math.min(doc.currentChapter, Math.max(0, chapters.length - 1)));
}
}, [doc, chapters.length]);

const invalidate = () => {
void queryClient.invalidateQueries({ queryKey: ["documents"]});
void queryClient.invalidateQueries({ queryKey: ["document"]});
};

const saveProgress = useMutation({
mutationFn: (args: { id: number; chapterIndex: number}) => api.saveProgress(args),
onError: () => {},
});

const goChapter = (idx: number) => {
const clamped = Math.max(0, Math.min(idx, chapters.length - 1));
setChapterIdx(clamped);
setShowToc(false);
if (doc) saveProgress.mutate({ id: doc.id, chapterIndex: clamped});
window.scrollTo({ top: 0, behavior: "smooth"});
};

const openDoc = (id: number) => {
loadedDocRef.current = null;
setDocId(id);
setChapterIdx(0);
setHighlightQ("");
setTab("read");
};

const createDoc = useMutation({
mutationFn: () => api.createDocument({ title: newTitle.trim(), body: newBody.trim()}),
onSuccess: (res) => {
setNewTitle("");
setNewBody("");
setShowNew(false);
setNotice(res.termCount > 0? `已保存，并自动提取 ${res.termCount} 条术语进词典。`: "已保存，开始阅读吧。");
invalidate();
openDoc(res.id);
},
onError: (e) => setNewError(errText(e)),
});

const updateDoc = useMutation({
mutationFn: () => api.updateDocument({ id: docId as number, title: editTitle.trim(), body: editBody.trim()}),
onSuccess: (res) => {
setEditingDoc(false);
setNotice(res.addedTerms > 0? `已保存，补提取 ${res.addedTerms} 条新术语。`: "已保存。");
invalidate();
},
onError: (e) => setNotice(errText(e)),
});

const deleteDoc = useMutation({
mutationFn: (id: number) => api.deleteDocument({ id}),
onSuccess: (_res, id) => {
setConfirmDeleteDoc(null);
if (docId === id) {
loadedDocRef.current = null;
setDocId(null);
}
setNotice("文稿已删除。");
invalidate();
},
onError: (e) => setNotice(errText(e)),
});

const clearAll = useMutation({
mutationFn: () => api.clearAll({}),
onSuccess: () => {
setConfirmClear(false);
loadedDocRef.current = null;
setDocId(null);
setNotice("书架已清空。可以粘贴自己的规则，或重新载入示例。");
invalidate();
},
onError: (e) => setNotice(errText(e)),
});

const loadExample = useMutation({
mutationFn: () => api.loadExample({}),
onSuccess: (res) => {
setNotice("示例已载入。");
invalidate();
openDoc(res.id);
},
onError: (e) => setNotice(errText(e)),
});

const addBookmark = useMutation({
mutationFn: () =>
api.addBookmark({
docId: docId as number,
chapterIndex: safeChapterIdx,
chapterTitle: chapter?.title?? "",
snippet: (chapter?.paragraphs[0]?? "").slice(0, 120),
note: bookmarkNote.trim(),
}),
onSuccess: () => {
setShowBookmarkForm(false);
setBookmarkNote("");
setNotice("书签已加上，在「书签」页签里随时跳回。");
invalidate();
},
onError: (e) => setNotice(errText(e)),
});

const deleteBookmark = useMutation({
mutationFn: (id: number) => api.deleteBookmark({ id}),
onSuccess: () => invalidate(),
onError: (e) => setNotice(errText(e)),
});

const saveTerm = useMutation({
mutationFn: async () =>
editingTermId!== null
? await api.updateTerm({ id: editingTermId, term: termName.trim(), definition: termDef.trim()})
: await api.addTerm({ docId: docId as number, term: termName.trim(), definition: termDef.trim()}),
onSuccess: () => {
setTermName("");
setTermDef("");
setEditingTermId(null);
setTermError("");
setNotice("词条已保存，正文里这个词现在可点了。");
invalidate();
},
onError: (e) => setTermError(errText(e)),
});

const deleteTerm = useMutation({
mutationFn: (id: number) => api.deleteTerm({ id}),
onSuccess: () => {
setConfirmDeleteTerm(null);
invalidate();
},
onError: (e) => setNotice(errText(e)),
});

const extract = useMutation({
mutationFn: () => api.extractTerms({ docId: docId as number}),
onSuccess: (res) => {
setNotice(res.added > 0? `新提取 ${res.added} 条术语。`: "没有发现新的【术语】：释义 词条。");
invalidate();
},
onError: (e) => setNotice(errText(e)),
});

const sortedTerms = useMemo(
() => [...terms].sort((a, b) => b.term.length - a.term.length),
[terms],
);

const renderRich = (text: string): ReactNode[] => {
const nodes: ReactNode[] = [];
let buf = "";
let i = 0;
let key = 0;
const flush = () => {
if (buf) {
nodes.push(<span key={key++}>{buf}</span>);
buf = "";
}
};
while (i < text.length) {
if (highlightQ && text.startsWith(highlightQ, i)) {
flush();
nodes.push(<mark key={key++}>{highlightQ}</mark>);
i += highlightQ.length;
continue;
}
const hit = sortedTerms.find((t) => t.term && text.startsWith(t.term, i));
if (hit) {
flush();
const termObj = hit;
nodes.push(
<button
key={key++}
type="button"
className="term-link"
aria-label={`查看术语 ${termObj.term} 的释义`}
onClick={() => setActiveTerm(termObj)}
>
{termObj.term}
</button>,
);
i += termObj.term.length;
continue;
}
buf += text[i];
i += 1;
}
flush();
return nodes;
};

const searchResults = useMemo(() => {
const q = searchQ.trim();
if (!q) return [];
const out: { chapterIndex: number; chapterTitle: string; snippet: string}[] = [];
chapters.forEach((c, ci) => {
for (const p of c.paragraphs) {
const at = p.indexOf(q);
if (at >= 0) {
out.push({
chapterIndex: ci,
chapterTitle: c.title,
snippet: (at > 18? "…": "") + p.slice(Math.max(0, at - 18), at + q.length + 42) + "…",
});
if (out.length >= 50) return;
}
}
});
return out;
}, [searchQ, chapters]);

const firstOccurrence = (term: string): number => {
const idx = chapters.findIndex((c) => c.paragraphs.some((p) => p.includes(term)));
return idx >= 0? idx: 0;
};

const occurrenceCount = (term: string): number => {
if (!doc ||!term) return 0;
return doc.body.split(term).length - 1;
};

const progressPct = chapters.length? Math.round(((safeChapterIdx + 1) / chapters.length) * 100): 0;
const hasExample = docs.some((d) => d.isExample);
const fontSize = FONT_SIZES[fontStep]?? 18;

const submitNew = () => {
if (!newBody.trim()) {
setNewError("请先把规则设定文本粘贴到下面的框里。");
return;
}
setNewError("");
createDoc.mutate();
};

const submitTerm = () => {
if (!termName.trim()) {
setTermError("请填写术语名称。");
return;
}
if (!termDef.trim()) {
setTermError("请填写释义。");
return;
}
setTermError("");
saveTerm.mutate();
};

const tabBtn = (t: Tab, label: string) => (
<button
key={t}
type="button"
aria-label={`切换到${label}`}
aria-pressed={tab === t}
onClick={() => setTab(t)}
className={`flex-1 py-2 text-sm ${tab === t? "font-bold text-[var(--seal)]": "text-[var(--dim)]"}`}
>
{label}
{t === "dict" && terms.length > 0? ` ${terms.length}`: ""}
{t === "marks" && bookmarks.length > 0? ` ${bookmarks.length}`: ""}
</button>
);

return (
<div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
<SafeAreaTopScrim backgroundColor="var(--bg)" />

{/* 顶部条 */}
<header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]/95 pt-safe backdrop-blur">
<div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-2.5">
<span
aria-hidden
className="font-read flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[var(--seal)] text-lg font-bold text-white"
>
规
</span>
<div className="min-w-0 flex-1">
<p className="font-read truncate text-base font-bold leading-tight">
{tab === "shelf"? "书架": doc? doc.title: "规则设定阅读器"}
</p>
<p className="truncate text-xs text-[var(--dim)]">
{doc && tab!== "shelf"
? `第 ${safeChapterIdx + 1} / ${chapters.length} 章 · 已读 ${progressPct}%`
: `共 ${docs.length} 篇文稿`}
</p>
</div>
{tab === "read" && doc && (
<div className="flex shrink-0 items-center gap-1">
<button type="button" aria-label="减小字号" className="px-2 text-sm text-[var(--dim)]"
onClick={() => setFontStep((s) => Math.max(0, s - 1))}>A-</button>
<button type="button" aria-label="增大字号" className="px-2 text-base text-[var(--dim)]"
onClick={() => setFontStep((s) => Math.min(FONT_SIZES.length - 1, s + 1))}>A+</button>
</div>
)}
</div>
{tab === "read" && doc && (
<div className="h-1 bg-[var(--surface-2)]" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100} aria-label="阅读进度">
<div className="h-full bg-[var(--teal)] transition-all" style={{ width: `${progressPct}%`}} />
</div>
)}
</header>

<main className="mx-auto max-w-3xl px-4 pb-28 pt-4">
{notice && (
<div role="status" className="mb-4 flex items-start justify-between gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-sm">
<span>{notice}</span>
<button type="button" aria-label="关闭提示" className="shrink-0 text-[var(--dim)]" onClick={() => setNotice("")}>✕</button>
</div>
)}

{docsQuery.isPending && <p className="py-16 text-center text-sm text-[var(--dim)]">正在打开书架…</p>}
{docsQuery.error && (
<div className="py-16 text-center">
<p className="text-sm text-[var(--seal)]">书架打开失败：{errText(docsQuery.error)}</p>
<button type="button" className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2 text-sm text-[var(--on-accent)]"
onClick={() => void docsQuery.refetch()}>重试</button>
</div>
)}

{/* ---------- 书架 ---------- */}
{!docsQuery.isPending && tab === "shelf" && (
<section>
<p className="text-sm leading-relaxed text-[var(--dim)]">
把规则设定、世界观守则、怪谈条文粘贴进来，自动按「第一章 / 一、 / 【标题】」重组章节；
文中写成【术语】：释义 的词条会进词典，正文里变成可点的链接。
</p>

<button
type="button"
aria-label={showNew? "收起粘贴表单": "粘贴新的规则设定"}
onClick={() => setShowNew((v) =>!v)}
className="mt-4 w-full rounded-[var(--radius)] bg-[var(--accent)] py-3 text-base font-bold text-[var(--on-accent)]"
>
{showNew? "收起": "＋ 粘贴新的规则设定"}
</button>

{showNew && (
<div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
<label htmlFor="new-title" className="text-sm font-bold">标题（可空，自动取首行）</label>
<input
id="new-title"
{...FIELDS.createDocument.title}
value={newTitle}
onChange={(e) => setNewTitle(e.target.value)}
placeholder="例如：雾港守则"
className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base"
/>
<label htmlFor="new-body" className="mt-4 block text-sm font-bold">规则文本</label>
<textarea
id="new-body" {...FIELDS.createDocument.body}
aria-label="规则文本"
value={newBody}
onChange={(e) => setNewBody(e.target.value)}
rows={10}
placeholder={"把整篇规则粘贴到这里…\n\n第一章 总则\n【术语】：释义写在这里，正文提到术语时可点。"}
className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base leading-relaxed"
/>
{newBody.trim() && (
<p className="mt-2 text-xs text-[var(--dim)]">
{newBody.trim().length} 字 · 预计 {parseChapters(newBody, newTitle).length} 章 · 可提取术语 {countExtractable(newBody)} 条
</p>
)}
{newError && <p role="alert" className="mt-2 text-sm text-[var(--seal)]">{newError}</p>}
<button
type="button"
aria-label="保存并开始阅读"
disabled={createDoc.isPending}
onClick={submitNew}
className="mt-3 w-full rounded-[var(--radius)] bg-[var(--seal)] py-3 font-bold text-white disabled:opacity-50"
>
{createDoc.isPending? "保存中…": "保存并开始阅读"}
</button>
</div>
)}

<div className="mt-6 space-y-3">
{docs.map((d) => {
const pct = d.chapterCount? Math.round(((Math.min(d.currentChapter, d.chapterCount - 1) + 1) / d.chapterCount) * 100): 0;
return (
<article key={d.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
<div className="flex items-start gap-2">
<h2 className="font-read min-w-0 flex-1 text-lg font-bold leading-snug">{d.title}</h2>
{d.isExample && (
<span className="shrink-0 rounded-full border border-[var(--seal)] px-2 py-0.5 text-xs text-[var(--seal)]">示例</span>
)}
</div>
<p className="mt-1.5 text-xs text-[var(--dim)]">
{d.chapterCount} 章 · {d.charCount} 字 · 术语 {d.termCount} · 书签 {d.bookmarkCount}
</p>
<div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]">
<div className="h-full bg-[var(--teal)]" style={{ width: `${pct}%`}} />
</div>
<p className="mt-1 text-xs text-[var(--dim)]">读到第 {Math.min(d.currentChapter + 1, d.chapterCount)} 章 · {pct}%</p>
{confirmDeleteDoc === d.id? (
<div className="mt-3 flex items-center gap-2 text-sm">
<span className="flex-1">删除这篇及其术语、书签？</span>
<button type="button" aria-label={`确认删除 ${d.title}`}
className="rounded-full bg-[var(--seal)] px-4 py-1.5 font-bold text-white"
onClick={() => deleteDoc.mutate(d.id)}>确认删除</button>
<button type="button" aria-label="取消删除"
className="rounded-full border border-[var(--border)] px-4 py-1.5"
onClick={() => setConfirmDeleteDoc(null)}>取消</button>
</div>
): (
<div className="mt-3 flex gap-2">
<button type="button" aria-label={`阅读 ${d.title}`}
className="flex-1 rounded-full bg-[var(--accent)] py-2 text-sm font-bold text-[var(--on-accent)]"
onClick={() => openDoc(d.id)}>
{d.currentChapter > 0? "继续阅读": "开始阅读"}
</button>
<button type="button" aria-label={`删除 ${d.title}`}
className="rounded-full border border-[var(--border)] px-4 py-2 text-sm text-[var(--dim)]"
onClick={() => setConfirmDeleteDoc(d.id)}>删除</button>
</div>
)}
</article>
);
})}
{docs.length === 0 && (
<div className="rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-10 text-center">
<p className="font-read text-lg font-bold">书架是空的</p>
<p className="mt-1.5 text-sm text-[var(--dim)]">粘贴你自己的规则设定，或先载入原创示例看看效果。</p>
</div>
)}
</div>

<div className="mt-8 flex flex-wrap gap-2">
{!hasExample && (
<button type="button" aria-label="载入示例规则"
className="rounded-full border border-[var(--seal)] px-4 py-2 text-sm font-bold text-[var(--seal)]"
disabled={loadExample.isPending}
onClick={() => loadExample.mutate()}>
载入示例《雾港守则》
</button>
)}
{docs.length > 0 &&!confirmClear && (
<button type="button" aria-label="清空全部文稿"
className="rounded-full border border-[var(--border)] px-4 py-2 text-sm text-[var(--dim)]"
onClick={() => setConfirmClear(true)}>
清空全部（含示例）
</button>
)}
{confirmClear && (
<>
<span className="w-full text-sm">确定清空书架？全部文稿、术语、书签都会删除。</span>
<button type="button" aria-label="确认清空全部"
className="rounded-full bg-[var(--seal)] px-4 py-2 text-sm font-bold text-white"
onClick={() => clearAll.mutate()}>确认清空</button>
<button type="button" aria-label="取消清空"
className="rounded-full border border-[var(--border)] px-4 py-2 text-sm"
onClick={() => setConfirmClear(false)}>取消</button>
</>
)}
</div>
</section>
)}

{/* ---------- 阅读 ---------- */}
{!docsQuery.isPending && tab === "read" && (
<section>
{!doc && (
<div className="py-14 text-center">
<p className="font-read text-xl font-bold">还没有打开的文稿</p>
<p className="mt-2 text-sm text-[var(--dim)]">去书架粘贴一篇规则，或载入原创示例。</p>
<div className="mt-5 flex justify-center gap-2">
<button type="button" aria-label="去书架" className="rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--on-accent)]"
onClick={() => setTab("shelf")}>去书架</button>
{!hasExample && (
<button type="button" aria-label="载入示例规则" className="rounded-full border border-[var(--seal)] px-5 py-2.5 font-bold text-[var(--seal)]"
onClick={() => loadExample.mutate()}>载入示例</button>
)}
</div>
</div>
)}

{doc && chapter && (
<>
<div className="flex flex-wrap gap-2">
<button type="button" aria-label="打开章节目录"
className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold"
onClick={() => setShowToc((v) =>!v)}>目录 · {chapters.length} 章</button>
<button type="button" aria-label="全文搜索"
className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold"
onClick={() => setShowSearch((v) =>!v)}>搜索</button>
<button type="button" aria-label="为本章加书签"
className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold"
onClick={() => setShowBookmarkForm((v) =>!v)}>加书签</button>
<button type="button" aria-label="编辑原文"
className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--dim)]"
onClick={() => { setEditTitle(doc.title); setEditBody(doc.body); setEditingDoc((v) =>!v);}}>编辑原文</button>
{highlightQ && (
<button type="button" aria-label="清除搜索高亮"
className="rounded-full border border-[var(--teal)] px-4 py-2 text-sm text-[var(--teal)]"
onClick={() => setHighlightQ("")}>清除高亮「{highlightQ}」</button>
)}
</div>

{showToc && (
<nav aria-label="章节目录" className="mt-3 overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
{chapters.map((c, i) => (
<button key={i} type="button" aria-label={`跳到${c.title}`}
onClick={() => goChapter(i)}
className={`flex w-full items-center gap-3 border-b border-[var(--border)] px-4 py-3 text-left last:border-b-0 ${i === safeChapterIdx? "bg-[var(--surface-2)] font-bold": ""}`}>
<span className="w-8 shrink-0 text-xs text-[var(--dim)]">{String(i + 1).padStart(2, "0")}</span>
<span className="font-read flex-1">{c.title}</span>
{i === safeChapterIdx && <span className="text-xs text-[var(--seal)]">正在读</span>}
{bookmarks.some((b) => b.chapterIndex === i) && <span aria-label="本章有书签" className="text-xs text-[var(--teal)]">书签</span>}
</button>
))}
</nav>
)}

{showSearch && (
<div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
<label htmlFor="search-q" className="text-sm font-bold">在《{doc.title}》里搜索</label>
<input id="search-q" aria-label="搜索关键词" value={searchQ}
onChange={(e) => setSearchQ(e.target.value)}
placeholder="输入关键词，如：信号灯"
className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base" />
{searchQ.trim() && (
<p className="mt-2 text-xs text-[var(--dim)]">找到 {searchResults.length} 处{searchResults.length >= 50? "（只显示前 50 处）": ""}</p>
)}
<div className="mt-2 space-y-1">
{searchResults.map((r, i) => (
<button key={i} type="button" aria-label={`跳到${r.chapterTitle}的搜索结果`}
className="block w-full rounded-lg px-3 py-2.5 text-left hover:bg-[var(--surface-2)]"
onClick={() => { setHighlightQ(searchQ.trim()); setShowSearch(false); goChapter(r.chapterIndex);}}>
<span className="text-xs font-bold text-[var(--teal)]">{r.chapterTitle}</span>
<span className="mt-0.5 block text-sm leading-relaxed">{r.snippet}</span>
</button>
))}
{searchQ.trim() && searchResults.length === 0 && (
<p className="py-3 text-sm text-[var(--dim)]">没有找到「{searchQ.trim()}」。</p>
)}
</div>
</div>
)}

{showBookmarkForm && (
<div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
<p className="text-sm font-bold">给「{chapter.title}」加书签</p>
<label htmlFor="bookmark-note" className="mt-2 block text-xs text-[var(--dim)]">备注（可空）</label>
<input id="bookmark-note" {...FIELDS.addBookmark.note} value={bookmarkNote}
onChange={(e) => setBookmarkNote(e.target.value)}
placeholder="例如：这条规则后面要回收"
className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base" />
<button type="button" aria-label="确认添加书签" disabled={addBookmark.isPending}
className="mt-3 w-full rounded-[var(--radius)] bg-[var(--teal)] py-2.5 font-bold text-white disabled:opacity-50"
onClick={() => addBookmark.mutate()}>
{addBookmark.isPending? "添加中…": "确认添加"}
</button>
</div>
)}

{editingDoc && (
<div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
<label htmlFor="edit-title" className="text-sm font-bold">标题</label>
<input id="edit-title" {...FIELDS.updateDocument.title} value={editTitle}
onChange={(e) => setEditTitle(e.target.value)}
className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base" />
<label htmlFor="edit-body" className="mt-3 block text-sm font-bold">全文</label>
<textarea id="edit-body" {...FIELDS.updateDocument.body} aria-label="编辑全文" value={editBody}
onChange={(e) => setEditBody(e.target.value)} rows={12}
className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base leading-relaxed" />
<div className="mt-3 flex gap-2">
<button type="button" aria-label="保存修改" disabled={updateDoc.isPending}
className="flex-1 rounded-[var(--radius)] bg-[var(--accent)] py-2.5 font-bold text-[var(--on-accent)] disabled:opacity-50"
onClick={() => {
if (!editTitle.trim() ||!editBody.trim()) { setNotice("标题和正文都不能为空。"); return;}
updateDoc.mutate();
}}>
{updateDoc.isPending? "保存中…": "保存修改"}
</button>
<button type="button" aria-label="取消编辑"
className="rounded-[var(--radius)] border border-[var(--border)] px-5 py-2.5"
onClick={() => setEditingDoc(false)}>取消</button>
</div>
</div>
)}

<article className="mt-5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-5 py-6 sm:px-8">
<p className="text-xs tracking-widest text-[var(--dim)]">
{doc.title} · 第 {safeChapterIdx + 1} 章 / 共 {chapters.length} 章
</p>
<h1 className="font-read mt-2 text-3xl font-bold leading-snug">{chapter.title}</h1>
<div className="mt-3 h-0.5 w-14 bg-[var(--seal)]" aria-hidden />
<div className="font-read mt-5 space-y-4" style={{ fontSize, lineHeight: 1.95}}>
{chapter.paragraphs.map((p, i) => (
<p key={i} className="indent-[2em]">{renderRich(p)}</p>
))}
{chapter.paragraphs.length === 0 && <p className="text-[var(--dim)]">本章暂无正文。</p>}
</div>
{terms.length > 0 && (
<p className="mt-6 border-t border-[var(--border)] pt-3 text-xs text-[var(--dim)]">
红色虚线词是词典术语，点一下看释义。
</p>
)}
</article>

<div className="mt-4 flex items-center gap-2">
<button type="button" aria-label="上一章" disabled={safeChapterIdx === 0}
className="flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] py-3 font-bold disabled:opacity-40"
onClick={() => goChapter(safeChapterIdx - 1)}>← 上一章</button>
<span className="shrink-0 text-sm text-[var(--dim)]">{safeChapterIdx + 1} / {chapters.length}</span>
<button type="button" aria-label="下一章" disabled={safeChapterIdx >= chapters.length - 1}
className="flex-1 rounded-[var(--radius)] bg-[var(--accent)] py-3 font-bold text-[var(--on-accent)] disabled:opacity-40"
onClick={() => goChapter(safeChapterIdx + 1)}>下一章 →</button>
</div>
</>
)}
</section>
)}

{/* ---------- 词典 ---------- */}
{!docsQuery.isPending && tab === "dict" && (
<section>
{!doc? (
<p className="py-14 text-center text-sm text-[var(--dim)]">先在书架打开一篇文稿，词典会跟着文稿走。</p>
): (
<>
<p className="text-sm text-[var(--dim)]">
《{doc.title}》的术语词典。正文里出现这些词会自动变成红色链接；点词条可跳到它第一次出现的那一章。
</p>
<div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
<p className="text-sm font-bold">{editingTermId!== null? "编辑词条": "手动添加词条"}</p>
<label htmlFor="term-name" className="mt-2 block text-xs text-[var(--dim)]">术语</label>
<input id="term-name" {...FIELDS.addTerm.term} value={termName}
onChange={(e) => setTermName(e.target.value)} placeholder="例如：守灯人"
className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base" />
<label htmlFor="term-def" className="mt-3 block text-xs text-[var(--dim)]">释义</label>
<textarea id="term-def" {...FIELDS.addTerm.definition} aria-label="术语释义" value={termDef}
onChange={(e) => setTermDef(e.target.value)} rows={2}
placeholder="一句话说清这个词在本设定里的含义"
className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base" />
{termError && <p role="alert" className="mt-2 text-sm text-[var(--seal)]">{termError}</p>}
<div className="mt-3 flex gap-2">
<button type="button" aria-label={editingTermId!== null? "保存词条修改": "添加词条"}
disabled={saveTerm.isPending}
className="flex-1 rounded-[var(--radius)] bg-[var(--seal)] py-2.5 font-bold text-white disabled:opacity-50"
onClick={submitTerm}>
{saveTerm.isPending? "保存中…": editingTermId!== null? "保存修改": "添加词条"}
</button>
{editingTermId!== null && (
<button type="button" aria-label="取消编辑词条"
className="rounded-[var(--radius)] border border-[var(--border)] px-4 py-2.5"
onClick={() => { setEditingTermId(null); setTermName(""); setTermDef("");}}>取消</button>
)}
<button type="button" aria-label="重新提取术语" disabled={extract.isPending}
className="rounded-[var(--radius)] border border-[var(--border)] px-4 py-2.5 text-sm"
onClick={() => extract.mutate()}>
{extract.isPending? "提取中…": "重新提取"}
</button>
</div>
<p className="mt-2 text-xs text-[var(--dim)]">「重新提取」会扫描全文里【术语】：释义 形式的新词条。</p>
</div>

<label htmlFor="dict-filter" className="mt-5 block text-sm font-bold">筛选词条</label>
<input id="dict-filter" aria-label="筛选词条" value={dictFilter}
onChange={(e) => setDictFilter(e.target.value)} placeholder="输入术语或释义关键词"
className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-base" />

<div className="mt-4 space-y-3">
{terms
.filter((t) =>!dictFilter.trim() || t.term.includes(dictFilter.trim()) || t.definition.includes(dictFilter.trim()))
.map((t) => (
<article key={t.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
<div className="flex items-baseline gap-2">
<h2 className="font-read text-lg font-bold text-[var(--seal)]">{t.term}</h2>
<span className="text-xs text-[var(--dim)]">全文出现 {occurrenceCount(t.term)} 次</span>
</div>
<p className="mt-1 text-sm leading-relaxed">{t.definition}</p>
{confirmDeleteTerm === t.id? (
<div className="mt-3 flex items-center gap-2 text-sm">
<span className="flex-1">删除词条「{t.term}」？</span>
<button type="button" aria-label={`确认删除词条 ${t.term}`}
className="rounded-full bg-[var(--seal)] px-4 py-1.5 font-bold text-white"
onClick={() => deleteTerm.mutate(t.id)}>确认删除</button>
<button type="button" aria-label="取消删除词条"
className="rounded-full border border-[var(--border)] px-4 py-1.5"
onClick={() => setConfirmDeleteTerm(null)}>取消</button>
</div>
): (
<div className="mt-3 flex flex-wrap gap-2">
<button type="button" aria-label={`跳到术语 ${t.term} 首次出现处`}
className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-bold text-[var(--on-accent)]"
onClick={() => { setTab("read"); setHighlightQ(t.term); goChapter(firstOccurrence(t.term));}}>
跳到首次出现
</button>
<button type="button" aria-label={`编辑词条 ${t.term}`}
className="rounded-full border border-[var(--border)] px-4 py-1.5 text-sm"
onClick={() => { setEditingTermId(t.id); setTermName(t.term); setTermDef(t.definition); window.scrollTo({ top: 0, behavior: "smooth"});}}>
编辑
</button>
<button type="button" aria-label={`删除词条 ${t.term}`}
className="rounded-full border border-[var(--border)] px-4 py-1.5 text-sm text-[var(--dim)]"
onClick={() => setConfirmDeleteTerm(t.id)}>删除</button>
</div>
)}
</article>
))}
{terms.length === 0 && (
<div className="rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-10 text-center">
<p className="font-read text-lg font-bold">词典还是空的</p>
<p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
在正文里写成【术语】：释义 后点「重新提取」，或用上面的表单手动添加。
</p>
</div>
)}
</div>
</>
)}
</section>
)}

{/* ---------- 书签 ---------- */}
{!docsQuery.isPending && tab === "marks" && (
<section>
{!doc? (
<p className="py-14 text-center text-sm text-[var(--dim)]">先在书架打开一篇文稿。</p>
): (
<>
<div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
<p className="text-sm text-[var(--dim)]">《{doc.title}》阅读进度</p>
<p className="font-read mt-1 text-2xl font-bold">
第 {safeChapterIdx + 1} / {chapters.length} 章 · {progressPct}%
</p>
<div className="mt-2.5 h-2 overflow-hidden rounded-full bg-[var(--surface-2)]">
<div className="h-full bg-[var(--teal)]" style={{ width: `${progressPct}%`}} />
</div>
<button type="button" aria-label="回到上次读到的章节"
className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-bold text-[var(--on-accent)]"
onClick={() => setTab("read")}>
回到「{chapter?.title?? ""}」继续读
</button>
</div>

<h2 className="mt-6 text-base font-bold">书签（{bookmarks.length}）</h2>
<div className="mt-3 space-y-3">
{bookmarks.map((b) => (
<article key={b.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
<p className="font-read font-bold">{b.chapterTitle}</p>
{b.snippet && <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-[var(--dim)]">{b.snippet}</p>}
{b.note && <p className="mt-1.5 text-sm text-[var(--teal)]">备注：{b.note}</p>}
<p className="mt-1 text-xs text-[var(--dim)]">
{new Date(b.createdAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit"})}
</p>
<div className="mt-3 flex gap-2">
<button type="button" aria-label={`跳到书签 ${b.chapterTitle}`}
className="flex-1 rounded-full bg-[var(--teal)] py-2 text-sm font-bold text-white"
onClick={() => { setTab("read"); goChapter(b.chapterIndex);}}>
跳到这一章
</button>
<button type="button" aria-label={`删除书签 ${b.chapterTitle}`}
className="rounded-full border border-[var(--border)] px-4 py-2 text-sm text-[var(--dim)]"
onClick={() => deleteBookmark.mutate(b.id)}>删除</button>
</div>
</article>
))}
{bookmarks.length === 0 && (
<div className="rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-10 text-center">
<p className="font-read text-lg font-bold">还没有书签</p>
<p className="mt-1.5 text-sm text-[var(--dim)]">阅读时点「加书签」，就能在这里一键跳回。</p>
</div>
)}
</div>
</>
)}
</section>
)}
</main>

{/* 术语释义弹层 */}
{activeTerm && (
<div className="fixed inset-0 z-40 flex items-end bg-black/45 sm:items-center sm:justify-center" role="dialog" aria-modal="true" aria-label={`术语 ${activeTerm.term} 的释义`}>
<div className="w-full rounded-t-2xl bg-[var(--surface)] p-5 pb-safe sm:max-w-md sm:rounded-2xl">
<div className="flex items-start justify-between gap-3">
<h2 className="font-read text-2xl font-bold text-[var(--seal)]">{activeTerm.term}</h2>
<button type="button" aria-label="关闭释义" className="px-2 text-lg text-[var(--dim)]" onClick={() => setActiveTerm(null)}>✕</button>
</div>
<p className="mt-2 leading-relaxed">{activeTerm.definition}</p>
<p className="mt-2 text-xs text-[var(--dim)]">全文出现 {occurrenceCount(activeTerm.term)} 次</p>
<div className="mt-4 flex gap-2">
<button type="button" aria-label="在词典中查看该术语"
className="flex-1 rounded-[var(--radius)] bg-[var(--accent)] py-2.5 font-bold text-[var(--on-accent)]"
onClick={() => { setDictFilter(activeTerm.term); setActiveTerm(null); setTab("dict");}}>
在词典中查看
</button>
<button type="button" aria-label="跳到该术语首次出现处"
className="flex-1 rounded-[var(--radius)] border border-[var(--border)] py-2.5 font-bold"
onClick={() => { const t = activeTerm.term; setActiveTerm(null); setHighlightQ(t); goChapter(firstOccurrence(t));}}>
首次出现处
</button>
</div>
</div>
</div>
)}

{/* 底部导航 */}
<nav aria-label="主导航" className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-[var(--surface)]/97 pb-safe backdrop-blur">
<div className="mx-auto flex max-w-3xl px-2">
{tabBtn("shelf", "书架")}
{tabBtn("read", "阅读")}
{tabBtn("dict", "词典")}
{tabBtn("marks", "书签")}
</div>
</nav>
</div>
);
}
