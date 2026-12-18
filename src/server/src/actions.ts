import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import * as schema from "./schema";

// ---------- 章节解析（与客户端保持同一套规则） ----------
const HEADING_PATTERNS: RegExp[] = [
/^#{1,3}\s+\S/,
/^第[0-9一二三四五六七八九十百零两]+[章节卷篇部条回]\s*[、.．:：]?\s*\S*/,
/^[一二三四五六七八九十]+[、.．]\s*\S/,
/^【[^】]{1,30}】$/,
/^(总则|附则|前言|序言|引言|结语|尾声|附录[一二三四五六七八九十0-9]*|名词解释|术语表)$/,
];

export function isHeading(line: string): boolean {
const t = line.trim();
if (!t || t.length > 60) return false;
return HEADING_PATTERNS.some((re) => re.test(t));
}

export function countChapters(body: string, docTitle = ""): number {
const lines = body.split(/\r?\n/);
let n = 0;
let hasPreamble = false;
for (const line of lines) {
if (isHeading(line)) n += 1;
else if (n === 0 && line.trim() && line.trim() !== docTitle) hasPreamble = true;
}
if (n === 0) {
const paras = body.split(/\n\s*\n/).filter((p) => p.trim());
return Math.max(1, Math.ceil(paras.length / 6));
}
return n + (hasPreamble? 1: 0);
}

// ---------- 术语提取：【术语】：释义 / 「术语」：释义 ----------
export function extractTerms(body: string): { term: string; definition: string}[] {
const found = new Map<string, string>();
const re = /[【「]([^】」]{1,16})[】」]\s*[：:]\s*([^\n]{2,200})/g;
let m: RegExpExecArray | null;
while ((m = re.exec(body))!== null) {
const term = (m[1]?? "").trim();
const definition = (m[2]?? "").trim().replace(/[。；;]$/, "");
if (term && definition &&!found.has(term)) found.set(term, definition);
}
return [...found.entries()].map(([term, definition]) => ({ term, definition}));
}

// ---------- 内置原创示例（虚构设定，非任何现成文本） ----------
const EXAMPLE_TITLE = "雾港守则（示例）";
const EXAMPLE_BODY = `雾港守则（示例）

第一章 总则
【雾港】：一座只在起雾时靠岸的虚构港口，雾散之后，码头与海面一同消失。
【守灯人】：负责在雾夜点亮并看守信号灯的人，一夜只许有一名守灯人。
【潮汐钟】：挂在灯塔二层的铜钟，雾港涨潮时自鸣，退潮时沉默。
守灯人进入雾港后，先确认潮汐钟是否在响。钟响，说明港口尚在；钟哑，说明雾正在退，须在十分钟内回到白线以内。
【白线】：码头上用石灰画出的安全界线，白线之外不属于雾港，白线之内不得奔跑。

第二章 入港
入港者须在白线处停步，向守灯人报出自己的名字与来意。名字只报一次，报第二遍会被潮汐钟记下。
若雾中有人替你回答，不要回头，径直走到信号灯下。信号灯下是雾港唯一不许撒谎的地方。
【信号灯】：灯塔顶层的三色灯，绿为可入港，黄为原地等候，红为立即离港。
信号灯为黄色时，入港者站在白线内数自己的影子。影子多于一个时，闭眼等守灯人来领。

第三章 夜巡
守灯人每夜巡港三次，分别在潮汐钟第一响、雾最浓时、以及天亮前。巡港时提一盏不灭的油灯，油灯熄灭意味着巡港提前结束。
【回声信】：雾中漂来的无署名信件，读出声会被雾记住，默读则无事。
巡港途中拾到回声信，只能默读，读完放回原处。回声信里若出现你的名字，把信折成纸船放进海里，不要带回灯塔。
夜巡时听见有人喊守灯人的名字，先看信号灯：绿灯可以应答，黄灯装作没听见，红灯立即回灯塔。

第四章 异常处置
潮汐钟在退潮时敲响，属于异常。守灯人须熄灭信号灯，退回灯塔二层，直到钟声停下。
白线被雨水冲淡时，用灯塔里的石灰重新描一遍。描线时只能描自己脚下的一段，描得太远，雾会把多余的线当作邀请。
若油灯无风自灭，守灯人原地坐下，数一百下再起身。数数时若听见第二个声音跟着数，停下，从头再数。

附则
本守则由守灯人代代口传，写下来的版本只许留在灯塔里。雾港不存在于任何地图上，离开雾港的人会忘记白线的位置，但记得信号灯的颜色。
下一次起雾时，若你听见潮汐钟响起，说明守灯人还记得你。
（本示例为原创虚构设定，可在书架删除或清空，换上你自己粘贴的规则文本。）`;

async function seedExample(ctx: Ctx): Promise<number> {
const db = ctx.db<typeof schema>();
const [doc] = await db
.insert(schema.documents)
.values({ title: EXAMPLE_TITLE, body: EXAMPLE_BODY, isExample: 1})
.returning();
if (!doc) throw new Error("示例载入失败");
const extracted = extractTerms(EXAMPLE_BODY);
if (extracted.length) {
await db.insert(schema.terms).values(extracted.map((t) => ({ docId: doc.id,...t})));
}
return doc.id;
}

async function ensureSeeded(ctx: Ctx) {
const db = ctx.db<typeof schema>();
const flag = await db.select().from(schema.meta).where(eq(schema.meta.key, "seeded"));
if (flag.length === 0) {
await seedExample(ctx);
await db.insert(schema.meta).values({ key: "seeded", value: "1"});
}
}

const docSummary = z.object({
id: z.number(),
title: z.string(),
isExample: z.boolean(),
currentChapter: z.number(),
chapterCount: z.number(),
charCount: z.number(),
termCount: z.number(),
bookmarkCount: z.number(),
updatedAt: z.string(),
});

const termOut = z.object({ id: z.number(), term: z.string(), definition: z.string()});
const bookmarkOut = z.object({
id: z.number(),
chapterIndex: z.number(),
chapterTitle: z.string(),
snippet: z.string(),
note: z.string(),
createdAt: z.string(),
});

export const Actions = {
listDocuments: defineAction({
description: "列出书架上的全部规则文稿及章节数、术语数、书签数与阅读进度；首次打开自动载入原创示例。",
request: z.object({}),
response: z.object({ documents: z.array(docSummary)}),
async handler(ctx) {
await ensureSeeded(ctx);
const db = ctx.db<typeof schema>();
const docs = await db.select().from(schema.documents).orderBy(desc(schema.documents.updatedAt));
const allTerms = await db.select().from(schema.terms);
const allMarks = await db.select().from(schema.bookmarks);
return {
documents: docs.map((d) => ({
id: d.id,
title: d.title,
isExample: d.isExample === 1,
currentChapter: d.currentChapter,
chapterCount: countChapters(d.body, d.title),
charCount: d.body.length,
termCount: allTerms.filter((t) => t.docId === d.id).length,
bookmarkCount: allMarks.filter((b) => b.docId === d.id).length,
updatedAt: d.updatedAt.toISOString(),
})),
};
},
}),

getDocument: defineAction({
description: "读取一篇文稿的全文、术语词典与书签。",
request: z.object({ id: z.number().int().positive()}),
response: z.object({
document: z.object({
id: z.number(),
title: z.string(),
body: z.string(),
isExample: z.boolean(),
currentChapter: z.number(),
}),
terms: z.array(termOut),
bookmarks: z.array(bookmarkOut),
}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const [doc] = await db.select().from(schema.documents).where(eq(schema.documents.id, args.id));
if (!doc) throw new Error("这篇文稿不存在，可能已被删除。");
const termRows = await db
.select()
.from(schema.terms)
.where(eq(schema.terms.docId, args.id))
.orderBy(asc(schema.terms.id));
const markRows = await db
.select()
.from(schema.bookmarks)
.where(eq(schema.bookmarks.docId, args.id))
.orderBy(desc(schema.bookmarks.createdAt));
return {
document: {
id: doc.id,
title: doc.title,
body: doc.body,
isExample: doc.isExample === 1,
currentChapter: doc.currentChapter,
},
terms: termRows.map((t) => ({ id: t.id, term: t.term, definition: t.definition})),
bookmarks: markRows.map((b) => ({
id: b.id,
chapterIndex: b.chapterIndex,
chapterTitle: b.chapterTitle,
snippet: b.snippet,
note: b.note,
createdAt: b.createdAt.toISOString(),
})),
};
},
}),

createDocument: defineAction({
description: "粘贴保存一篇新的规则设定文本，并自动提取【术语】：释义 形式的词条进词典。",
request: z.object({
title: z.string().trim().max(80).default(""),
body: z.string().trim().min(1, "请先粘贴规则文本").max(200000),
}),
response: z.object({ id: z.number(), termCount: z.number()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const firstLine = args.body.split(/\r?\n/).find((l) => l.trim())?.trim()?? "未命名文稿";
const title = args.title || firstLine.replace(/^#+\s*/, "").slice(0, 40);
const [doc] = await db.insert(schema.documents).values({ title, body: args.body}).returning();
if (!doc) throw new Error("保存失败，请重试。");
const extracted = extractTerms(args.body);
if (extracted.length) {
await db.insert(schema.terms).values(extracted.map((t) => ({ docId: doc.id,...t})));
}
ctx.invalidateQueries();
return { id: doc.id, termCount: extracted.length};
},
}),

updateDocument: defineAction({
description: "修改文稿标题或全文；保存后补提取新出现的术语，已有词条不覆盖。",
request: z.object({
id: z.number().int().positive(),
title: z.string().trim().min(1, "标题不能为空").max(80),
body: z.string().trim().min(1, "正文不能为空").max(200000),
}),
response: z.object({ ok: z.boolean(), addedTerms: z.number()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
await db
.update(schema.documents)
.set({ title: args.title, body: args.body, updatedAt: new Date()})
.where(eq(schema.documents.id, args.id));
const existing = await db.select().from(schema.terms).where(eq(schema.terms.docId, args.id));
const known = new Set(existing.map((t) => t.term));
const fresh = extractTerms(args.body).filter((t) =>!known.has(t.term));
if (fresh.length) {
await db.insert(schema.terms).values(fresh.map((t) => ({ docId: args.id,...t})));
}
ctx.invalidateQueries();
return { ok: true, addedTerms: fresh.length};
},
}),

deleteDocument: defineAction({
description: "删除一篇文稿及其术语与书签。",
request: z.object({ id: z.number().int().positive()}),
response: z.object({ ok: z.boolean()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
await db.batch([
db.delete(schema.terms).where(eq(schema.terms.docId, args.id)),
db.delete(schema.bookmarks).where(eq(schema.bookmarks.docId, args.id)),
db.delete(schema.documents).where(eq(schema.documents.id, args.id)),
]);
ctx.invalidateQueries();
return { ok: true};
},
}),

clearAll: defineAction({
description: "清空书架：删除全部文稿、术语与书签（含示例），之后可重新载入示例。",
request: z.object({}),
response: z.object({ ok: z.boolean()}),
async handler(ctx) {
const db = ctx.db<typeof schema>();
await db.batch([db.delete(schema.terms), db.delete(schema.bookmarks), db.delete(schema.documents)]);
const flag = await db.select().from(schema.meta).where(eq(schema.meta.key, "seeded"));
if (flag.length === 0) await db.insert(schema.meta).values({ key: "seeded", value: "1"});
ctx.invalidateQueries();
return { ok: true};
},
}),

loadExample: defineAction({
description: "重新载入内置的原创示例规则《雾港守则（示例）》。",
request: z.object({}),
response: z.object({ id: z.number()}),
async handler(ctx) {
const id = await seedExample(ctx);
ctx.invalidateQueries();
return { id};
},
}),

saveProgress: defineAction({
description: "保存某篇文稿当前读到的章节序号。",
request: z.object({
id: z.number().int().positive(),
chapterIndex: z.number().int().min(0).max(10000),
}),
response: z.object({ ok: z.boolean()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
await db
.update(schema.documents)
.set({ currentChapter: args.chapterIndex})
.where(eq(schema.documents.id, args.id));
return { ok: true};
},
}),

addTerm: defineAction({
description: "手动为文稿添加一条术语及释义，正文中出现该词会自动变成可点链接。",
request: z.object({
docId: z.number().int().positive(),
term: z.string().trim().min(1, "请填写术语").max(30),
definition: z.string().trim().min(1, "请填写释义").max(500),
}),
response: z.object({ id: z.number()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const existing = await db.select().from(schema.terms).where(eq(schema.terms.docId, args.docId));
if (existing.some((t) => t.term === args.term)) throw new Error(`词典里已有「${args.term}」，可直接编辑它。`);
const [row] = await db
.insert(schema.terms)
.values({ docId: args.docId, term: args.term, definition: args.definition})
.returning();
if (!row) throw new Error("添加失败，请重试。");
ctx.invalidateQueries();
return { id: row.id};
},
}),

updateTerm: defineAction({
description: "修改一条术语的名称或释义。",
request: z.object({
id: z.number().int().positive(),
term: z.string().trim().min(1, "请填写术语").max(30),
definition: z.string().trim().min(1, "请填写释义").max(500),
}),
response: z.object({ ok: z.boolean()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
await db
.update(schema.terms)
.set({ term: args.term, definition: args.definition})
.where(eq(schema.terms.id, args.id));
ctx.invalidateQueries();
return { ok: true};
},
}),

deleteTerm: defineAction({
description: "从词典删除一条术语。",
request: z.object({ id: z.number().int().positive()}),
response: z.object({ ok: z.boolean()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
await db.delete(schema.terms).where(eq(schema.terms.id, args.id));
ctx.invalidateQueries();
return { ok: true};
},
}),

extractTerms: defineAction({
description: "重新扫描全文，把【术语】：释义 形式的新词条补进词典。",
request: z.object({ docId: z.number().int().positive()}),
response: z.object({ added: z.number()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const [doc] = await db.select().from(schema.documents).where(eq(schema.documents.id, args.docId));
if (!doc) throw new Error("这篇文稿不存在。");
const existing = await db.select().from(schema.terms).where(eq(schema.terms.docId, args.docId));
const known = new Set(existing.map((t) => t.term));
const fresh = extractTerms(doc.body).filter((t) =>!known.has(t.term));
if (fresh.length) {
await db.insert(schema.terms).values(fresh.map((t) => ({ docId: args.docId,...t})));
}
ctx.invalidateQueries();
return { added: fresh.length};
},
}),

addBookmark: defineAction({
description: "为当前章节加一枚书签，可附备注。",
request: z.object({
docId: z.number().int().positive(),
chapterIndex: z.number().int().min(0),
chapterTitle: z.string().trim().min(1).max(80),
snippet: z.string().trim().max(200).default(""),
note: z.string().trim().max(200).default(""),
}),
response: z.object({ id: z.number()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const [row] = await db
.insert(schema.bookmarks)
.values({
docId: args.docId,
chapterIndex: args.chapterIndex,
chapterTitle: args.chapterTitle,
snippet: args.snippet,
note: args.note,
})
.returning();
if (!row) throw new Error("加书签失败，请重试。");
ctx.invalidateQueries();
return { id: row.id};
},
}),

deleteBookmark: defineAction({
description: "删除一枚书签。",
request: z.object({ id: z.number().int().positive()}),
response: z.object({ ok: z.boolean()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
await db.delete(schema.bookmarks).where(eq(schema.bookmarks.id, args.id));
ctx.invalidateQueries();
return { ok: true};
},
}),
} satisfies ActionsModule;
