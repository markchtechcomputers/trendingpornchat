import { and, count, desc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import { InsertUser, channelPosts, channelSettings, postReactions, postReports, users } from "../drizzle/schema";
import { ENV } from './_core/env';

const IDLE_TIMEOUT_MS = 240_000;
const CONNECTION_LOST_CODES = new Set(["PROTOCOL_CONNECTION_LOST", "ECONNRESET", "EPIPE"]);
const CHANNEL_KEY = "trending-now";
const DEFAULT_DESCRIPTION = "A curated broadcast from Trending Now. Follow along, react, and keep the conversation respectful.";
const DEFAULT_BIO = "One channel. The pulse of now.";
const DEFAULT_AVATAR = "/channel-avatar.png";

function isConnectionLost(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && CONNECTION_LOST_CODES.has(code);
}
function isReadStatement(query: unknown): boolean {
  const sql = typeof query === "string" ? query : (query as { sql?: unknown } | null)?.sql;
  return typeof sql === "string" && /^\s*(select|show)\b/i.test(sql);
}
function createDb(uri: string) {
  const pool = mysql.createPool({ uri, connectionLimit: 10, maxIdle: 5, idleTimeout: IDLE_TIMEOUT_MS });
  for (const method of ["query", "execute"] as const) {
    const run = pool[method].bind(pool) as (...args: unknown[]) => Promise<unknown>;
    const runWithRetry = async (...args: unknown[]) => {
      try { return await run(...args); }
      catch (error) {
        if (!isReadStatement(args[0]) || !isConnectionLost(error)) throw error;
        return run(...args);
      }
    };
    Object.assign(pool, { [method]: runWithRetry });
  }
  return drizzle(pool);
}
let _db: ReturnType<typeof createDb> | null = null;
export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try { _db = createDb(process.env.DATABASE_URL); }
    catch (error) { console.warn("[Database] Failed to connect:", error); _db = null; }
  }
  return _db;
}
async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await requireDb();
  const values: InsertUser = { openId: user.openId };
  const updateSet: Record<string, unknown> = {};
  const textFields = ["name", "email", "loginMethod"] as const;
  for (const field of textFields) {
    if (user[field] !== undefined) {
      const value = user[field] ?? null;
      values[field] = value;
      updateSet[field] = value;
    }
  }
  if (user.lastSignedIn !== undefined) { values.lastSignedIn = user.lastSignedIn; updateSet.lastSignedIn = user.lastSignedIn; }
  const initialAdminEmail = ENV.initialAdminEmail.trim().toLowerCase();
  const isInitialAdmin = Boolean(initialAdminEmail && user.email?.trim().toLowerCase() === initialAdminEmail);
  if (isInitialAdmin || (user.openId === ENV.ownerOpenId && Boolean(ENV.ownerOpenId))) {
    values.role = "admin";
    updateSet.role = "admin";
  } else if (user.role !== undefined) {
    values.role = user.role;
    updateSet.role = user.role;
  }
  if (!values.lastSignedIn) values.lastSignedIn = new Date();
  if (Object.keys(updateSet).length === 0) updateSet.lastSignedIn = new Date();
  await db.insert(users).values(values).onDuplicateKeyUpdate({ set: updateSet });
}
export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result[0];
}

export async function ensureChannelSettings() {
  const db = await requireDb();
  let result = await db.select().from(channelSettings).where(eq(channelSettings.channelKey, CHANNEL_KEY)).limit(1);
  if (result[0]) return result[0];
  await db.insert(channelSettings).values({ channelKey: CHANNEL_KEY, description: DEFAULT_DESCRIPTION, bio: DEFAULT_BIO, avatarUrl: DEFAULT_AVATAR })
    .onDuplicateKeyUpdate({ set: { channelKey: CHANNEL_KEY } });
  result = await db.select().from(channelSettings).where(eq(channelSettings.channelKey, CHANNEL_KEY)).limit(1);
  if (!result[0]) throw new Error("Channel settings could not be initialized");
  return result[0];
}
export async function updateChannelSettings(input: { description: string; bio: string; avatarUrl?: string; updatedBy: number }) {
  const db = await requireDb();
  const current = await ensureChannelSettings();
  await db.update(channelSettings).set({
    description: input.description,
    bio: input.bio,
    ...(input.avatarUrl ? { avatarUrl: input.avatarUrl } : {}),
    updatedBy: input.updatedBy,
  }).where(eq(channelSettings.id, current.id));
  return ensureChannelSettings();
}
export async function updateChannelAvatar(avatarUrl: string, updatedBy: number) {
  const db = await requireDb();
  const current = await ensureChannelSettings();
  await db.update(channelSettings).set({ avatarUrl, updatedBy }).where(eq(channelSettings.id, current.id));
  return ensureChannelSettings();
}

export async function getChannelFeed(viewerId: number) {
  const db = await requireDb();
  const rows = await db.select({
    id: channelPosts.id,
    content: channelPosts.content,
    createdAt: channelPosts.createdAt,
    authorName: users.name,
  }).from(channelPosts).leftJoin(users, eq(channelPosts.authorId, users.id))
    .where(eq(channelPosts.isHidden, false)).orderBy(desc(channelPosts.createdAt)).limit(100);
  if (!rows.length) return [];
  const ids = rows.map(row => row.id);
  const [totals, mine] = await Promise.all([
    db.select({ postId: postReactions.postId, emoji: postReactions.emoji, total: count() })
      .from(postReactions).where(inArray(postReactions.postId, ids)).groupBy(postReactions.postId, postReactions.emoji),
    db.select({ postId: postReactions.postId, emoji: postReactions.emoji })
      .from(postReactions).where(and(eq(postReactions.userId, viewerId), inArray(postReactions.postId, ids))),
  ]);
  return rows.map(row => ({
    ...row,
    authorName: row.authorName || "Trending Now Admin",
    reactions: totals.filter(item => item.postId === row.id).map(item => ({ emoji: item.emoji, count: Number(item.total) })),
    myReaction: mine.find(item => item.postId === row.id)?.emoji ?? null,
  }));
}
export async function createChannelPost(authorId: number, content: string) {
  const db = await requireDb();
  await db.insert(channelPosts).values({ authorId, content });
  return { success: true };
}
export async function hideChannelPost(postId: number) {
  const db = await requireDb();
  await db.update(channelPosts).set({ isHidden: true }).where(eq(channelPosts.id, postId));
  return { success: true };
}
export async function togglePostReaction(postId: number, userId: number, emoji: string) {
  const db = await requireDb();
  const post = await db.select({ id: channelPosts.id }).from(channelPosts)
    .where(and(eq(channelPosts.id, postId), eq(channelPosts.isHidden, false))).limit(1);
  if (!post[0]) return { success: false, reason: "not_found" as const };
  const existing = await db.select().from(postReactions)
    .where(and(eq(postReactions.postId, postId), eq(postReactions.userId, userId))).limit(1);
  if (existing[0]?.emoji === emoji) {
    await db.delete(postReactions).where(eq(postReactions.id, existing[0].id));
  } else if (existing[0]) {
    await db.update(postReactions).set({ emoji }).where(eq(postReactions.id, existing[0].id));
  } else {
    await db.insert(postReactions).values({ postId, userId, emoji })
      .onDuplicateKeyUpdate({ set: { emoji } });
  }
  return { success: true };
}
export async function createPostReport(input: { postId: number; reporterId: number; reason: "underage" | "nonconsensual" | "illegal" | "other"; details?: string }) {
  const db = await requireDb();
  const post = await db.select({ id: channelPosts.id }).from(channelPosts).where(eq(channelPosts.id, input.postId)).limit(1);
  if (!post[0]) return { success: false, reason: "not_found" as const };
  await db.insert(postReports).values(input);
  return { success: true };
}
export async function getPostReports() {
  const db = await requireDb();
  return db.select({
    id: postReports.id,
    postId: postReports.postId,
    reason: postReports.reason,
    details: postReports.details,
    status: postReports.status,
    createdAt: postReports.createdAt,
    resolvedAt: postReports.resolvedAt,
    postContent: channelPosts.content,
    reporterName: users.name,
  }).from(postReports).innerJoin(channelPosts, eq(postReports.postId, channelPosts.id))
    .leftJoin(users, eq(postReports.reporterId, users.id)).orderBy(desc(postReports.createdAt)).limit(200);
}
export async function resolvePostReport(reportId: number, adminId: number) {
  const db = await requireDb();
  await db.update(postReports).set({ status: "resolved", resolvedBy: adminId, resolvedAt: new Date() })
    .where(eq(postReports.id, reportId));
  return { success: true };
}
