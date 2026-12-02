import type { InsertUser, User } from "../drizzle/schema";
import { ENV } from "./_core/env";

const CHANNEL_KEY = "trending-now";
const DEFAULT_DESCRIPTION = "A curated broadcast from Trending Now. Follow along, react, and keep the conversation respectful.";
const DEFAULT_BIO = "One channel. The pulse of now.";
const DEFAULT_AVATAR = "/channel-avatar.png";

type DbUser = {
  id: number; open_id: string; name: string | null; avatar_url: string | null; email: string | null;
  login_method: string | null; role: "user" | "admin";
  created_at: string; updated_at: string; last_signed_in: string;
};
type DbSettings = {
  id: number; channel_key: string; description: string; bio: string; avatar_url: string;
  group_chat_open: boolean; updated_by: number | null; created_at: string; updated_at: string;
};
type DbGroupMessage = { id: number; author_id: number; content: string; is_hidden: boolean; created_at: string };
type DbPost = { id: number; content: string; author_id: number; is_hidden: boolean; created_at: string };
type DbReaction = { id: number; post_id: number; user_id: number; emoji: string; created_at: string };
type DbReport = {
  id: number; post_id: number; reporter_id: number; reason: "underage" | "nonconsensual" | "illegal" | "other";
  details: string | null; status: "open" | "resolved"; resolved_by: number | null;
  created_at: string; resolved_at: string | null;
};

function getAdminKey() {
  return ENV.supabaseServiceRoleKey;
}
function apiUrl(table: string, query = "") {
  const base = ENV.supabaseUrl.replace(/\/$/, "");
  return `${base}/rest/v1/${table}${query ? `?${query}` : ""}`;
}
async function request<T>(table: string, options: {
  method?: string; query?: string; body?: unknown; prefer?: string;
} = {}): Promise<T> {
  const key = getAdminKey();
  if (!key) throw new Error("Supabase server secret is not configured (set SUPABASE_SECRET_KEY in Render)");
  const response = await fetch(apiUrl(table, options.query), {
    method: options.method ?? "GET",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(options.prefer ? { Prefer: options.prefer } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  if (!response.ok) {
    const detail = await response.text();
    console.error(`[Supabase DB] ${options.method ?? "GET"} ${table} failed (${response.status}): ${detail.slice(0, 500)}`);
    throw new Error(`Supabase database request failed (${response.status})`);
  }
  if (response.status === 204) return [] as unknown as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : []) as T;
}
function toUser(row: DbUser): User {
  return {
    id: row.id, openId: row.open_id, name: row.name, avatarUrl: row.avatar_url, email: row.email,
    loginMethod: row.login_method, role: row.role,
    createdAt: new Date(row.created_at), updatedAt: new Date(row.updated_at),
    lastSignedIn: new Date(row.last_signed_in),
  } as User;
}
function toSettings(row: DbSettings) {
  return {
    id: row.id, channelKey: row.channel_key, description: row.description, bio: row.bio,
    avatarUrl: row.avatar_url, groupChatOpen: row.group_chat_open, updatedBy: row.updated_by,
    createdAt: new Date(row.created_at), updatedAt: new Date(row.updated_at),
  };
}
function filterIn(values: number[]) {
  return `in.(${values.join(",")})`;
}

export async function upsertUser(user: InsertUser & { avatarUrl?: string | null }): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const initialAdminEmail = ENV.initialAdminEmail.trim().toLowerCase();
  const isInitialAdmin = Boolean(initialAdminEmail && user.email?.trim().toLowerCase() === initialAdminEmail);
  const existing = await getUserByOpenId(user.openId);
  const role = isInitialAdmin ? "admin" : (existing?.role ?? user.role ?? "user");
  const values: Record<string, unknown> = {
    open_id: user.openId,
    name: user.name ?? existing?.name ?? null,
    ...(user.avatarUrl ? { avatar_url: user.avatarUrl } : existing?.avatarUrl ? { avatar_url: existing.avatarUrl } : {}),
    email: user.email ?? existing?.email ?? null,
    login_method: user.loginMethod ?? existing?.loginMethod ?? null,
    last_signed_in: (user.lastSignedIn ?? new Date()).toISOString(),
    role,
  };
  if (existing) {
    await request<DbUser[]>("tp_chat_users", {
      method: "PATCH", query: `open_id=eq.${encodeURIComponent(user.openId)}`,
      body: values, prefer: "return=representation",
    });
  } else {
    await request<DbUser[]>("tp_chat_users", {
      method: "POST", query: "on_conflict=open_id", body: values,
      prefer: "resolution=merge-duplicates,return=representation",
    });
  }
}
export async function listChannelMembers() {
  const rows = await request<DbUser[]>("tp_chat_users", {
    query: "select=id,name,avatar_url,email,role,created_at&order=created_at.asc&limit=1000",
  });
  return rows.map(row => ({ id: row.id, name: row.name || "Member", avatarUrl: row.avatar_url, email: row.email || "", role: row.role }));
}
export async function setChannelMemberRole(userId: number, role: "user" | "admin") {
  const rows = await request<DbUser[]>("tp_chat_users", {
    method: "PATCH", query: `id=eq.${userId}`,
    body: { role, updated_at: new Date().toISOString() }, prefer: "return=representation",
  });
  return { success: rows.length > 0 };
}

export async function getUserByOpenId(openId: string): Promise<User | undefined> {
  const rows = await request<DbUser[]>("tp_chat_users", {
    query: `select=*&open_id=eq.${encodeURIComponent(openId)}&limit=1`,
  });
  return rows[0] ? toUser(rows[0]) : undefined;
}

export async function updateMemberProfile(userId: number, name: string) {
  const rows = await request<DbUser[]>("tp_chat_users", {
    method: "PATCH", query: `id=eq.${userId}`,
    body: { name: name.trim(), updated_at: new Date().toISOString() }, prefer: "return=representation",
  });
  if (!rows[0]) throw new Error("Your member profile could not be found.");
  return { success: true, name: rows[0].name || name.trim() };
}

export async function deleteMemberAccount(openId: string, userId: number) {
  const key = getAdminKey();
  if (!key) throw new Error("Account deletion is not configured. Set SUPABASE_SERVICE_ROLE_KEY privately in Render.");
  const authResponse = await fetch(
    `${ENV.supabaseUrl.replace(/\/$/, "")}/auth/v1/admin/users/${encodeURIComponent(openId)}`,
    { method: "DELETE", headers: { apikey: key, Authorization: `Bearer ${key}` } },
  );
  if (!authResponse.ok) {
    const detail = await authResponse.text();
    console.error(`[Supabase Auth] account deletion failed (${authResponse.status}): ${detail.slice(0, 400)}`);
    throw new Error("Supabase could not delete this account. Check the server service-role configuration.");
  }
  // Clean up member-specific activity. Published channel broadcasts are intentionally retained.
  for (const [table, query] of [
    ["tp_chat_post_reactions", `user_id=eq.${userId}`],
    ["tp_chat_post_reports", `reporter_id=eq.${userId}`],
    ["tp_chat_users", `id=eq.${userId}&open_id=eq.${encodeURIComponent(openId)}`],
  ] as const) {
    try { await request(table, { method: "DELETE", query }); }
    catch (error) { console.error(`[Account deletion] cleanup failed for ${table}:`, error); }
  }
  return { success: true } as const;
}


export async function getChannelMemberCount(): Promise<number> {
  const key = getAdminKey();
  if (!key) throw new Error("Supabase server secret is not configured (set SUPABASE_SECRET_KEY in Render)");
  const response = await fetch(apiUrl("tp_chat_users", "select=id"), {
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: "count=exact",
      Range: "0-0",
    },
  });
  if (!response.ok) {
    const detail = await response.text();
    console.error(`[Supabase DB] member count failed (${response.status}): ${detail.slice(0, 300)}`);
    throw new Error("Channel member count could not be loaded");
  }
  const range = response.headers.get("content-range") || "";
  const total = range.match(/\/(\d+)$/);
  return total ? Number(total[1]) : 0;
}

export async function ensureChannelSettings() {
  let rows = await request<DbSettings[]>("tp_chat_channel_settings", {
    query: `select=*&channel_key=eq.${CHANNEL_KEY}&limit=1`,
  });
  if (!rows[0]) {
    await request<DbSettings[]>("tp_chat_channel_settings", {
      method: "POST", query: "on_conflict=channel_key",
      body: { channel_key: CHANNEL_KEY, description: DEFAULT_DESCRIPTION, bio: DEFAULT_BIO, avatar_url: DEFAULT_AVATAR },
      prefer: "resolution=ignore-duplicates,return=representation",
    });
    rows = await request<DbSettings[]>("tp_chat_channel_settings", {
      query: `select=*&channel_key=eq.${CHANNEL_KEY}&limit=1`,
    });
  }
  if (!rows[0]) throw new Error("Channel settings could not be initialized");
  return toSettings(rows[0]);
}
export async function setGroupChatOpen(open: boolean, updatedBy: number) {
  const current = await ensureChannelSettings();
  const rows = await request<DbSettings[]>("tp_chat_channel_settings", {
    method: "PATCH", query: `id=eq.${current.id}`,
    body: { group_chat_open: open, updated_by: updatedBy, updated_at: new Date().toISOString() },
    prefer: "return=representation",
  });
  return { groupChatOpen: rows[0]?.group_chat_open ?? open };
}
export async function getGroupChatMessages() {
  const messages = await request<DbGroupMessage[]>("tp_chat_group_messages", {
    query: "select=id,author_id,content,is_hidden,created_at&is_hidden=eq.false&order=created_at.asc&limit=300",
  });
  if (!messages.length) return [];
  const authorIds = [...new Set(messages.map(message => message.author_id))];
  const authors = await request<DbUser[]>("tp_chat_users", { query: `select=id,name,avatar_url&id=${filterIn(authorIds)}` });
  return messages.map(message => ({
    id: message.id, content: message.content, createdAt: new Date(message.created_at),
    authorName: authors.find(author => author.id === message.author_id)?.name || "Member",
    authorAvatarUrl: authors.find(author => author.id === message.author_id)?.avatar_url || null,
  }));
}
export async function createGroupChatMessage(authorId: number, content: string) {
  const settings = await ensureChannelSettings();
  if (!settings.groupChatOpen) return { success: false as const, reason: "closed" as const };
  await request<DbGroupMessage[]>("tp_chat_group_messages", {
    method: "POST", body: { author_id: authorId, content: content.trim() }, prefer: "return=representation",
  });
  return { success: true as const };
}
export async function hideGroupChatMessage(messageId: number) {
  const rows = await request<DbGroupMessage[]>("tp_chat_group_messages", {
    method: "PATCH", query: `id=eq.${messageId}&is_hidden=eq.false`,
    body: { is_hidden: true }, prefer: "return=representation",
  });
  return { success: rows.length > 0 };
}

export async function updateChannelSettings(input: { description: string; bio: string; avatarUrl?: string; updatedBy: number }) {
  const current = await ensureChannelSettings();
  await request<DbSettings[]>("tp_chat_channel_settings", {
    method: "PATCH", query: `id=eq.${current.id}`,
    body: {
      description: input.description, bio: input.bio,
      ...(input.avatarUrl ? { avatar_url: input.avatarUrl } : {}),
      updated_by: input.updatedBy, updated_at: new Date().toISOString(),
    }, prefer: "return=representation",
  });
  return ensureChannelSettings();
}
export async function updateChannelAvatar(avatarUrl: string, updatedBy: number) {
  const current = await ensureChannelSettings();
  await request<DbSettings[]>("tp_chat_channel_settings", {
    method: "PATCH", query: `id=eq.${current.id}`,
    body: { avatar_url: avatarUrl, updated_by: updatedBy, updated_at: new Date().toISOString() },
    prefer: "return=representation",
  });
  return ensureChannelSettings();
}

export async function getChannelFeed(viewerId: number) {
  const posts = await request<DbPost[]>("tp_chat_channel_posts", {
    query: "select=id,content,author_id,is_hidden,created_at&is_hidden=eq.false&order=created_at.desc&limit=100",
  });
  if (!posts.length) return [];
  const ids = posts.map(post => post.id);
  const authorIds = [...new Set(posts.map(post => post.author_id))];
  const [authors, reactions] = await Promise.all([
    request<DbUser[]>("tp_chat_users", { query: `select=id,name&id=${filterIn(authorIds)}` }),
    request<DbReaction[]>("tp_chat_post_reactions", { query: `select=id,post_id,user_id,emoji,created_at&post_id=${filterIn(ids)}` }),
  ]);
  return posts.map(post => {
    const postReactions = reactions.filter(reaction => reaction.post_id === post.id);
    const totals = new Map<string, number>();
    for (const reaction of postReactions) totals.set(reaction.emoji, (totals.get(reaction.emoji) ?? 0) + 1);
    return {
      id: post.id, content: post.content, createdAt: new Date(post.created_at),
      authorName: authors.find(author => author.id === post.author_id)?.name || "Trending Now Admin",
      reactions: [...totals.entries()].map(([emoji, total]) => ({ emoji, count: total })),
      myReaction: postReactions.find(reaction => reaction.user_id === viewerId)?.emoji ?? null,
    };
  });
}
export async function createChannelPost(authorId: number, content: string) {
  await request<DbPost[]>("tp_chat_channel_posts", {
    method: "POST", body: { author_id: authorId, content }, prefer: "return=representation",
  });
  return { success: true };
}
export async function editChannelPost(postId: number, content: string) {
  const updated = await request<DbPost[]>("tp_chat_channel_posts", {
    method: "PATCH", query: `id=eq.${postId}&is_hidden=eq.false`,
    body: { content }, prefer: "return=representation",
  });
  return { success: updated.length > 0 };
}
export async function hideChannelPost(postId: number) {
  await request<DbPost[]>("tp_chat_channel_posts", {
    method: "PATCH", query: `id=eq.${postId}`,
    body: { is_hidden: true }, prefer: "return=representation",
  });
  return { success: true };
}
export async function togglePostReaction(postId: number, userId: number, emoji: string) {
  const posts = await request<Pick<DbPost, "id">[]>("tp_chat_channel_posts", {
    query: `select=id&id=eq.${postId}&is_hidden=eq.false&limit=1`,
  });
  if (!posts[0]) return { success: false, reason: "not_found" as const };
  const existing = await request<DbReaction[]>("tp_chat_post_reactions", {
    query: `select=*&post_id=eq.${postId}&user_id=eq.${userId}&limit=1`,
  });
  if (existing[0]?.emoji === emoji) {
    await request<DbReaction[]>("tp_chat_post_reactions", {
      method: "DELETE", query: `id=eq.${existing[0].id}`,
    });
  } else if (existing[0]) {
    await request<DbReaction[]>("tp_chat_post_reactions", {
      method: "PATCH", query: `id=eq.${existing[0].id}`,
      body: { emoji }, prefer: "return=representation",
    });
  } else {
    await request<DbReaction[]>("tp_chat_post_reactions", {
      method: "POST", query: "on_conflict=post_id,user_id",
      body: { post_id: postId, user_id: userId, emoji },
      prefer: "resolution=merge-duplicates,return=representation",
    });
  }
  return { success: true };
}
export async function createPostReport(input: { postId: number; reporterId: number; reason: "underage" | "nonconsensual" | "illegal" | "other"; details?: string }) {
  const posts = await request<Pick<DbPost, "id">[]>("tp_chat_channel_posts", {
    query: `select=id&id=eq.${input.postId}&limit=1`,
  });
  if (!posts[0]) return { success: false, reason: "not_found" as const };
  await request<DbReport[]>("tp_chat_post_reports", {
    method: "POST", body: {
      post_id: input.postId, reporter_id: input.reporterId,
      reason: input.reason, details: input.details ?? null,
    }, prefer: "return=representation",
  });
  return { success: true };
}
export async function getPostReports() {
  const reports = await request<DbReport[]>("tp_chat_post_reports", {
    query: "select=*&order=created_at.desc&limit=200",
  });
  if (!reports.length) return [];
  const postIds = [...new Set(reports.map(report => report.post_id))];
  const reporterIds = [...new Set(reports.map(report => report.reporter_id))];
  const [posts, reporters] = await Promise.all([
    request<DbPost[]>("tp_chat_channel_posts", { query: `select=id,content,author_id,is_hidden,created_at&id=${filterIn(postIds)}` }),
    request<DbUser[]>("tp_chat_users", { query: `select=id,name&id=${filterIn(reporterIds)}` }),
  ]);
  return reports.map(report => ({
    id: report.id, postId: report.post_id, reason: report.reason, details: report.details,
    status: report.status, createdAt: new Date(report.created_at),
    resolvedAt: report.resolved_at ? new Date(report.resolved_at) : null,
    postContent: posts.find(post => post.id === report.post_id)?.content ?? "",
    reporterName: reporters.find(user => user.id === report.reporter_id)?.name ?? null,
  }));
}
export async function resolvePostReport(reportId: number, adminId: number) {
  await request<DbReport[]>("tp_chat_post_reports", {
    method: "PATCH", query: `id=eq.${reportId}`,
    body: { status: "resolved", resolved_by: adminId, resolved_at: new Date().toISOString() },
    prefer: "return=representation",
  });
  return { success: true };
}
