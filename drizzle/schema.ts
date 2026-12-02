import { boolean, int, mysqlEnum, mysqlTable, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

/** Core user table backing the Manus OAuth flow. */
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  avatarUrl: text("avatarUrl"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

/** The app intentionally has one fixed channel; admins can edit its public profile. */
export const channelSettings = mysqlTable("channel_settings", {
  id: int("id").autoincrement().primaryKey(),
  channelKey: varchar("channelKey", { length: 64 }).notNull().unique(),
  description: text("description").notNull(),
  bio: text("bio").notNull(),
  avatarUrl: varchar("avatarUrl", { length: 1024 }).notNull(),
  updatedBy: int("updatedBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/** Only accounts with the admin role can create or hide channel posts. */
export const channelPosts = mysqlTable("channel_posts", {
  id: int("id").autoincrement().primaryKey(),
  content: text("content").notNull(),
  authorId: int("authorId").notNull(),
  isHidden: boolean("isHidden").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

/** One active emoji reaction per member per post. */
export const postReactions = mysqlTable("post_reactions", {
  id: int("id").autoincrement().primaryKey(),
  postId: int("postId").notNull(),
  userId: int("userId").notNull(),
  emoji: varchar("emoji", { length: 16 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({
  postMemberUnique: uniqueIndex("post_reactions_post_member_unique").on(table.postId, table.userId),
}));

/** Reports are retained for admin review; hiding a post does not erase its report history. */
export const postReports = mysqlTable("post_reports", {
  id: int("id").autoincrement().primaryKey(),
  postId: int("postId").notNull(),
  reporterId: int("reporterId").notNull(),
  reason: mysqlEnum("reason", ["underage", "nonconsensual", "illegal", "other"]).notNull(),
  details: text("details"),
  status: mysqlEnum("status", ["open", "resolved"]).default("open").notNull(),
  resolvedBy: int("resolvedBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  resolvedAt: timestamp("resolvedAt"),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
