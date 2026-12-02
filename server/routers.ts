import { COOKIE_NAME } from "@shared/const";
import { ENV } from "./_core/env";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { createChannelPost, createGroupChatMessage, createPostReport, deleteMemberAccount, editChannelPost, ensureChannelSettings, getChannelFeed, getChannelMemberCount, getGroupChatMessages, getPostReports, hideChannelPost, hideGroupChatMessage, listChannelMembers, resolvePostReport, setChannelMemberRole, setGroupChatOpen, togglePostReaction, updateChannelAvatar, updateChannelSettings, updateMemberProfile } from "./db";
import { storagePutPublic } from "./storage";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

const reportReason = z.enum(["underage", "nonconsensual", "illegal", "other"]);
const allowedEmojis = ["❤️", "🔥", "😂", "👏", "👀"] as const;
function isChannelOwner(email?: string | null) {
  const ownerEmail = ENV.initialAdminEmail.trim().toLowerCase();
  return Boolean(ownerEmail && email?.trim().toLowerCase() === ownerEmail);
}
const ownerProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!isChannelOwner(ctx.user.email)) throw new TRPCError({ code: "FORBIDDEN", message: "Only the channel owner can manage admins." });
  return next();
});

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
    updateProfile: protectedProcedure.input(z.object({ name: z.string().trim().min(2).max(60) })).mutation(({ ctx, input }) => updateMemberProfile(ctx.user.id, input.name)),
    deleteMyAccount: protectedProcedure.mutation(async ({ ctx }) => {
      await deleteMemberAccount(ctx.user.openId, ctx.user.id);
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),
  channel: router({
    settings: protectedProcedure.query(() => ensureChannelSettings()),
    ownerStatus: protectedProcedure.query(({ ctx }) => ({ isOwner: isChannelOwner(ctx.user.email) })),
    adminMembers: ownerProcedure.query(() => listChannelMembers()),
    setMemberAdmin: ownerProcedure.input(z.object({ userId: z.number().int().positive(), makeAdmin: z.boolean() }))
      .mutation(async ({ ctx, input }) => {
        if (input.userId === ctx.user.id) throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot change your own owner access here." });
        const result = await setChannelMemberRole(input.userId, input.makeAdmin ? "admin" : "user");
        if (!result.success) throw new TRPCError({ code: "NOT_FOUND", message: "Member not found." });
        return result;
      }),
    feed: protectedProcedure.query(({ ctx }) => getChannelFeed(ctx.user.id)),
    groupMessages: protectedProcedure.query(() => getGroupChatMessages()),
    setGroupOpen: adminProcedure.input(z.object({ open: z.boolean() }))
      .mutation(({ ctx, input }) => setGroupChatOpen(input.open, ctx.user.id)),
    sendGroupMessage: protectedProcedure.input(z.object({ content: z.string().trim().min(1).max(2000) }))
      .mutation(async ({ ctx, input }) => {
        const result = await createGroupChatMessage(ctx.user.id, input.content);
        if (!result.success) throw new TRPCError({ code: "FORBIDDEN", message: "The group chat is currently closed." });
        return result;
      }),
    deleteGroupMessage: adminProcedure.input(z.object({ messageId: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        const result = await hideGroupChatMessage(input.messageId);
        if (!result.success) throw new TRPCError({ code: "NOT_FOUND", message: "This message is no longer available." });
        return result;
      }),
    memberCount: protectedProcedure.query(() => getChannelMemberCount()),
    react: protectedProcedure.input(z.object({ postId: z.number().int().positive(), emoji: z.enum(allowedEmojis) }))
      .mutation(async ({ ctx, input }) => {
        const result = await togglePostReaction(input.postId, ctx.user.id, input.emoji);
        if (!result.success) throw new TRPCError({ code: "NOT_FOUND", message: "This post is no longer available." });
        return result;
      }),
    report: protectedProcedure.input(z.object({ postId: z.number().int().positive(), reason: reportReason, details: z.string().trim().max(500).optional() }))
      .mutation(async ({ ctx, input }) => {
        const result = await createPostReport({ ...input, reporterId: ctx.user.id });
        if (!result.success) throw new TRPCError({ code: "NOT_FOUND", message: "This post is no longer available." });
        return result;
      }),
    uploadMedia: adminProcedure.input(z.object({ dataUrl: z.string().max(24_000_000), label: z.string().trim().min(1).max(100) }))
      .mutation(async ({ input }) => {
        const match = /^data:(image\/(?:png|jpeg|webp|gif)|video\/(?:mp4|webm|quicktime));base64,([A-Za-z0-9+/=]+)$/.exec(input.dataUrl);
        if (!match) throw new TRPCError({ code: "BAD_REQUEST", message: "Unsupported media format." });
        const mime = match[1];
        const data = Buffer.from(match[2], "base64");
        if (!data.length || data.length > 18 * 1024 * 1024) throw new TRPCError({ code: "BAD_REQUEST", message: "Each media file must be 18 MB or smaller." });
        const extensions: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
        const extension = extensions[mime];
        const uploaded = await storagePutPublic(`channel/media-${Date.now()}-${crypto.randomUUID()}.${extension}`, data, mime);
        return { url: uploaded.url, label: input.label, type: mime.startsWith("video/") ? "video" as const : "image" as const, fileName: `${input.label.replace(/[^a-zA-Z0-9-_ ]/g, "").trim() || "channel-media"}.${extension}` };
      }),
    publish: adminProcedure.input(z.object({ content: z.string().trim().min(1).max(30_000) }))
      .mutation(({ ctx, input }) => createChannelPost(ctx.user.id, input.content)),
    editPost: adminProcedure.input(z.object({ postId: z.number().int().positive(), content: z.string().trim().min(1).max(30_000) }))
      .mutation(async ({ input }) => {
        const result = await editChannelPost(input.postId, input.content);
        if (!result.success) throw new TRPCError({ code: "NOT_FOUND", message: "This broadcast is no longer available." });
        return result;
      }),
    hidePost: adminProcedure.input(z.object({ postId: z.number().int().positive() }))
      .mutation(({ input }) => hideChannelPost(input.postId)),
    saveSettings: adminProcedure.input(z.object({ description: z.string().trim().max(800), bio: z.string().trim().max(240) }))
      .mutation(({ ctx, input }) => updateChannelSettings({ ...input, updatedBy: ctx.user.id })),
    uploadAvatar: adminProcedure.input(z.object({ dataUrl: z.string().max(2_900_000) }))
      .mutation(async ({ ctx, input }) => {
        const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(input.dataUrl);
        if (!match) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a PNG, JPG, or WebP image." });
        const mime = match[1];
        const data = Buffer.from(match[2], "base64");
        if (data.length > 2 * 1024 * 1024) throw new TRPCError({ code: "BAD_REQUEST", message: "Images must be 2 MB or smaller." });
        const isPng = data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
        const isJpeg = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
        const isWebp = data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP";
        if (!(mime === "image/png" && isPng) && !(mime === "image/jpeg" && isJpeg) && !(mime === "image/webp" && isWebp)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "The image file could not be verified." });
        }
        const extension = mime === "image/jpeg" ? "jpg" : mime.split("/")[1];
        const uploaded = await storagePutPublic(`channel/avatar-${Date.now()}.${extension}`, data, mime);
        return updateChannelAvatar(uploaded.url, ctx.user.id);
      }),
    reports: adminProcedure.query(() => getPostReports()),
    resolveReport: adminProcedure.input(z.object({ reportId: z.number().int().positive() }))
      .mutation(({ ctx, input }) => resolvePostReport(input.reportId, ctx.user.id)),
  }),
});

export type AppRouter = typeof appRouter;
