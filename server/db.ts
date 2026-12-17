import type { InsertUser, User } from "../drizzle/schema";
import { ENV } from "./_core/env";
import { storageGetSignedUrl } from "./storage";

const CHANNEL_KEY = "trending-now";
const DEFAULT_DESCRIPTION = "A curated broadcast from Trending Now. Follow along, react, and keep the conversation respectful.";
const DEFAULT_BIO = "One channel. The pulse of now.";
const DEFAULT_AVATAR = "/channel-avatar.png";

export type StoredPushSubscription = { endpoint: string; expirationTime?: number | null; keys: { p256dh: string; auth: string } };
type DbUser = {
  id: number; open_id: string; name: string | null; avatar_url: string | null; email: string | null;
  login_method: string | null; role: "user" | "admin";
  created_at: string; updated_at: string; last_signed_in: string;
  push_subscriptions?: StoredPushSubscription[] | null;
};
type DbSettings = {
  id: number; channel_key: string; description: string; bio: string; avatar_url: string;
  group_chat_open: boolean; updated_by: number | null; created_at: string; updated_at: string;
};
type DbGroupMessage = { id: number; author_id: number; content: string; is_hidden: boolean; created_at: string };
type DbPost = { id: number; content: string; author_id: number; is_hidden: boolean; created_at: string };
type DbReaction = { id: number; post_id: number; user_id: number; emoji: string; created_at: string };
type DbPostComment = { id:number; post_id:number; author_id:number; content:string; created_at:string };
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
    ...(user.avatarUrl
      ? {
          avatar_url: user.avatarUrl,
          ...(user.avatarUrl !== existing?.avatarUrl ? { updated_at: new Date().toISOString() } : {}),
        }
      : existing?.avatarUrl ? { avatar_url: existing.avatarUrl } : {}),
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

export async function savePushSubscription(userId: number, subscription: StoredPushSubscription) {
  const rows = await request<Array<{ id: number; push_subscriptions: StoredPushSubscription[] | null }>>("tp_chat_users", {
    query: `select=id,push_subscriptions&id=eq.${userId}&limit=1`,
  });
  if (!rows[0]) throw new Error("Your account could not be found.");
  const current = Array.isArray(rows[0].push_subscriptions) ? rows[0].push_subscriptions : [];
  const next = [...current.filter(item => item.endpoint !== subscription.endpoint), subscription].slice(-5);
  await request("tp_chat_users", {
    method: "PATCH", query: `id=eq.${userId}`,
    body: { push_subscriptions: next },
    prefer: "return=minimal",
  });
  return { success: true };
}

export async function getPushSubscriptions(userIds?: number[]) {
  if (userIds && userIds.length === 0) return [];
  const rows = await request<Array<{ id: number; push_subscriptions: StoredPushSubscription[] | null }>>("tp_chat_users", {
    query: "select=id,push_subscriptions&limit=1000" + (userIds ? `&id=${filterIn(userIds)}` : ""),
  });
  return rows.flatMap(row => (Array.isArray(row.push_subscriptions) ? row.push_subscriptions : [])
    .filter(item => item?.endpoint && item?.keys?.p256dh && item?.keys?.auth)
    .map(subscription => ({ userId: row.id, subscription })));
}

export async function deletePushSubscription(userId: number, endpoint: string) {
  const rows = await request<Array<{ id: number; push_subscriptions: StoredPushSubscription[] | null }>>("tp_chat_users", {
    query: `select=id,push_subscriptions&id=eq.${userId}&limit=1`,
  });
  if (!rows[0]) return { success: true };
  const current = Array.isArray(rows[0].push_subscriptions) ? rows[0].push_subscriptions : [];
  await request("tp_chat_users", {
    method: "PATCH", query: `id=eq.${userId}`,
    body: { push_subscriptions: current.filter(item => item.endpoint !== endpoint) },
    prefer: "return=minimal",
  });
  return { success: true };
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
    id: message.id, authorId: message.author_id, content: message.content, createdAt: new Date(message.created_at),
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
export async function hideGroupChatMessage(messageId: number, userId: number, isAdmin: boolean) {
  const current = await request<DbGroupMessage[]>("tp_chat_group_messages", {
    query: `select=id,author_id,content,is_hidden,created_at&id=eq.${messageId}&is_hidden=eq.false&limit=1`,
  });
  const message = current[0];
  if (!message) return { success: false };
  if (!isAdmin && message.author_id !== userId) throw new Error("You can delete only messages you sent.");
  const rows = await request<DbGroupMessage[]>("tp_chat_group_messages", {
    method: "PATCH", query: `id=eq.${messageId}&is_hidden=eq.false${isAdmin ? "" : `&author_id=eq.${userId}`}`,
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
  const rows = await request<DbSettings[]>("tp_chat_channel_settings", {
    method: "PATCH", query: `id=eq.${current.id}`,
    body: { avatar_url: avatarUrl, updated_by: updatedBy, updated_at: new Date().toISOString() },
    prefer: "return=representation",
  });
  if (!rows[0]?.avatar_url) throw new Error("The official channel picture was uploaded but could not be saved to channel settings.");
  return toSettings(rows[0]);
}

export async function getChannelFeed(viewerId: number) {
  const posts = await request<DbPost[]>("tp_chat_channel_posts", {
    query: "select=id,content,author_id,is_hidden,created_at&is_hidden=eq.false&order=created_at.desc&limit=100",
  });
  if (!posts.length) return [];
  const ids = posts.map(post => post.id);
  const authorIds = [...new Set(posts.map(post => post.author_id))];
  const [authors, reactions, comments] = await Promise.all([
    request<DbUser[]>("tp_chat_users", { query: `select=id,name&id=${filterIn(authorIds)}` }),
    request<DbReaction[]>("tp_chat_post_reactions", { query: `select=id,post_id,user_id,emoji,created_at&post_id=${filterIn(ids)}` }),
    request<Pick<DbPostComment,"post_id">[]>("tp_chat_post_comments", { query: `select=post_id&post_id=${filterIn(ids)}` }),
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
      commentCount: comments.filter(comment => comment.post_id === post.id).length,
    };
  });
}
export async function getChannelPostComments(postId:number) {
  const posts=await request<Pick<DbPost,"id">[]>("tp_chat_channel_posts",{query:`select=id&id=eq.${postId}&is_hidden=eq.false&limit=1`});
  if(!posts.length) throw new Error("This post is no longer available.");
  const rows=await request<DbPostComment[]>("tp_chat_post_comments",{query:`select=id,post_id,author_id,content,created_at&post_id=eq.${postId}&order=created_at.asc&limit=500`});
  if(!rows.length)return [];
  const authorIds=[...new Set(rows.map(row=>row.author_id))];
  const authors=await request<DbUser[]>("tp_chat_users",{query:`select=id,name,avatar_url&id=${filterIn(authorIds)}`});
  return rows.map(row=>({id:row.id,postId:row.post_id,authorId:row.author_id,content:row.content,createdAt:new Date(row.created_at),authorName:authors.find(author=>author.id===row.author_id)?.name||"Member",authorAvatarUrl:authors.find(author=>author.id===row.author_id)?.avatar_url||null}));
}
export async function createChannelPostComment(postId:number,authorId:number,content:string) {
  const posts=await request<Pick<DbPost,"id">[]>("tp_chat_channel_posts",{query:`select=id&id=eq.${postId}&is_hidden=eq.false&limit=1`});
  if(!posts.length)throw new Error("This post is no longer available.");
  const rows=await request<DbPostComment[]>("tp_chat_post_comments",{method:"POST",body:{post_id:postId,author_id:authorId,content:content.trim()},prefer:"return=representation"});
  return {success:true,id:rows[0]?.id};
}
export async function deleteChannelPostComment(commentId:number,userId:number,isAdmin:boolean) {
  const rows=await request<DbPostComment[]>("tp_chat_post_comments",{query:`select=id,post_id,author_id,content,created_at&id=eq.${commentId}&limit=1`});
  const comment=rows[0];if(!comment)throw new Error("This comment is no longer available.");
  if(!isAdmin&&comment.author_id!==userId)throw new Error("You can delete only comments you wrote.");
  const deleted=await request<DbPostComment[]>("tp_chat_post_comments",{method:"DELETE",query:`id=eq.${commentId}${isAdmin?"":`&author_id=eq.${userId}`}`,prefer:"return=representation"});
  if(!deleted.length)throw new Error("Comment could not be deleted.");
  return {success:true,postId:comment.post_id};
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


/* Community social-chat data access. Every operation uses the existing authenticated
   tRPC context and the server-only Supabase key. */
type FriendRow={id:number;requester_id:number;recipient_id:number;status:string;created_at:string};
type DirectRow={id:number;friendship_id:number;sender_id:number;content:string;created_at:string};
type ChannelRow={id:number;name:string;slug:string;description:string;created_by:number;is_archived:boolean;created_at:string};
type ChannelMessageRow={id:number;channel_id:number;sender_id:number;content:string;created_at:string};
type SignalRow={id:number;call_id:string;sender_id:number;recipient_id:number;signal_type:string;payload:Record<string,unknown>|null;created_at:string};
async function friendshipFor(id:number,userId:number){
 const rows=await request<FriendRow[]>("tp_chat_friend_requests",{query:`select=id,requester_id,recipient_id,status,created_at&id=eq.${id}&status=eq.accepted&limit=1`});
 const row=rows[0];return row&&(row.requester_id===userId||row.recipient_id===userId)?row:null;
}
async function communityUser(id:number){const rows=await request<DbUser[]>("tp_chat_users",{query:`select=id,name,avatar_url,role&id=eq.${id}&limit=1`});return rows[0]??null;}
export async function searchCommunityUsers(viewer:number,term:string){
 const q=term.trim().replace(/[(),]/g," ").replace(/\s+/g," ").slice(0,60);if(q.length<2)return [];
 const p=encodeURIComponent(`*${q}*`);
 const rows=await request<Array<Pick<DbUser,"id"|"name"|"avatar_url"|"role">>>("tp_chat_users",{query:`select=id,name,avatar_url,role&id=neq.${viewer}&or=(name.ilike.${p},email.ilike.${p})&order=name.asc&limit=25`});
 return rows.map(u=>({id:u.id,name:u.name||"Member",avatarUrl:u.avatar_url,role:u.role}));
}
export async function communityRequests(userId:number){
 const rows=await request<FriendRow[]>("tp_chat_friend_requests",{query:`select=id,requester_id,recipient_id,status,created_at&status=eq.pending&or=(requester_id.eq.${userId},recipient_id.eq.${userId})&order=created_at.desc&limit=100`});
 const ids=[...new Set(rows.flatMap(r=>[r.requester_id,r.recipient_id]))];
 const users=ids.length?await request<DbUser[]>("tp_chat_users",{query:`select=id,name,avatar_url&id=${filterIn(ids)}`}):[];
 return rows.map(r=>{const id=r.recipient_id===userId?r.requester_id:r.recipient_id;const u=users.find(x=>x.id===id);return{id:r.id,direction:r.recipient_id===userId?"incoming" as const:"outgoing" as const,createdAt:new Date(r.created_at),user:{id,name:u?.name||"Member",avatarUrl:u?.avatar_url||null}};});
}
export async function sendCommunityRequest(from:number,to:number){
 if(from===to)throw new Error("You cannot add yourself.");
 if(!await communityUser(to))throw new Error("Member not found.");
 const existing=await request<FriendRow[]>("tp_chat_friend_requests",{query:`select=id,requester_id,recipient_id,status,created_at&or=(and(requester_id.eq.${from},recipient_id.eq.${to}),and(requester_id.eq.${to},recipient_id.eq.${from}))&limit=10`});
 if(existing.some(r=>r.status==="accepted"))throw new Error("You are already friends.");
 if(existing.some(r=>r.status==="pending"))throw new Error("A request is already pending.");
 const reusable=existing.find(r=>r.status==="declined"||r.status==="cancelled");
 if(reusable){await request("tp_chat_friend_requests",{method:"PATCH",query:`id=eq.${reusable.id}`,body:{requester_id:from,recipient_id:to,status:"pending",created_at:new Date().toISOString(),updated_at:new Date().toISOString()},prefer:"return=minimal"});return{success:true};}
 await request("tp_chat_friend_requests",{method:"POST",body:{requester_id:from,recipient_id:to,status:"pending"},prefer:"return=minimal"});return{success:true};
}
export async function respondCommunityRequest(id:number,userId:number,accept:boolean){
 const rows=await request<FriendRow[]>("tp_chat_friend_requests",{method:"PATCH",query:`id=eq.${id}&recipient_id=eq.${userId}&status=eq.pending`,body:{status:accept?"accepted":"declined",updated_at:new Date().toISOString()},prefer:"return=representation"});
 if(!rows.length)throw new Error("Request is no longer available.");return{success:true};
}
export async function communityFriends(userId:number){
 const rows=await request<FriendRow[]>("tp_chat_friend_requests",{query:`select=id,requester_id,recipient_id,status,created_at&status=eq.accepted&or=(requester_id.eq.${userId},recipient_id.eq.${userId})&order=updated_at.desc&limit=500`});
 const ids=rows.map(r=>r.requester_id===userId?r.recipient_id:r.requester_id);
 const users=ids.length?await request<DbUser[]>("tp_chat_users",{query:`select=id,name,avatar_url,role&id=${filterIn(ids)}`}):[];
 return rows.map(r=>{const id=r.requester_id===userId?r.recipient_id:r.requester_id;const u=users.find(x=>x.id===id);return{friendshipId:r.id,id,name:u?.name||"Member",avatarUrl:u?.avatar_url||null,role:u?.role||"user"};});
}
export async function communityMessages(friendshipId:number,userId:number){
 if(!await friendshipFor(friendshipId,userId))throw new Error("Private chat requires an accepted friendship.");
 const rows=await request<DirectRow[]>("tp_chat_direct_messages",{query:`select=id,friendship_id,sender_id,content,created_at&friendship_id=eq.${friendshipId}&order=created_at.asc&limit=500`});
 const receipts=rows.length?await request<Array<{message_id:number}>>("tp_chat_message_views",{query:`select=message_id&message_kind=eq.direct&user_id=eq.${userId}&message_id=${filterIn(rows.map(r=>r.id))}`}):[];
 const viewed=new Set(receipts.map(r=>r.message_id));
 const ids=[...new Set(rows.map(r=>r.sender_id))];const users=ids.length?await request<DbUser[]>("tp_chat_users",{query:`select=id,name,avatar_url&id=${filterIn(ids)}`}):[];
 return Promise.all(rows.map(async r=>({id:r.id,senderId:r.sender_id,content:r.sender_id===userId?await exposeViewOnceMedia(r.content):maskViewedContent(r.content,viewed.has(r.id)?"viewed":"locked"),createdAt:new Date(r.created_at),senderName:users.find(u=>u.id===r.sender_id)?.name||"Member",senderAvatarUrl:users.find(u=>u.id===r.sender_id)?.avatar_url||null})));
}
export async function sendCommunityMessage(friendshipId:number,userId:number,content:string){
 if(!await friendshipFor(friendshipId,userId))throw new Error("Accept the friend request before messaging.");
 const rows=await request<DirectRow[]>("tp_chat_direct_messages",{method:"POST",body:{friendship_id:friendshipId,sender_id:userId,content:content.trim()},prefer:"return=representation"});return{success:true,id:rows[0]?.id};
}
export async function communityChannels(userId:number){
 const rows=await request<ChannelRow[]>("tp_chat_channels",{query:"select=id,name,slug,description,created_by,is_archived,created_at&is_archived=eq.false&order=created_at.asc&limit=200"});
 const members=await request<Array<{channel_id:number}>>("tp_chat_channel_members",{query:`select=channel_id&user_id=eq.${userId}`});const joined=new Set(members.map(m=>m.channel_id));
 return rows.map(c=>({id:c.id,name:c.name,slug:c.slug,description:c.description,joined:joined.has(c.id),createdAt:new Date(c.created_at)}));
}
export async function getCommunityChannelMemberIds(channelId: number) {
  const rows = await request<Array<{ user_id: number }>>("tp_chat_channel_members", {
    query: `select=user_id&channel_id=eq.${channelId}&limit=1000`,
  });
  return rows.map(row => row.user_id);
}

export async function getCommunityDirectMessageRecipient(friendshipId: number, senderId: number) {
  const rows = await request<FriendRow[]>("tp_chat_friend_requests", {
    query: `select=id,requester_id,recipient_id,status,created_at&id=eq.${friendshipId}&status=eq.accepted&limit=1`,
  });
  const friendship = rows[0];
  if (!friendship || (friendship.requester_id !== senderId && friendship.recipient_id !== senderId)) {
    throw new Error("This private chat is no longer available.");
  }
  return friendship.requester_id === senderId ? friendship.recipient_id : friendship.requester_id;
}

export async function joinCommunityChannel(channelId:number,userId:number){
 const c=await request<ChannelRow[]>("tp_chat_channels",{query:`select=id,is_archived&id=eq.${channelId}&limit=1`});if(!c[0]||c[0].is_archived)throw new Error("Channel unavailable.");
 await request("tp_chat_channel_members",{method:"POST",query:"on_conflict=channel_id,user_id",body:{channel_id:channelId,user_id:userId},prefer:"resolution=ignore-duplicates,return=minimal"});return{success:true};
}
export async function leaveCommunityChannel(channelId:number,userId:number){await request("tp_chat_channel_members",{method:"DELETE",query:`channel_id=eq.${channelId}&user_id=eq.${userId}`});return{success:true};}
async function assertChannelMember(channelId:number,userId:number){
 const rows=await request<Array<{channel_id:number}>>("tp_chat_channel_members",{query:`select=channel_id&channel_id=eq.${channelId}&user_id=eq.${userId}&limit=1`});if(!rows.length)throw new Error("Join this channel first.");
}
export async function communityChannelMessages(channelId:number,userId:number){
 await assertChannelMember(channelId,userId);
 const rows=await request<ChannelMessageRow[]>("tp_chat_channel_messages",{query:`select=id,channel_id,sender_id,content,created_at&channel_id=eq.${channelId}&order=created_at.asc&limit=500`});
 const receipts=rows.length?await request<Array<{message_id:number}>>("tp_chat_message_views",{query:`select=message_id&message_kind=eq.channel&user_id=eq.${userId}&message_id=${filterIn(rows.map(r=>r.id))}`}):[];
 const viewed=new Set(receipts.map(r=>r.message_id));
 const ids=[...new Set(rows.map(r=>r.sender_id))];const users=ids.length?await request<DbUser[]>("tp_chat_users",{query:`select=id,name,avatar_url&id=${filterIn(ids)}`}):[];
 return Promise.all(rows.map(async r=>({id:r.id,senderId:r.sender_id,content:r.sender_id===userId?await exposeViewOnceMedia(r.content):maskViewedContent(r.content,viewed.has(r.id)?"viewed":"locked"),createdAt:new Date(r.created_at),senderName:users.find(u=>u.id===r.sender_id)?.name||"Member",senderAvatarUrl:users.find(u=>u.id===r.sender_id)?.avatar_url||null})));
}

async function exposeViewOnceMedia(content:string):Promise<string>{
 const prefix="TP_CHAT_MSG_V2:";
 if(!content.startsWith(prefix))return content;
 try{
  const payload=JSON.parse(content.slice(prefix.length));
  if(payload.viewOnce!==true||!Array.isArray(payload.images))return content;
  const images=await Promise.all(payload.images.map(async(media:any)=>{
   if(!media||typeof media.storageKey!=="string")return media;
   const url=await storageGetSignedUrl(media.storageKey,60);
   const {storageKey:_privateKey,...safeMedia}=media;
   return {...safeMedia,url};
  }));
  return prefix+JSON.stringify({...payload,images});
 }catch(error){console.error("[View Once] Could not prepare private media:",error);throw new Error("Private media is temporarily unavailable.");}
}
function maskViewedContent(content:string,status:"locked"|"viewed"){
 if(!content.startsWith("TP_CHAT_MSG_V2:"))return content;
 try{const payload=JSON.parse(content.slice("TP_CHAT_MSG_V2:".length));if(payload.viewOnce===true)return "TP_CHAT_MSG_V2:"+JSON.stringify({caption:"",images:[],viewOnce:true,locked:status==="locked",viewed:status==="viewed"});}catch{}
 return content;
}
export async function openCommunityViewOnce(kind:"direct"|"channel",messageId:number,userId:number){
 const table=kind==="direct"?"tp_chat_direct_messages":"tp_chat_channel_messages";
 const rows=kind==="direct"?await request<DirectRow[]>(table,{query:`select=id,friendship_id,sender_id,content,created_at&id=eq.${messageId}&limit=1`}):await request<ChannelMessageRow[]>(table,{query:`select=id,channel_id,sender_id,content,created_at&id=eq.${messageId}&limit=1`});
 const message=rows[0] as (DirectRow|ChannelMessageRow|undefined);if(!message)throw new Error("Message is no longer available.");
 if(kind==="direct"){if(!await friendshipFor((message as DirectRow).friendship_id,userId))throw new Error("This private chat is no longer available.");}
 else await assertChannelMember((message as ChannelMessageRow).channel_id,userId);
 if(!message.content.startsWith("TP_CHAT_MSG_V2:"))throw new Error("This is not a View Once message.");
 let payload:any;try{payload=JSON.parse(message.content.slice("TP_CHAT_MSG_V2:".length));}catch{throw new Error("This message cannot be opened.");}
 if(payload.viewOnce!==true)throw new Error("This is not a View Once message.");
 const visibleContent=await exposeViewOnceMedia(message.content);
 if(message.sender_id!==userId){
  const inserted=await request<Array<{id:number}>>("tp_chat_message_views",{method:"POST",query:"on_conflict=message_kind,message_id,user_id",body:{message_kind:kind,message_id:messageId,user_id:userId},prefer:"resolution=ignore-duplicates,return=representation"});
  if(!inserted.length)throw new Error("You've already opened this View Once message.");
 }
 return {content:visibleContent};
}
export async function toggleCommunityMessageReaction(kind:"direct"|"channel",messageId:number,userId:number,emoji:string){
 const table=kind==="direct"?"tp_chat_direct_messages":"tp_chat_channel_messages";
 const rows=kind==="direct"?await request<DirectRow[]>(table,{query:"select=id,friendship_id,sender_id,content,created_at&id=eq."+messageId+"&limit=1"}):await request<ChannelMessageRow[]>(table,{query:"select=id,channel_id,sender_id,content,created_at&id=eq."+messageId+"&limit=1"});
 const message=rows[0] as (DirectRow|ChannelMessageRow|undefined);if(!message)throw new Error("Message is no longer available.");
 if(kind==="direct"){if(!await friendshipFor((message as DirectRow).friendship_id,userId))throw new Error("This private chat is no longer available.");}else await assertChannelMember((message as ChannelMessageRow).channel_id,userId);
 const prefix="TP_CHAT_MSG_V2:";let payload:any={caption:message.content,images:[]};
 if(message.content.startsWith(prefix)){try{payload={...payload,...JSON.parse(message.content.slice(prefix.length))};}catch{}}
 const reactions:Array<{emoji:string;userIds:number[]}>=Array.isArray(payload.reactions)?payload.reactions:[];const existing=reactions.find(r=>r.emoji===emoji);
 if(existing&&existing.userIds.includes(userId)){existing.userIds=existing.userIds.filter(id=>id!==userId);if(!existing.userIds.length)reactions.splice(reactions.indexOf(existing),1);}else if(existing)existing.userIds.push(userId);else reactions.push({emoji,userIds:[userId]});
 payload.reactions=reactions;const updated=await request<any[]>(table,{method:"PATCH",query:"id=eq."+messageId,body:{content:prefix+JSON.stringify(payload)},prefer:"return=representation"});
 if(!updated.length)throw new Error("Reaction could not be saved.");return{success:true};
}
export async function deleteCommunityMessage(kind:"direct"|"channel",messageId:number,userId:number,isAdmin:boolean){
 if(kind==="direct"){
  const rows=await request<DirectRow[]>("tp_chat_direct_messages",{query:`select=id,friendship_id,sender_id,content,created_at&id=eq.${messageId}&limit=1`});
  const message=rows[0];if(!message)throw new Error("Message is no longer available.");
  if(!isAdmin&&message.sender_id!==userId)throw new Error("You can delete only messages you sent.");
  if(!isAdmin&&!await friendshipFor(message.friendship_id,userId))throw new Error("This private chat is no longer available.");
  const deleted=await request<DirectRow[]>("tp_chat_direct_messages",{method:"DELETE",query:`id=eq.${messageId}${isAdmin?"":`&sender_id=eq.${userId}`}`,prefer:"return=representation"});
  if(!deleted.length)throw new Error("Message could not be deleted.");
  return{success:true};
 }
 const rows=await request<ChannelMessageRow[]>("tp_chat_channel_messages",{query:`select=id,channel_id,sender_id,content,created_at&id=eq.${messageId}&limit=1`});
 const message=rows[0];if(!message)throw new Error("Message is no longer available.");
 if(!isAdmin&&message.sender_id!==userId)throw new Error("You can delete only messages you sent.");
 if(!isAdmin)await assertChannelMember(message.channel_id,userId);
 const deleted=await request<ChannelMessageRow[]>("tp_chat_channel_messages",{method:"DELETE",query:`id=eq.${messageId}${isAdmin?"":`&sender_id=eq.${userId}`}`,prefer:"return=representation"});
 if(!deleted.length)throw new Error("Message could not be deleted.");
 return{success:true};
}
export async function sendCommunityChannelMessage(channelId:number,userId:number,content:string){
 await assertChannelMember(channelId,userId);const c=await request<ChannelRow[]>("tp_chat_channels",{query:`select=id,is_archived&id=eq.${channelId}&limit=1`});if(!c[0]||c[0].is_archived)throw new Error("Channel unavailable.");
 await request("tp_chat_channel_messages",{method:"POST",body:{channel_id:channelId,sender_id:userId,content:content.trim()},prefer:"return=minimal"});return{success:true};
}
export async function createCommunityChannel(name:string,slug:string,description:string,adminId:number){
 const rows=await request<ChannelRow[]>("tp_chat_channels",{method:"POST",body:{name,slug,description,created_by:adminId},prefer:"return=representation"});return{success:true,id:rows[0]?.id};
}
export async function editCommunityChannel(id:number,name:string,description:string){
 const rows=await request<ChannelRow[]>("tp_chat_channels",{method:"PATCH",query:`id=eq.${id}&is_archived=eq.false`,body:{name,description},prefer:"return=representation"});if(!rows.length)throw new Error("Channel not found.");return{success:true};
}
export async function removeCommunityChannel(id:number){
 const current=await request<ChannelRow[]>("tp_chat_channels",{query:`select=id,is_archived&id=eq.${id}&is_archived=eq.false&limit=1`});
 if(!current.length)throw new Error("Channel not found.");
 await request("tp_chat_channel_messages",{method:"DELETE",query:`channel_id=eq.${id}`});
 await request("tp_chat_channel_members",{method:"DELETE",query:`channel_id=eq.${id}`});
 const rows=await request<ChannelRow[]>("tp_chat_channels",{method:"DELETE",query:`id=eq.${id}`,prefer:"return=representation"});
 if(!rows.length)throw new Error("Channel could not be deleted.");
 return{success:true};
}
export async function createCommunityCallSignal(input:{callId:string;senderId:number;recipientId:number;signalType:"offer"|"answer"|"ice"|"hangup"|"reject";payload?:Record<string,unknown>}){
 const friendship=await friendshipFor(Number(input.payload?.friendshipId),input.senderId);
 if(!friendship||(friendship.requester_id!==input.recipientId&&friendship.recipient_id!==input.recipientId))throw new Error("Calls are available only between accepted friends.");
 await request("tp_chat_call_signals",{method:"POST",body:{call_id:input.callId,sender_id:input.senderId,recipient_id:input.recipientId,signal_type:input.signalType,payload:input.payload||{}},prefer:"return=minimal"});return{success:true};
}
export async function communityCallSignals(userId:number,afterId:number){
 const recent=new Date(Date.now()-10*60*1000).toISOString();
 return request<SignalRow[]>("tp_chat_call_signals",{query:`select=id,call_id,sender_id,recipient_id,signal_type,payload,created_at&recipient_id=eq.${userId}&id=gt.${afterId}&created_at=gte.${encodeURIComponent(recent)}&order=id.asc&limit=100`});
}


/* Dating & Hookup: all access is server-side and private coordinates never leave this module. */
type DatingProfileRow={user_id:number;date_of_birth:string;gender:string;interested_in:string[];intention:string;bio:string;city_label:string;education:string|null;work:string|null;pets:string|null;love_language:string|null;distance_unit:string;max_distance:number;latitude:number|null;longitude:number|null;photo_urls:string[];is_active:boolean;is_moderated:boolean;is_verified?:boolean;accepted_adult_terms_at:string};
type DatingSubscriptionRow={user_id:number;email:string;status:string;current_period_end:string|null;subscription_code:string|null;plan_code?:string|null};
function ageFromDob(dob:string){const d=new Date(dob+"T00:00:00Z");if(!Number.isFinite(d.getTime()))return 0;const now=new Date();let age=now.getUTCFullYear()-d.getUTCFullYear();if(now.getUTCMonth()<d.getUTCMonth()||(now.getUTCMonth()===d.getUTCMonth()&&now.getUTCDate()<d.getUTCDate()))age--;return age;}
function kmBetween(aLat:number,aLon:number,bLat:number,bLon:number){const rad=(n:number)=>n*Math.PI/180;const dLat=rad(bLat-aLat),dLon=rad(bLon-aLon);const x=Math.sin(dLat/2)**2+Math.cos(rad(aLat))*Math.cos(rad(bLat))*Math.sin(dLon/2)**2;return 6371*2*Math.atan2(Math.sqrt(x),Math.sqrt(1-x));}
async function assertDatingSubscription(userId:number){
 const rows=await request<DatingSubscriptionRow[]>("tp_chat_dating_subscriptions",{query:`select=user_id,status,current_period_end,subscription_code&user_id=eq.${userId}&limit=1`});
 const row=rows[0],valid=!!row&&["active","non_renewing"].includes(row.status)&&!!row.current_period_end&&new Date(row.current_period_end).getTime()>Date.now();
 return {active:valid,status:row?.status||"inactive",expiresAt:row?.current_period_end||null};
}
export async function datingSubscriptionStatus(userId:number){return assertDatingSubscription(userId);}
export async function updateDatingLocation(userId:number,latitude:number,longitude:number){
 if(!Number.isFinite(latitude)||latitude < -90||latitude > 90||!Number.isFinite(longitude)||longitude < -180||longitude > 180)throw new Error("Location coordinates are invalid.");
 const rows=await request<Array<{user_id:number}>>("tp_chat_dating_profiles",{query:`select=user_id&user_id=eq.${userId}&limit=1`});
 if(!rows[0])throw new Error("Create your dating profile before updating location.");
 await request("tp_chat_dating_profiles",{method:"PATCH",query:`user_id=eq.${userId}`,body:{latitude,longitude,updated_at:new Date().toISOString()},prefer:"return=minimal"});
 return {success:true,updatedAt:new Date().toISOString()};
}
export async function saveDatingProfile(userId:number,input:{dateOfBirth:string;gender:string;interestedIn:string[];intention:string;bio:string;cityLabel:string;education:string;work:string;pets:string;loveLanguage:string;distanceUnit:"km"|"mi";maxDistance:number;latitude?:number|null;longitude?:number|null;photoUrls:string[]}){
 if(ageFromDob(input.dateOfBirth)<18)throw new Error("Dating is only available to adults aged 18 and over.");
 if(input.photoUrls.length>5)throw new Error("You can add up to five profile photos.");
 if((input.latitude==null)!==(input.longitude==null))throw new Error("Location coordinates are incomplete.");
 const user=await request<DbUser[]>("tp_chat_users",{query:`select=id&id=eq.${userId}&limit=1`});if(!user[0])throw new Error("Account not found.");
 const values={user_id:userId,date_of_birth:input.dateOfBirth,gender:input.gender,interested_in:input.interestedIn,intention:input.intention,bio:input.bio.trim(),city_label:input.cityLabel.trim(),education:input.education.trim(),work:input.work.trim(),pets:input.pets,love_language:input.loveLanguage,distance_unit:input.distanceUnit,max_distance:input.maxDistance,latitude:input.latitude??null,longitude:input.longitude??null,photo_urls:input.photoUrls,is_active:true,is_moderated:true,accepted_adult_terms_at:new Date().toISOString(),updated_at:new Date().toISOString()};
 await request("tp_chat_dating_profiles",{method:"POST",query:"on_conflict=user_id",body:values,prefer:"resolution=merge-duplicates,return=minimal"});
 const saved=await myDatingProfile(userId);
 if(!saved)throw new Error("Your profile could not be confirmed after saving. Please try again.");
 return saved;
}
export async function myDatingProfile(userId:number){
 const rows=await request<DatingProfileRow[]>("tp_chat_dating_profiles",{query:`select=user_id,date_of_birth,gender,interested_in,intention,bio,city_label,education,work,pets,love_language,distance_unit,max_distance,photo_urls,is_active,is_moderated,is_verified&user_id=eq.${userId}&limit=1`});
 const p=rows[0];return p?{userId:p.user_id,dateOfBirth:p.date_of_birth,gender:p.gender,interestedIn:p.interested_in,intention:p.intention,bio:p.bio,cityLabel:p.city_label,education:p.education||"",work:p.work||"",pets:p.pets||"no_preference",loveLanguage:p.love_language||"",distanceUnit:p.distance_unit||"km",maxDistance:p.max_distance??50,photoUrls:p.photo_urls,isActive:p.is_active,isModerated:p.is_moderated,isVerified:!!p.is_verified}:null;
}
function viewerLatForFilter(p:DatingProfileRow,mine:DatingProfileRow,location?:{latitude:number;longitude:number}){const lat=location?.latitude??mine.latitude,lon=location?.longitude??mine.longitude;return lat!=null&&lon!=null&&p.latitude!=null&&p.longitude!=null?kmBetween(lat,lon,p.latitude,p.longitude):null;}
export async function discoverDatingProfiles(userId:number,location?:{latitude:number;longitude:number}){
 const mine=(await request<DatingProfileRow[]>("tp_chat_dating_profiles",{query:`select=user_id,gender,interested_in,latitude,longitude,distance_unit,max_distance&user_id=eq.${userId}&limit=1`}))[0];
 if(!mine)throw new Error("Create your dating profile before exploring people.");
 const [profiles,blocks,likes,matches]=await Promise.all([
  (async()=>{const all:DatingProfileRow[]=[];for(let offset=0;;offset+=1000){const page=await request<DatingProfileRow[]>("tp_chat_dating_profiles",{query:"select=user_id,date_of_birth,gender,interested_in,intention,bio,city_label,education,work,pets,love_language,latitude,longitude,photo_urls,is_active,is_moderated,is_verified&is_active=eq.true&is_moderated=eq.true&limit=1000&offset="+offset});all.push(...page);if(page.length<1000)break;}return all;})(),
  request<Array<{blocker_id:number;blocked_id:number}>>("tp_chat_dating_blocks",{query:`select=blocker_id,blocked_id&or=(blocker_id.eq.${userId},blocked_id.eq.${userId})`}),
  request<Array<{to_user_id:number}>>("tp_chat_dating_likes",{query:`select=to_user_id&from_user_id=eq.${userId}`}),
  request<Array<{user_one_id:number;user_two_id:number}>>("tp_chat_dating_matches",{query:`select=user_one_id,user_two_id&status=eq.active&or=(user_one_id.eq.${userId},user_two_id.eq.${userId})`}),
 ]);
 const blocked=new Set(blocks.flatMap(b=>[b.blocker_id,b.blocked_id]));const liked=new Set(likes.map(x=>x.to_user_id));const matched=new Set(matches.map(m=>m.user_one_id===userId?m.user_two_id:m.user_one_id));
 const maxKm=mine.distance_unit==="mi"?mine.max_distance*1.60934:mine.max_distance;
 const visible=profiles.filter(p=>{if(p.user_id===userId||blocked.has(p.user_id)||matched.has(p.user_id)||liked.has(p.user_id)||!p.is_active||!p.is_moderated||ageFromDob(p.date_of_birth)<18)return false;if(maxKm>=99999)return true;const distance=viewerLatForFilter(p,mine,location);return distance==null||distance<=maxKm;});
 const ids=visible.map(p=>p.user_id);const users=ids.length?await request<DbUser[]>("tp_chat_users",{query:"select=id,name,avatar_url&id="+filterIn(ids)}):[];
 const viewerLat=location?.latitude??mine.latitude,viewerLon=location?.longitude??mine.longitude;
 return visible.sort((a,b)=>Number(!!b.is_verified)-Number(!!a.is_verified)).map(p=>{const km=viewerLat!=null&&viewerLon!=null&&p.latitude!=null&&p.longitude!=null?kmBetween(viewerLat,viewerLon,p.latitude,p.longitude):null;const u=users.find(x=>x.id===p.user_id);return{userId:p.user_id,name:u?.name||"Member",age:ageFromDob(p.date_of_birth),avatarUrl:u?.avatar_url||null,gender:p.gender,intention:p.intention,bio:p.bio,cityLabel:p.city_label,education:p.education||"",work:p.work||"",pets:p.pets||"",loveLanguage:p.love_language||"",photoUrls:p.photo_urls,isVerified:!!p.is_verified,distanceKm:km==null?null:Math.max(1,Math.round(km)),distanceUnit:mine.distance_unit==="mi"?"mi":"km"};})
;
}
export async function likeDatingProfile(from:number,to:number){
 if(from===to)throw new Error("You cannot like your own profile.");
 const [target,blocks]=await Promise.all([
  request<DatingProfileRow[]>("tp_chat_dating_profiles",{query:`select=user_id,is_active,is_moderated&user_id=eq.${to}&limit=1`}),
  request<Array<{blocker_id:number;blocked_id:number}>>("tp_chat_dating_blocks",{query:`select=blocker_id,blocked_id&or=(and(blocker_id.eq.${from},blocked_id.eq.${to}),and(blocker_id.eq.${to},blocked_id.eq.${from}))`})
 ]);
 if(!target[0]?.is_active||!target[0]?.is_moderated||blocks.length)throw new Error("This profile is not available.");
 await request("tp_chat_dating_likes",{method:"POST",query:"on_conflict=from_user_id,to_user_id",body:{from_user_id:from,to_user_id:to},prefer:"resolution=ignore-duplicates,return=minimal"});
 const reciprocal=await request<Array<{id:number}>>("tp_chat_dating_likes",{query:`select=id&from_user_id=eq.${to}&to_user_id=eq.${from}&limit=1`});
 if(!reciprocal.length)return {matched:false};
 const one=Math.min(from,to),two=Math.max(from,to);
 const rows=await request<Array<{id:number}>>("tp_chat_dating_matches",{method:"POST",query:"on_conflict=user_one_id,user_two_id",body:{user_one_id:one,user_two_id:two,status:"active"},prefer:"resolution=ignore-duplicates,return=representation"});
 const existing=rows[0]|| (await request<Array<{id:number}>>("tp_chat_dating_matches",{query:`select=id&user_one_id=eq.${one}&user_two_id=eq.${two}&status=eq.active&limit=1`}))[0];
 return {matched:true,matchId:existing?.id||null};
}
export async function assertDatingMatch(matchId:number,userId:number){
 const rows=await request<Array<{id:number;user_one_id:number;user_two_id:number;status:string}>>("tp_chat_dating_matches",{query:`select=id,user_one_id,user_two_id,status&id=eq.${matchId}&status=eq.active&limit=1`});
 const m=rows[0];if(!m||(m.user_one_id!==userId&&m.user_two_id!==userId))throw new Error("This match is unavailable.");
 const [sub,blocks]=await Promise.all([assertDatingSubscription(userId),request<Array<{blocker_id:number;blocked_id:number}>>("tp_chat_dating_blocks",{query:`select=blocker_id,blocked_id&or=(and(blocker_id.eq.${m.user_one_id},blocked_id.eq.${m.user_two_id}),and(blocker_id.eq.${m.user_two_id},blocked_id.eq.${m.user_one_id}))`})]);
 if(!sub.active)throw new Error("Your Chat Premium subscription is inactive. Renew to use Dating chat.");
 if(blocks.length)throw new Error("This match is no longer available.");
 return m;
}
export async function datingMatches(userId:number){
 const rows=await request<Array<{id:number;user_one_id:number;user_two_id:number;created_at:string;status:string}>>("tp_chat_dating_matches",{query:`select=id,user_one_id,user_two_id,created_at,status&status=eq.active&or=(user_one_id.eq.${userId},user_two_id.eq.${userId})&order=created_at.desc&limit=100`});
 if(!rows.length)return [];
 const ids=rows.map(r=>r.user_one_id===userId?r.user_two_id:r.user_one_id);
 const [profiles,users,sub]=await Promise.all([
  request<DatingProfileRow[]>("tp_chat_dating_profiles",{query:`select=user_id,gender,intention,bio,city_label,photo_urls,is_verified&user_id=${filterIn(ids)}`}),
  request<DbUser[]>("tp_chat_users",{query:`select=id,name,avatar_url&id=${filterIn(ids)}`}),
  assertDatingSubscription(userId)
 ]);
 return rows.map(m=>{const id=m.user_one_id===userId?m.user_two_id:m.user_one_id;const p=profiles.find(x=>x.user_id===id);const u=users.find(x=>x.id===id);return{id:m.id,userId:id,name:u?.name||"Member",avatarUrl:u?.avatar_url||null,gender:p?.gender||"",intention:p?.intention||"",bio:p?.bio||"",photoUrls:p?.photo_urls||[],isVerified:!!p?.is_verified,createdAt:m.created_at,chatUnlocked:sub.active};});
}
export async function datingChatRecipient(matchId:number,userId:number){
 const match=await assertDatingMatch(matchId,userId);
 return match.user_one_id===userId?match.user_two_id:match.user_one_id;
}
const DATING_IMAGE_PREFIX="TP_DATING_IMAGE_V1:";
const datingSignedImageUrlCache=new Map<string,{url:string;expiresAt:number}>();
async function getDatingSignedImageUrl(storageKey:string){
 const cached=datingSignedImageUrlCache.get(storageKey);
 if(cached&&cached.expiresAt>Date.now()+30000)return cached.url;
 const url=await storageGetSignedUrl(storageKey,300);
 datingSignedImageUrlCache.set(storageKey,{url,expiresAt:Date.now()+270000});
 if(datingSignedImageUrlCache.size>1000){for(const [key,value] of datingSignedImageUrlCache){if(value.expiresAt<=Date.now())datingSignedImageUrlCache.delete(key);}}
 return url;
}
export async function datingMessages(matchId:number,userId:number){
 await assertDatingMatch(matchId,userId);
 const rows=await request<Array<{id:number;match_id:number;sender_id:number;content:string;created_at:string}>>("tp_chat_dating_messages",{query:`select=id,match_id,sender_id,content,created_at&match_id=eq.${matchId}&order=created_at.asc&limit=300`});
 return Promise.all(rows.map(async r=>{
  if(r.content.startsWith(DATING_IMAGE_PREFIX)){
   try{const image=JSON.parse(r.content.slice(DATING_IMAGE_PREFIX.length)) as {storageKey:string;mime:string};const imageUrl=await getDatingSignedImageUrl(image.storageKey);return{id:r.id,senderId:r.sender_id,content:"",imageUrl,createdAt:r.created_at};}catch{return{id:r.id,senderId:r.sender_id,content:"[Photo unavailable]",imageUrl:undefined,createdAt:r.created_at};}
  }
  return{id:r.id,senderId:r.sender_id,content:r.content,imageUrl:undefined,createdAt:r.created_at};
 }));
}
export async function sendDatingMessage(matchId:number,userId:number,content:string){
 await assertDatingMatch(matchId,userId);
 await request("tp_chat_dating_messages",{method:"POST",body:{match_id:matchId,sender_id:userId,content:content.trim()},prefer:"return=minimal"});
 return {success:true};
}
export async function blockDatingUser(blocker:number,blocked:number){
 if(blocker===blocked)throw new Error("You cannot block yourself.");
 await request("tp_chat_dating_blocks",{method:"POST",query:"on_conflict=blocker_id,blocked_id",body:{blocker_id:blocker,blocked_id:blocked},prefer:"resolution=ignore-duplicates,return=minimal"});
 const one=Math.min(blocker,blocked),two=Math.max(blocker,blocked);
 await request("tp_chat_dating_matches",{method:"PATCH",query:`user_one_id=eq.${one}&user_two_id=eq.${two}`,body:{status:"blocked"},prefer:"return=minimal"});
 return {success:true};
}
export async function reportDatingUser(reporter:number,reported:number,reason:string,details:string){
 if(reporter===reported)throw new Error("You cannot report yourself.");
 await request("tp_chat_dating_reports",{method:"POST",body:{reporter_id:reporter,reported_user_id:reported,reason,details},prefer:"return=minimal"});
 return {success:true};
}

export async function datingVerificationStatus(userId:number){
 const rows=await request<Array<{user_id:number;status:string;payment_reference:string|null;created_at:string}>>("tp_chat_dating_verification",{query:`select=user_id,status,payment_reference,created_at&user_id=eq.${userId}&limit=1`});
 const profile=await request<Array<{is_verified:boolean}>>("tp_chat_dating_profiles",{query:`select=is_verified&user_id=eq.${userId}&limit=1`});
 const row=rows[0];return {status:row?.status||"not_started",isVerified:!!profile[0]?.is_verified,paid:!!row?.payment_reference,createdAt:row?.created_at||null};
}
export async function recordDatingVerificationPayment(input:{userId:number;reference:string;email:string;amount:number;currency:string}){
 if(input.amount!==10000||input.currency!=="KES"||!input.reference||!input.email)return {success:false as const,reason:"payment_mismatch"};
 const existing=await request<Array<{user_id:number;status:string;payment_reference:string|null}>>("tp_chat_dating_verification",{query:`select=user_id,status,payment_reference&user_id=eq.${input.userId}&limit=1`});
 if(existing[0]?.status==="approved")return {success:true as const,status:"approved" as const};
 if(existing[0]?.payment_reference===input.reference)return {success:true as const,status:existing[0].status};
 const reused=await request<Array<{user_id:number}>>("tp_chat_dating_verification",{query:`select=user_id&payment_reference=eq.${encodeURIComponent(input.reference)}&limit=1`});
 if(reused.length)return {success:false as const,reason:"duplicate_reference"};
 await request("tp_chat_dating_verification",{method:"POST",query:"on_conflict=user_id",body:{user_id:input.userId,email:input.email.trim().toLowerCase(),payment_reference:input.reference,amount:10000,currency:"KES",status:"pending",updated_at:new Date().toISOString()},prefer:"resolution=merge-duplicates,return=minimal"});
 return {success:true as const,status:"pending" as const};
}
export async function listDatingVerificationApplications(){
 const rows=await request<Array<{user_id:number;email:string;status:string;payment_reference:string;created_at:string}>>("tp_chat_dating_verification",{query:"select=user_id,email,status,payment_reference,created_at&status=eq.pending&order=created_at.asc&limit=500"});
 if(!rows.length)return [];
 const ids=rows.map(r=>r.user_id);
 const [profiles,users]=await Promise.all([
  request<Array<{user_id:number;bio:string;city_label:string;photo_urls:string[]}>>("tp_chat_dating_profiles",{query:"select=user_id,bio,city_label,photo_urls&user_id="+filterIn(ids)}),
  request<DbUser[]>("tp_chat_users",{query:"select=id,name,avatar_url,email&id="+filterIn(ids)})
 ]);
 return rows.map(row=>({userId:row.user_id,email:row.email,status:row.status,paymentReference:row.payment_reference,createdAt:row.created_at,name:users.find(u=>u.id===row.user_id)?.name||"Member",avatarUrl:users.find(u=>u.id===row.user_id)?.avatar_url||null,...(profiles.find(p=>p.user_id===row.user_id)||{bio:"",city_label:"",photo_urls:[]})}));
}
export async function reviewDatingVerification(userId:number,adminId:number,approve:boolean){
 const rows=await request<Array<{user_id:number;status:string}>>("tp_chat_dating_verification",{query:`select=user_id,status&user_id=eq.${userId}&limit=1`});
 if(!rows[0]||rows[0].status!=="pending")throw new Error("This verification application is no longer pending.");
 const now=new Date().toISOString();
 await request("tp_chat_dating_verification",{method:"PATCH",query:`user_id=eq.${userId}&status=eq.pending`,body:{status:approve?"approved":"rejected",reviewed_by:adminId,reviewed_at:now,updated_at:now},prefer:"return=minimal"});
 await request("tp_chat_dating_profiles",{method:"PATCH",query:`user_id=eq.${userId}`,body:{is_verified:approve,verified_at:approve?now:null,updated_at:now},prefer:"return=minimal"});
 return {success:true,status:approve?"approved":"rejected"};
}
export async function recordPaystackDatingCharge(input:{eventKey:string;eventType:string;reference:string;email:string;amount:number;currency:string;customerCode?:string|null;subscriptionCode?:string|null;planCode?:string|null;periodEnd?:string|null;userId?:number|null}){
 const email=input.email.trim().toLowerCase();
 const validKes=input.amount===19000&&input.currency==="KES";
 const validUsd=input.amount===200&&input.currency==="USD";
 if((!validKes&&!validUsd)||!email||!input.reference)return {granted:false,reason:"payment_mismatch" as const};
 const matching=await request<DbUser[]>("tp_chat_users",{query:`select=id,email&email=ilike.${encodeURIComponent(email)}&limit=2`});
 if(matching.length!==1||(input.userId!=null&&matching[0].id!==input.userId))return {granted:false,reason:"account_email_not_unique_or_found" as const};
 const user=matching[0];
 const inserted=await request<Array<{id:number}>>("tp_chat_dating_paystack_events",{method:"POST",query:"on_conflict=event_key",body:{event_key:input.eventKey,event_type:input.eventType},prefer:"resolution=ignore-duplicates,return=representation"});
 if(!inserted.length)return {granted:false,reason:"duplicate_event" as const};
 const now=Date.now(),periodEnd=input.periodEnd&&Number.isFinite(Date.parse(input.periodEnd))?new Date(input.periodEnd):new Date(now+30*24*60*60*1000);
 const current=await request<DatingSubscriptionRow[]>("tp_chat_dating_subscriptions",{query:`select=user_id,email,status,current_period_end,subscription_code,plan_code&user_id=eq.${user.id}&limit=1`});
 const previousEnd=current[0]?.current_period_end?new Date(current[0].current_period_end):null;
 const end=previousEnd&&previousEnd.getTime()>periodEnd.getTime()?previousEnd:periodEnd;
 await request("tp_chat_dating_subscriptions",{method:"POST",query:"on_conflict=user_id",body:{user_id:user.id,email,provider:"paystack",customer_code:input.customerCode||null,subscription_code:input.subscriptionCode??current[0]?.subscription_code??null,plan_code:input.planCode??current[0]?.plan_code??null,status:"active",current_period_start:new Date(now).toISOString(),current_period_end:end.toISOString(),last_payment_reference:input.reference,updated_at:new Date().toISOString()},prefer:"resolution=merge-duplicates,return=minimal"});
 return {granted:true,reason:null,userId:user.id,expiresAt:end.toISOString()};
}

export async function recordPaystackDatingSubscription(input:{eventKey:string;email:string;customerCode?:string|null;subscriptionCode:string;planCode:string;periodEnd?:string|null}){
 const email=input.email.trim().toLowerCase();
 if(!email||!input.subscriptionCode||!input.planCode)return {stored:false,reason:"invalid_subscription_data" as const};
 const users=await request<DbUser[]>("tp_chat_users",{query:`select=id,email&email=ilike.${encodeURIComponent(email)}&limit=2`});
 if(users.length!==1)return {stored:false,reason:"account_email_not_unique_or_found" as const};
 await request("tp_chat_dating_paystack_events",{method:"POST",query:"on_conflict=event_key",body:{event_key:input.eventKey,event_type:"subscription.create"},prefer:"resolution=ignore-duplicates,return=minimal"});
 const current=await request<DatingSubscriptionRow[]>("tp_chat_dating_subscriptions",{query:`select=user_id,email,status,current_period_end,subscription_code&user_id=eq.${users[0].id}&limit=1`});
 const values={user_id:users[0].id,email,provider:"paystack",customer_code:input.customerCode||null,subscription_code:input.subscriptionCode,plan_code:input.planCode,...(input.periodEnd?{current_period_end:input.periodEnd}:{}),status:current[0]?.status==="active"||current[0]?.status==="non_renewing"?current[0].status:"inactive",updated_at:new Date().toISOString()};
 await request("tp_chat_dating_subscriptions",{method:"POST",query:"on_conflict=user_id",body:values,prefer:"resolution=merge-duplicates,return=minimal"});
 return {stored:true,userId:users[0].id};
}
export async function findDatingSubscriptionByEmail(email:string){
 const rows=await request<DatingSubscriptionRow[]>("tp_chat_dating_subscriptions",{query:`select=user_id,email,status,current_period_end,subscription_code&email=ilike.${encodeURIComponent(email.trim().toLowerCase())}&limit=2`});
 if(rows.length!==1||!rows[0].subscription_code)return null;
 const extra=await request<Array<{customer_code:string|null;plan_code:string|null}>>("tp_chat_dating_subscriptions",{query:`select=customer_code,plan_code&user_id=eq.${rows[0].user_id}&limit=1`});
 return {subscriptionCode:rows[0].subscription_code,customerCode:extra[0]?.customer_code||null,planCode:extra[0]?.plan_code||null};
}
