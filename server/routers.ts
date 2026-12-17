import { COOKIE_NAME } from "@shared/const";
import { ENV } from "./_core/env";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { savePushSubscription, deletePushSubscription, getCommunityDirectMessageRecipient, getCommunityChannelMemberIds, createChannelPost, createChannelPostComment, deleteChannelPostComment, getChannelPostComments, createGroupChatMessage, createPostReport, deleteMemberAccount, editChannelPost, ensureChannelSettings, getChannelFeed, getChannelMemberCount, getGroupChatMessages, getPostReports, hideChannelPost, hideGroupChatMessage, listChannelMembers, resolvePostReport, setChannelMemberRole, setGroupChatOpen, togglePostReaction, updateChannelAvatar, updateChannelSettings, updateMemberProfile } from "./db";
import { storagePutPublic, storagePutPrivate } from "./storage";
import { TRPCError } from "@trpc/server";
import { searchCommunityUsers, communityRequests, sendCommunityRequest, respondCommunityRequest, communityFriends, communityMessages, sendCommunityMessage, communityChannels, joinCommunityChannel, leaveCommunityChannel, communityChannelMessages, sendCommunityChannelMessage, createCommunityChannel, editCommunityChannel, removeCommunityChannel, createCommunityCallSignal, communityCallSignals, deleteCommunityMessage, toggleCommunityMessageReaction, openCommunityViewOnce } from "./db";
import { z } from "zod";
import { isValidPushEndpoint, notifyPushSubscribers } from "./push";
import { datingSubscriptionStatus, datingVerificationStatus, recordDatingVerificationPayment, listDatingVerificationApplications, reviewDatingVerification, recordPaystackDatingCharge, updateDatingLocation, saveDatingProfile, myDatingProfile, discoverDatingProfiles, likeDatingProfile, datingMatches, datingMessages, sendDatingMessage, assertDatingMatch, datingChatRecipient, blockDatingUser, reportDatingUser } from "./db";

const reportReason = z.enum(["underage", "nonconsensual", "illegal", "other"]);
const COMMUNITY_MEDIA_PREFIX = "TP_CHAT_MEDIA_V1:";
const COMMUNITY_MESSAGE_PREFIX = "TP_CHAT_MSG_V2:";
async function requirePaidCommunityAccess(userId:number){
 const subscription=await datingSubscriptionStatus(userId);
 if(!subscription.active)throw new TRPCError({code:"FORBIDDEN",message:"A KES 190 monthly Dating & Hookup subscription is required to use Messages, Friends, Requests and Find people. Subscribe in Dating & Hookup to unlock these sections."});
}

function isCommunityImageMessage(content:string){if(content.startsWith(COMMUNITY_MEDIA_PREFIX))return true;if(!content.startsWith(COMMUNITY_MESSAGE_PREFIX))return false;try{return Array.isArray(JSON.parse(content.slice(COMMUNITY_MESSAGE_PREFIX.length)).images)&&JSON.parse(content.slice(COMMUNITY_MESSAGE_PREFIX.length)).images.length>0;}catch{return false;}}
const allowedEmojis = ["❤️", "🔥", "😂", "👏", "👀"] as const;
async function sendPushSafely(payload: { title: string; body: string; url?: string; tag?: string }, excludeUserId?: number, onlyUserIds?: number[]) {
  try { await notifyPushSubscribers(payload, excludeUserId, onlyUserIds); }
  catch (error) { console.warn("[Push] Notification dispatch failed:", error); }
}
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
  push: router({
    publicKey: publicProcedure.query(() => ({ publicKey: ENV.pushVapidPublicKey })),
    subscribe: protectedProcedure.input(z.object({ subscription: z.object({ endpoint: z.string().min(1).max(2048).refine(v=>v.startsWith("/chat-media/")&&!v.includes(".."),"Profile photos must be uploaded to Trending Now storage.").refine((value) => { try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; } catch { return false; } }, "Push endpoint must be a valid HTTPS URL."), expirationTime: z.number().nullable().optional(), keys: z.object({ p256dh: z.string().min(80).max(200), auth: z.string().min(16).max(100) }) }) }))
      .mutation(({ ctx, input }) => savePushSubscription(ctx.user.id, input.subscription)),
    unsubscribe: protectedProcedure.input(z.object({ endpoint: z.string().min(1).max(2048).refine(v=>v.startsWith("/chat-media/")&&!v.includes(".."),"Profile photos must be uploaded to Trending Now storage.") }))
      .mutation(({ ctx, input }) => deletePushSubscription(ctx.user.id, input.endpoint)),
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
        await sendPushSafely({ title: "New group message", body: (ctx.user.name || "Someone") + ": " + input.content.slice(0, 110), url: "/", tag: "group-message-" + Date.now() }, ctx.user.id);
        return result;
      }),
    deleteGroupMessage: protectedProcedure.input(z.object({ messageId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        try {
          const result = await hideGroupChatMessage(input.messageId, ctx.user.id, ctx.user.role === "admin");
          if (!result.success) throw new TRPCError({ code: "NOT_FOUND", message: "This message is no longer available." });
          return result;
        } catch (error) {
          if (error instanceof TRPCError) throw error;
          throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Message could not be deleted." });
        }
      }),
    memberCount: protectedProcedure.query(() => getChannelMemberCount()),
    react: protectedProcedure.input(z.object({ postId: z.number().int().positive(), emoji: z.enum(allowedEmojis) }))
      .mutation(async ({ ctx, input }) => {
        const result = await togglePostReaction(input.postId, ctx.user.id, input.emoji);
        if (!result.success) throw new TRPCError({ code: "NOT_FOUND", message: "This post is no longer available." });
        return result;
      }),
    comments: protectedProcedure.input(z.object({ postId: z.number().int().positive() }))
      .query(async ({ input }) => {
        try { return await getChannelPostComments(input.postId); }
        catch (error) { throw new TRPCError({ code: "NOT_FOUND", message: error instanceof Error ? error.message : "Comments could not be loaded." }); }
      }),
    addComment: protectedProcedure.input(z.object({ postId: z.number().int().positive(), content: z.string().trim().min(1).max(2000) }))
      .mutation(async ({ ctx, input }) => {
        try { return await createChannelPostComment(input.postId, ctx.user.id, input.content); }
        catch (error) { throw new TRPCError({ code: "NOT_FOUND", message: error instanceof Error ? error.message : "Comment could not be added." }); }
      }),
    deleteComment: protectedProcedure.input(z.object({ commentId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        try { return await deleteChannelPostComment(input.commentId, ctx.user.id, ctx.user.role === "admin"); }
        catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Comment could not be deleted." }); }
      }),
    report: protectedProcedure.input(z.object({ postId: z.number().int().positive(), reason: reportReason, details: z.string().trim().max(500).optional() }))
      .mutation(async ({ ctx, input }) => {
        const result = await createPostReport({ ...input, reporterId: ctx.user.id });
        if (!result.success) throw new TRPCError({ code: "NOT_FOUND", message: "This post is no longer available." });
        return result;
      }),
    uploadMedia: protectedProcedure.input(z.object({ dataUrl: z.string().max(26_000_000), label: z.string().trim().min(1).max(100), viewOnce: z.boolean().default(false) }))
      .mutation(async ({ input }) => {
        const match = /^data:(image\/(?:png|jpeg|webp|gif)|video\/(?:mp4|webm|quicktime));base64,([A-Za-z0-9+/=]+)$/.exec(input.dataUrl);
        if (!match) throw new TRPCError({ code: "BAD_REQUEST", message: "Unsupported media format." });
        const mime = match[1];
        const data = Buffer.from(match[2], "base64");
        if (!data.length || data.length > 18 * 1024 * 1024) throw new TRPCError({ code: "BAD_REQUEST", message: "Each media file must be 18 MB or smaller." });
        const extensions: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
        const extension = extensions[mime];
        const objectName = `community/media-${Date.now()}-${crypto.randomUUID()}.${extension}`;
        let url: string | null = null;
        let storageKey: string | null = null;
        if (input.viewOnce) {
          const uploaded = await storagePutPrivate(objectName, data, mime);
          storageKey = uploaded.key;
        } else {
          const uploaded = await storagePutPublic(objectName, data, mime);
          url = uploaded.url;
        }
        return { url: url || "", storageKey, label: input.label, type: mime.startsWith("video/") ? "video" as const : "image" as const, fileName: `${input.label.replace(/[^a-zA-Z0-9-_ ]/g, "").trim() || "channel-media"}.${extension}` };
      }),
    publish: adminProcedure.input(z.object({ content: z.string().trim().min(1).max(30_000) }))
      .mutation(async ({ ctx, input }) => {
        const result = await createChannelPost(ctx.user.id, input.content);
        let body = input.content;
        if (input.content.startsWith("TP_MEDIA_V1:")) {
          try {
            const parsed = JSON.parse(input.content.slice("TP_MEDIA_V1:".length)) as { text?: string; media?: Array<{ type?: string }> };
            body = parsed.media?.some(item => item.type === "video") ? "A new clip has been posted." : parsed.text?.trim() || "A new post has been shared.";
          } catch { body = "A new post has been shared."; }
        }
        await sendPushSafely({ title: "New post on Trending Now", body: body.slice(0, 120), url: "/", tag: "trending-post-" + Date.now() }, ctx.user.id);
        return result;
      }),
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
  dating: router({

    verificationStatus: protectedProcedure.query(({ctx})=>datingVerificationStatus(ctx.user.id)),
    initializeVerificationMobileMoney: protectedProcedure.input(z.object({phone:z.string().trim().min(9).max(16),provider:z.enum(["mpesa","atl"])})).mutation(async({ctx,input})=>{
      const email=ctx.user.email?.trim().toLowerCase();
      if(!email)throw new TRPCError({code:"PRECONDITION_FAILED",message:"Add an email address to your account before payment."});
      if(!ENV.paystackSecretKey)throw new TRPCError({code:"SERVICE_UNAVAILABLE",message:"Paystack is not configured."});
      const digits=input.phone.replace(/\\D/g,""),national=digits.startsWith("254")?digits.slice(3):digits.startsWith("0")?digits.slice(1):digits;
      if(!/^[17][0-9]{8}$/.test(national))throw new TRPCError({code:"BAD_REQUEST",message:"Enter a valid Kenyan mobile-money number."});
      const response=await fetch("https://api.paystack.co/charge",{method:"POST",headers:{Authorization:"Bearer "+ENV.paystackSecretKey,"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({email,amount:10000,currency:"KES",mobile_money:{phone:"+254"+national,provider:input.provider},metadata:{app:"Trending Now",purpose:"dating_lifetime_verification",user_id:ctx.user.id}}),signal:AbortSignal.timeout(15000)});
      const result=await response.json() as {status?:boolean;message?:string;data?:{reference?:string;status?:string;display_text?:string}};
      if(!response.ok||!result.status||!result.data?.reference)throw new TRPCError({code:"BAD_GATEWAY",message:result.message||"Could not start Paystack payment."});
      return {reference:result.data.reference,status:result.data.status||"pending",displayText:result.data.display_text||"Approve the payment prompt on your phone."};
    }),
    verifyLifetimeVerification: protectedProcedure.input(z.object({reference:z.string().trim().min(8).max(100)})).mutation(async({ctx,input})=>{
      if(!ENV.paystackSecretKey)throw new TRPCError({code:"SERVICE_UNAVAILABLE",message:"Payment verification is unavailable."});
      const response=await fetch("https://api.paystack.co/transaction/verify/"+encodeURIComponent(input.reference),{headers:{Authorization:"Bearer "+ENV.paystackSecretKey,Accept:"application/json"},signal:AbortSignal.timeout(12000)});
      const result=await response.json() as {status?:boolean;message?:string;data?:any};
      if(!response.ok||!result.status||!result.data)throw new TRPCError({code:"BAD_GATEWAY",message:result.message||"Could not verify payment."});
      const p=result.data,meta=p.metadata&&typeof p.metadata==="object"?p.metadata:{},email=String(p.customer?.email||"").trim().toLowerCase();
      if(meta.purpose!=="dating_lifetime_verification"||Number(meta.user_id)!==ctx.user.id||Number(p.amount)!==10000||String(p.currency||"")!=="KES"||email!==ctx.user.email?.trim().toLowerCase())throw new TRPCError({code:"FORBIDDEN",message:"This payment does not match the KSh 100 lifetime verification for your account."});
      const status=String(p.status||"").toLowerCase();
      if(status==="success"){
        const saved=await recordDatingVerificationPayment({userId:ctx.user.id,reference:String(p.reference||input.reference),email,amount:Number(p.amount),currency:String(p.currency)});
        if(!saved.success)throw new TRPCError({code:"CONFLICT",message:"This Paystack reference has already been used."});
        return {status:"success" as const,applicationStatus:saved.status};
      }
      if(["failed","abandoned","reversed"].includes(status))return {status:"failed" as const};
      return {status:"pending" as const};
    }),
    verificationApplications: adminProcedure.query(()=>listDatingVerificationApplications()),
    reviewVerification: adminProcedure.input(z.object({userId:z.number().int().positive(),approve:z.boolean()})).mutation(async({ctx,input})=>{
      try{return await reviewDatingVerification(input.userId,ctx.user.id,input.approve);}
      catch(e){throw new TRPCError({code:"CONFLICT",message:e instanceof Error?e.message:"Verification review failed."});}
    }),
    paymentInfo: protectedProcedure.query(async ({ctx}) => ({userId:ctx.user.id,email:ctx.user.email?.trim().toLowerCase()||"",publicKey:ENV.paystackPublicKey.trim(),planCode:ENV.paystackDatingPlanCode,...(await datingSubscriptionStatus(ctx.user.id)),monthlyPrice:"USD 2.00 by card or KES 190 by mobile money / 30 days",configuration:{publicKeyConfigured:Boolean(ENV.paystackPublicKey.trim()),planCodeConfigured:Boolean(ENV.paystackDatingPlanCode),accountEmailConfigured:Boolean(ctx.user.email?.trim())}})),
    initializeMobileMoneyPayment: protectedProcedure.input(z.object({
      phone: z.string().trim().min(9).max(16),
      provider: z.enum(["mpesa", "atl"]),
    })).mutation(async ({ ctx, input }) => {
      const email = ctx.user.email?.trim().toLowerCase();
      if (!email) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Add an email address to your Trending Now account before subscribing." });
      if (!ENV.paystackSecretKey) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Mobile money payments are not configured yet." });
      // Accept common Kenyan input styles (07..., 01..., 254..., +254...),
      // then send Paystack the international +254 format documented for Kenya.
      const phoneDigits = input.phone.replace(/\\D/g, "");
      const nationalPhone = phoneDigits.startsWith("254") ? phoneDigits.slice(3) : phoneDigits.startsWith("0") ? phoneDigits.slice(1) : phoneDigits;
      if (!/^[17][0-9]{8}$/.test(nationalPhone)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a valid Kenyan M-PESA or Airtel Money number, e.g. 0712345678 or +254712345678." });
      }
      const phone = "+254" + nationalPhone;
      const response = await fetch("https://api.paystack.co/charge", {
        method: "POST",
        headers: { Authorization: "Bearer " + ENV.paystackSecretKey, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          email,
          amount: 19000,
          currency: "KES",
          mobile_money: { phone, provider: input.provider },
          metadata: { app: "Trending Now", purpose: "dating_chat_mobile_money", user_id: ctx.user.id, mobile_money_provider: input.provider },
        }),
        signal: AbortSignal.timeout(15000),
      });
      const result = await response.json() as { status?: boolean; message?: string; data?: { reference?: string; status?: string; display_text?: string } };
      if (!response.ok || !result.status || !result.data?.reference) {
        console.error("[Paystack] Dating mobile money charge failed:", result.message || response.status);
        throw new TRPCError({ code: "BAD_GATEWAY", message: result.message || "Could not send the mobile money payment prompt. Please try again." });
      }
      return { reference: result.data.reference, status: result.data.status || "pending", displayText: result.data.display_text || "Check your phone and approve the payment prompt." };
    }),
    verifyCardPayment: protectedProcedure.input(z.object({ reference: z.string().trim().min(8).max(100) })).mutation(async ({ ctx, input }) => {
      if (!ENV.paystackSecretKey) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Payment verification is temporarily unavailable." });
      const response = await fetch("https://api.paystack.co/transaction/verify/" + encodeURIComponent(input.reference), { headers: { Authorization: "Bearer " + ENV.paystackSecretKey, Accept: "application/json" }, signal: AbortSignal.timeout(12000) });
      const result = await response.json() as { status?: boolean; message?: string; data?: any };
      if (!response.ok || !result.status || !result.data) throw new TRPCError({ code: "BAD_GATEWAY", message: result.message || "Could not verify card payment." });
      const payment = result.data, metadata = payment.metadata && typeof payment.metadata === "object" ? payment.metadata : {};
      const email = String(payment.customer?.email || "").trim().toLowerCase();
      if (metadata.purpose !== "dating_chat_card_subscription" || Number(metadata.user_id) !== ctx.user.id || Number(payment.amount) !== 200 || String(payment.currency || "") !== "USD" || payment.channel === "mobile_money" || email !== ctx.user.email?.trim().toLowerCase()) throw new TRPCError({ code: "FORBIDDEN", message: "This transaction does not match the $2.00 USD card subscription for your account." });
      const status = String(payment.status || "").toLowerCase();
      if (status === "success") {
        const recorded = await recordPaystackDatingCharge({ eventKey: "charge.success:" + String(payment.reference || input.reference), eventType: "charge.success", reference: String(payment.reference || input.reference), email, amount: Number(payment.amount), currency: String(payment.currency), customerCode: payment.customer?.customer_code || null, userId: ctx.user.id });
        if (!recorded.granted && recorded.reason === "duplicate_event") {
          const existing = await datingSubscriptionStatus(ctx.user.id);
          if (existing.active) return { status: "success" as const, accessGranted: true };
          return { status: "pending" as const, accessGranted: false };
        }
        if (!recorded.granted) throw new TRPCError({ code: "PRECONDITION_FAILED", message: recorded.reason === "account_email_not_unique_or_found" ? "Payment succeeded, but your account could not be matched. Contact support." : "This payment could not activate your subscription. Contact support." });
        return { status: "success" as const, accessGranted: true };
      }
      if (["failed", "abandoned", "reversed"].includes(status)) return { status: "failed" as const, accessGranted: false, message: payment.gateway_response || payment.message || "Payment was not completed." };
      return { status: "pending" as const, accessGranted: false };
    }),
    verifyMobileMoneyPayment: protectedProcedure.input(z.object({ reference: z.string().trim().min(8).max(100) })).mutation(async ({ ctx, input }) => {
      if (!ENV.paystackSecretKey) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Payment verification is temporarily unavailable." });
      const response = await fetch("https://api.paystack.co/transaction/verify/" + encodeURIComponent(input.reference), {
        headers: { Authorization: "Bearer " + ENV.paystackSecretKey, Accept: "application/json" },
        signal: AbortSignal.timeout(12000),
      });
      const result = await response.json() as { status?: boolean; message?: string; data?: any };
      if (!response.ok || !result.status || !result.data) throw new TRPCError({ code: "BAD_GATEWAY", message: result.message || "Could not check payment status. Try again." });
      const payment = result.data;
      const metadata = payment.metadata && typeof payment.metadata === "object" ? payment.metadata : {};
      const email = String(payment.customer?.email || "").trim().toLowerCase();
      if (metadata.purpose !== "dating_chat_mobile_money" || Number(metadata.user_id) !== ctx.user.id || Number(payment.amount) !== 19000 || String(payment.currency || "") !== "KES" || payment.channel !== "mobile_money" || email !== ctx.user.email?.trim().toLowerCase()) {
        throw new TRPCError({ code: "FORBIDDEN", message: "This payment does not match your account or the KES 190 dating payment." });
      }
      const status = String(payment.status || "").toLowerCase();
      if (status === "success") {
        const recorded = await recordPaystackDatingCharge({
          eventKey: "charge.success:" + String(payment.reference || input.reference),
          eventType: "charge.success",
          reference: String(payment.reference || input.reference),
          email,
          amount: Number(payment.amount),
          currency: String(payment.currency),
          customerCode: payment.customer?.customer_code || null,
          userId: ctx.user.id,
        });
        if (!recorded.granted && recorded.reason === "account_email_not_unique_or_found") {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Your payment succeeded, but your account is still being matched. Please refresh shortly or contact support." });
        }
        return { status: "success" as const, accessGranted: recorded.granted };
      }
      if (["failed", "abandoned", "reversed"].includes(status)) return { status: "failed" as const, accessGranted: false, message: payment.gateway_response || payment.message || "Payment was not completed." };
      return { status: "pending" as const, accessGranted: false };
    }),
    uploadPhoto: protectedProcedure.input(z.object({dataUrl:z.string().max(7_100_000)})).mutation(async({ctx,input})=>{
      const match=/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(input.dataUrl);
      if(!match)throw new TRPCError({code:"BAD_REQUEST",message:"Choose a JPG, PNG or WebP photo."});
      const mime=match[1],data=Buffer.from(match[2],"base64");
      if(!data.length||data.length>5*1024*1024)throw new TRPCError({code:"BAD_REQUEST",message:"Each profile photo must be 5 MB or smaller."});
      const isJpeg=mime==="image/jpeg"&&data[0]===0xff&&data[1]===0xd8&&data[2]===0xff;
      const isPng=mime==="image/png"&&data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
      const isWebp=mime==="image/webp"&&data.toString("ascii",0,4)==="RIFF"&&data.toString("ascii",8,12)==="WEBP";
      if(!(isJpeg||isPng||isWebp))throw new TRPCError({code:"BAD_REQUEST",message:"The photo file could not be verified."});
      const ext=mime==="image/jpeg"?"jpg":mime.split("/")[1];
      const uploaded=await storagePutPublic("dating/profile-"+ctx.user.id+"-"+crypto.randomUUID()+"."+ext,data,mime);
      return {url:uploaded.url};
    }),
    updateLocation: protectedProcedure.input(z.object({latitude:z.number().min(-90).max(90),longitude:z.number().min(-180).max(180)})).mutation(async({ctx,input})=>{
      try{return await updateDatingLocation(ctx.user.id,input.latitude,input.longitude);}
      catch(e){throw new TRPCError({code:"BAD_REQUEST",message:e instanceof Error?e.message:"Location could not be updated"});}
    }),
    profile: protectedProcedure.query(({ctx})=>myDatingProfile(ctx.user.id)),
    saveProfile: protectedProcedure.input(z.object({
      dateOfBirth:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      gender:z.enum(["woman","man","nonbinary","other"]),
      interestedIn:z.array(z.enum(["woman","man","nonbinary","other"])).min(1).max(4),
      intention:z.enum(["friendship","casual_dating","serious_relationship","hookup","sugar_dating","sugar_mummy"]),
      bio:z.string().trim().max(600).default(""),
      cityLabel:z.string().trim().max(100).default(""),
      education:z.string().trim().max(100).default(""),
      work:z.string().trim().max(100).default(""),
      pets:z.enum(["no_preference","have_pets","love_pets","no_pets","allergic"]).default("no_preference"),
      loveLanguage:z.enum(["","words","quality_time","gifts","acts","touch"]).default(""),
      distanceUnit:z.enum(["km","mi"]).default("km"),
      maxDistance:z.number().min(1).max(99999).default(50),
      latitude:z.number().min(-90).max(90).nullable().optional(),
      longitude:z.number().min(-180).max(180).nullable().optional(),
      photoUrls:z.array(z.string().min(1).max(2048).refine(v=>v.startsWith("/chat-media/")&&!v.includes(".."),"Profile photos must be uploaded to Trending Now storage.")).max(5),
      confirmAdult:z.literal(true)
    })).mutation(async({ctx,input})=>{
      try{return await saveDatingProfile(ctx.user.id,{...input});}
      catch(e){throw new TRPCError({code:"BAD_REQUEST",message:e instanceof Error?e.message:"Profile could not be saved"});}
    }),
    discover: protectedProcedure.input(z.object({latitude:z.number().min(-90).max(90).optional(),longitude:z.number().min(-180).max(180).optional()})).query(async({ctx,input})=>{
      try{return await discoverDatingProfiles(ctx.user.id,input.latitude!==undefined&&input.longitude!==undefined?{latitude:input.latitude,longitude:input.longitude}:undefined);}
      catch(e){throw new TRPCError({code:"BAD_REQUEST",message:e instanceof Error?e.message:"Profiles could not be loaded"});}
    }),
    like: protectedProcedure.input(z.object({userId:z.number().int().positive()})).mutation(async({ctx,input})=>{
      try{
        const result=await likeDatingProfile(ctx.user.id,input.userId);
        if(result.matched){
          await Promise.all([
            sendPushSafely({title:"It's a match!",body:(ctx.user.name||"Someone")+" liked you back. Open Dating to say hello.",url:"/",tag:"dating-match-"+result.matchId+"-recipient"},undefined,[input.userId]),
            sendPushSafely({title:"It's a match!",body:"You have a new mutual match. Open Dating to say hello.",url:"/",tag:"dating-match-"+result.matchId+"-you"},undefined,[ctx.user.id]),
          ]);
        }
        return result;
      }catch(e){throw new TRPCError({code:"FORBIDDEN",message:e instanceof Error?e.message:"Could not like profile"});}
    }),
    matches: protectedProcedure.query(({ctx})=>datingMatches(ctx.user.id)),
    messages: protectedProcedure.input(z.object({matchId:z.number().int().positive()})).query(async({ctx,input})=>{
      try{return await datingMessages(input.matchId,ctx.user.id);}
      catch(e){throw new TRPCError({code:"FORBIDDEN",message:e instanceof Error?e.message:"Dating chat is locked"});}
    }),
    sendMessage: protectedProcedure.input(z.object({matchId:z.number().int().positive(),content:z.string().trim().min(1).max(5000)})).mutation(async({ctx,input})=>{
      try{
        const recipientId=await datingChatRecipient(input.matchId,ctx.user.id);
        const result=await sendDatingMessage(input.matchId,ctx.user.id,input.content);
        let notificationBody=input.content;
        if(notificationBody.startsWith("TP_DATING_REPLY_V1:")){try{notificationBody=JSON.parse(notificationBody.slice("TP_DATING_REPLY_V1:".length)).text||"Replied to your message.";}catch{notificationBody="Replied to your message.";}}
        await sendPushSafely({title:"New dating message from "+(ctx.user.name||"Someone"),body:notificationBody.slice(0,110)||"You received a new message.",url:"/",tag:"dating-message-"+input.matchId+"-"+Date.now()},undefined,[recipientId]);
        return result;
      }catch(e){throw new TRPCError({code:"FORBIDDEN",message:e instanceof Error?e.message:"Dating chat is locked"});}
    }),
    sendImage: protectedProcedure.input(z.object({matchId:z.number().int().positive(),dataUrl:z.string().max(7_100_000)})).mutation(async({ctx,input})=>{
      try{
        await assertDatingMatch(input.matchId,ctx.user.id);
        const match=/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(input.dataUrl);
        if(!match)throw new TRPCError({code:"BAD_REQUEST",message:"Choose a JPG, PNG or WebP image."});
        const mime=match[1],data=Buffer.from(match[2],"base64");
        if(!data.length||data.length>5*1024*1024)throw new TRPCError({code:"BAD_REQUEST",message:"Chat photos must be 5 MB or smaller."});
        const valid=(mime==="image/jpeg"&&data[0]===0xff&&data[1]===0xd8&&data[2]===0xff)||(mime==="image/png"&&data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))||(mime==="image/webp"&&data.toString("ascii",0,4)==="RIFF"&&data.toString("ascii",8,12)==="WEBP");
        if(!valid)throw new TRPCError({code:"BAD_REQUEST",message:"The image file could not be verified."});
        const ext=mime==="image/jpeg"?"jpg":mime.split("/")[1];
        const uploaded=await storagePutPrivate("dating/chat/"+input.matchId+"/"+ctx.user.id+"/"+crypto.randomUUID()+"."+ext,data,mime);
        const recipientId=await datingChatRecipient(input.matchId,ctx.user.id);
        await sendDatingMessage(input.matchId,ctx.user.id,"TP_DATING_IMAGE_V1:"+JSON.stringify({storageKey:uploaded.key,mime}));
        await sendPushSafely({title:"Photo from "+(ctx.user.name||"your match"),body:"Your match sent you a photo. Tap to view it.",url:"/",tag:"dating-photo-"+input.matchId+"-"+Date.now()},undefined,[recipientId]);
        return {success:true};
      }catch(e){if(e instanceof TRPCError)throw e;throw new TRPCError({code:"FORBIDDEN",message:e instanceof Error?e.message:"Photo could not be sent"});}
    }),
    block: protectedProcedure.input(z.object({userId:z.number().int().positive()})).mutation(({ctx,input})=>blockDatingUser(ctx.user.id,input.userId)),
    report: protectedProcedure.input(z.object({userId:z.number().int().positive(),reason:z.enum(["underage","harassment","fake_profile","nonconsensual","other"]),details:z.string().trim().max(1000).default("")})).mutation(({ctx,input})=>reportDatingUser(ctx.user.id,input.userId,input.reason,input.details))
  }),
  community: router({
    searchUsers: protectedProcedure.input(z.object({q:z.string().trim().min(2).max(60)})).query(async({ctx,input})=>{await requirePaidCommunityAccess(ctx.user.id);return searchCommunityUsers(ctx.user.id,input.q);}),
    requests: protectedProcedure.query(async({ctx})=>{await requirePaidCommunityAccess(ctx.user.id);return communityRequests(ctx.user.id);}),
    friends: protectedProcedure.query(async({ctx})=>{await requirePaidCommunityAccess(ctx.user.id);return communityFriends(ctx.user.id);}),
    sendFriendRequest: protectedProcedure.input(z.object({userId:z.number().int().positive()})).mutation(async({ctx,input})=>{await requirePaidCommunityAccess(ctx.user.id);try{return await sendCommunityRequest(ctx.user.id,input.userId);}catch(e){throw new TRPCError({code:"BAD_REQUEST",message:e instanceof Error?e.message:"Could not send request"});}}),
    respondFriendRequest: protectedProcedure.input(z.object({requestId:z.number().int().positive(),accept:z.boolean()})).mutation(async({ctx,input})=>{await requirePaidCommunityAccess(ctx.user.id);try{return await respondCommunityRequest(input.requestId,ctx.user.id,input.accept);}catch(e){throw new TRPCError({code:"FORBIDDEN",message:e instanceof Error?e.message:"Could not update request"});}}),
    messages: protectedProcedure.input(z.object({friendshipId:z.number().int().positive()})).query(async({ctx,input})=>{await requirePaidCommunityAccess(ctx.user.id);try{return await communityMessages(input.friendshipId,ctx.user.id);}catch(e){throw new TRPCError({code:"FORBIDDEN",message:e instanceof Error?e.message:"Could not load chat"});}}),
    sendMessage: protectedProcedure.input(z.object({friendshipId:z.number().int().positive(),content:z.string().trim().min(1).max(30000)})).mutation(async({ctx,input})=>{
      await requirePaidCommunityAccess(ctx.user.id);
      // Any authenticated community member may share media with friends.
      let result;
      try { result = await sendCommunityMessage(input.friendshipId,ctx.user.id,input.content); }
      catch(e) { throw new TRPCError({code:"FORBIDDEN",message:e instanceof Error?e.message:"Could not send message"}); }
      try {
        const recipientId = await getCommunityDirectMessageRecipient(input.friendshipId,ctx.user.id);
        await sendPushSafely({title:"New message from "+(ctx.user.name||"Someone"),body:"You have a new private message from "+(ctx.user.name||"someone")+". Tap to reply.",url:"/community?friendship="+input.friendshipId,tag:"direct-message-"+input.friendshipId+"-"+Date.now()},undefined,[recipientId]);
      } catch(error) { console.warn("[Push] Private message notification failed:",error); }
      return result;
    }),
    channels: protectedProcedure.query(({ctx})=>communityChannels(ctx.user.id)),
    joinChannel: protectedProcedure.input(z.object({channelId:z.number().int().positive()})).mutation(({ctx,input})=>joinCommunityChannel(input.channelId,ctx.user.id)),
    leaveChannel: protectedProcedure.input(z.object({channelId:z.number().int().positive()})).mutation(({ctx,input})=>leaveCommunityChannel(input.channelId,ctx.user.id)),
    channelMessages: protectedProcedure.input(z.object({channelId:z.number().int().positive()})).query(({ctx,input})=>communityChannelMessages(input.channelId,ctx.user.id)),
    sendChannelMessage: protectedProcedure.input(z.object({channelId:z.number().int().positive(),content:z.string().trim().min(1).max(30000)})).mutation(async({ctx,input})=>{
      // Any authenticated channel member may share media.
      const result = await sendCommunityChannelMessage(input.channelId,ctx.user.id,input.content);
      try {
        const memberIds = await getCommunityChannelMemberIds(input.channelId);
        const media = input.content.startsWith(COMMUNITY_MEDIA_PREFIX) || input.content.startsWith(COMMUNITY_MESSAGE_PREFIX);
        let preview = input.content; if (input.content.startsWith(COMMUNITY_MESSAGE_PREFIX)) { try { preview = JSON.parse(input.content.slice(COMMUNITY_MESSAGE_PREFIX.length)).caption || "A new message or clip was shared."; } catch { preview = "A new message or clip was shared."; } } const body = media && !preview.trim() ? "A new message or clip was shared in a channel." : (ctx.user.name || "Someone") + ": " + preview.slice(0,100);
        await sendPushSafely({title:"New update in a channel",body,url:"/community?channel="+input.channelId,tag:"community-channel-"+input.channelId+"-"+Date.now()},ctx.user.id,memberIds);
      } catch(error) { console.warn("[Push] Channel notification failed:",error); }
      return result;
    }),
    openViewOnce: protectedProcedure.input(z.object({kind:z.enum(["direct","channel"]),messageId:z.number().int().positive()})).mutation(async({ctx,input})=>{if(input.kind==="direct")await requirePaidCommunityAccess(ctx.user.id);try{return await openCommunityViewOnce(input.kind,input.messageId,ctx.user.id);}catch(e){throw new TRPCError({code:"FORBIDDEN",message:e instanceof Error?e.message:"This message is no longer available"});}}),
    deleteMessage: protectedProcedure.input(z.object({kind:z.enum(["direct","channel"]),messageId:z.number().int().positive()})).mutation(async({ctx,input})=>{if(input.kind==="direct")await requirePaidCommunityAccess(ctx.user.id);try{return await deleteCommunityMessage(input.kind,input.messageId,ctx.user.id,ctx.user.role==="admin");}catch(e){throw new TRPCError({code:"FORBIDDEN",message:e instanceof Error?e.message:"Message could not be deleted"});}}),
    reactToMessage: protectedProcedure.input(z.object({kind:z.enum(["direct","channel"]),messageId:z.number().int().positive(),emoji:z.string().min(1).max(16)})).mutation(async({ctx,input})=>{if(input.kind==="direct")await requirePaidCommunityAccess(ctx.user.id);try{return await toggleCommunityMessageReaction(input.kind,input.messageId,ctx.user.id,input.emoji);}catch(e){throw new TRPCError({code:"FORBIDDEN",message:e instanceof Error?e.message:"Reaction could not be saved"});}}),
    createChannel: adminProcedure.input(z.object({name:z.string().trim().min(2).max(50),description:z.string().trim().max(240).default("")})).mutation(async({ctx,input})=>{const slug=input.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,48);const result=await createCommunityChannel(input.name,slug,input.description,ctx.user.id);if(result.id)await sendPushSafely({title:"New community channel",body:input.name+" is now available. Tap to explore.",url:"/community?channel="+result.id,tag:"new-community-channel-"+result.id},ctx.user.id);return result;}),
    updateChannel: adminProcedure.input(z.object({channelId:z.number().int().positive(),name:z.string().trim().min(2).max(50),description:z.string().trim().max(240)})).mutation(async({ctx,input})=>{const result=await editCommunityChannel(input.channelId,input.name,input.description);try{const memberIds=await getCommunityChannelMemberIds(input.channelId);await sendPushSafely({title:"Channel updated",body:input.name+" has new channel information.",url:"/community?channel="+input.channelId,tag:"community-channel-update-"+input.channelId+"-"+Date.now()},ctx.user.id,memberIds);}catch(error){console.warn("[Push] Channel update notification failed:",error);}return result;}),
    deleteChannel: adminProcedure.input(z.object({channelId:z.number().int().positive()})).mutation(({input})=>removeCommunityChannel(input.channelId)),
    sendCallSignal: protectedProcedure.input(z.object({callId:z.string().uuid(),recipientId:z.number().int().positive(),signalType:z.enum(["offer","answer","ice","hangup","reject"]),payload:z.record(z.string(),z.unknown()).optional()})).mutation(async({ctx,input})=>{await requirePaidCommunityAccess(ctx.user.id);return createCommunityCallSignal({...input,senderId:ctx.user.id});}),
    callSignals: protectedProcedure.input(z.object({afterId:z.number().int().nonnegative().default(0)})).query(async({ctx,input})=>{await requirePaidCommunityAccess(ctx.user.id);return communityCallSignals(ctx.user.id,input.afterId);}),
  }),
});

export type AppRouter = typeof appRouter;
