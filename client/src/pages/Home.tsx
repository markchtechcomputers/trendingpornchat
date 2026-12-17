import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import QRCode from "qrcode";
import { toast } from "sonner";
import { useEffect, useRef, useState, type ReactNode, type FormEvent } from "react";
import { Link } from "wouter";
import { currentSession, isPasswordRecovery, signInWithGoogleCredential, mountTurnstileWidget } from "@/lib/supabaseAuth";
import { BACKGROUND_THEMES, useTheme } from "@/contexts/ThemeContext";
import SharedLink from "@/components/SharedLink";
import { ArrowDownToLine, BadgeCheck, Check, Copy, Download, FileVideo, Flag, Flame, ImagePlus, Link2, LockKeyhole, LogOut, MessageCircle, Moon, MoreHorizontal, Pencil, Radio, Send, Settings2, Sun, ShieldAlert, ShieldCheck, Trash2, X, Users, Eye, EyeOff, Mail, KeyRound, Bell, MapPin } from "lucide-react";


declare global {
  interface Window { google?: any; }
}

let googleIdentityScript: Promise<void> | null = null;
function loadGoogleIdentityScript(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!googleIdentityScript) {
    googleIdentityScript = new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>('script[data-google-identity="true"]');
      const script = existing ?? document.createElement("script");
      const timeout = window.setTimeout(() => reject(new Error("Google sign-in is taking too long to load.")), 15000);
      const finish = () => { window.clearTimeout(timeout); resolve(); };
      script.addEventListener("load", finish, { once: true });
      script.addEventListener("error", () => { window.clearTimeout(timeout); reject(new Error("Google sign-in could not load. Check your connection.")); }, { once: true });
      if (!existing) {
        script.src = "https://accounts.google.com/gsi/client";
        script.async = true;
        script.defer = true;
        script.dataset.googleIdentity = "true";
        document.head.appendChild(script);
      } else if (window.google?.accounts?.id) finish();
    }).catch(error => { googleIdentityScript = null; throw error; });
  }
  return googleIdentityScript!;
}

async function createGoogleNonce(): Promise<{ raw: string; hashed: string }> {
  const raw = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  const hashed = Array.from(new Uint8Array(digest)).map(value => value.toString(16).padStart(2, "0")).join("");
  return { raw, hashed };
}

const EMOJIS = ["❤️", "🔥", "😂", "👏", "👀"] as const;
const REASONS = [
  ["underage", "Possible underage content"],
  ["nonconsensual", "Non-consensual or private content"],
  ["illegal", "Illegal or exploitative content"],
  ["other", "Other concern"],
] as const;
type AdminTab = "post" | "settings" | "reports" | "verification" | "admins";
type SelectedMedia = { id: string; file: File; label: string };
type BroadcastMedia = { url: string; label: string; type: "image" | "video"; fileName: string };
const MEDIA_POST_PREFIX = "TP_MEDIA_V1:";
function getMediaMimeType(file: File): string {
  const supplied = (file.type || "").toLowerCase().split(";")[0].trim();
  const supported = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "video/mp4", "video/webm", "video/quicktime"]);
  if (supported.has(supplied)) return supplied;
  const extension = file.name.toLowerCase().split(".").pop() || "";
  const byExtension: Record<string, string> = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
    mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime",
  };
  return byExtension[extension] || "";
}
function parseBroadcastContent(content: string): { text: string; media: BroadcastMedia[] } {
  if (!content.startsWith(MEDIA_POST_PREFIX)) return { text: content, media: [] };
  try {
    const parsed = JSON.parse(content.slice(MEDIA_POST_PREFIX.length)) as { text?: string; media?: BroadcastMedia[] };
    return { text: parsed.text || "", media: Array.isArray(parsed.media) ? parsed.media : [] };
  } catch { return { text: content, media: [] }; }
}
async function readFileAsDataUrl(file: File): Promise<string> {
  // Prefer the modern File API, with a FileReader fallback for browsers or
  // installed PWAs that expose File objects without a working arrayBuffer().
  let buffer: ArrayBuffer;
  try {
    if (typeof file.arrayBuffer === "function") {
      buffer = await file.arrayBuffer();
    } else {
      buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => reader.result instanceof ArrayBuffer
          ? resolve(reader.result)
          : reject(new Error("The browser returned an invalid file result."));
        reader.onerror = () => reject(reader.error || new Error("The browser could not access the selected file."));
        reader.onabort = () => reject(new Error("Reading the selected file was interrupted."));
        reader.readAsArrayBuffer(file);
      });
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error || "Unknown browser file error");
    throw new Error(`Browser could not read ${file.name}: ${reason}`);
  }
  const bytes = new Uint8Array(buffer);
  if (!bytes.length) throw new Error(`The selected file ${file.name} is empty or unavailable.`);
  // Build Base64 in multiples of three bytes so independently encoded blocks
  // can be joined without corrupting the final data URL.
  const chunkSize = 48 * 1024;
  const base64: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const block = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    let binary = "";
    for (let index = 0; index < block.length; index += 1) binary += String.fromCharCode(block[index]);
    base64.push(btoa(binary));
  }
  const mime = getMediaMimeType(file);
  if (!mime) throw new Error(`${file.name}: unsupported file type. Choose PNG, JPG, WebP, GIF, MP4, WebM or MOV.`);
  return `data:${mime};base64,${base64.join("")}`;
}

const TRENDING_NOW_CHANNEL_ICON = "https://chat.trendingporn.top/chat-media/channel/avatar-1797453088767_0c6f07c3.jpg";
function Icon({ src = TRENDING_NOW_CHANNEL_ICON, className = "", version }: { src?: string | null; className?: string; version?: string | number | Date | null }) {
  const baseSrc = src || TRENDING_NOW_CHANNEL_ICON;
  const versionValue = version instanceof Date ? version.getTime() : version;
  const imageSrc = versionValue ? `${baseSrc}${baseSrc.includes("?") ? "&" : "?"}channel_v=${encodeURIComponent(String(versionValue))}` : baseSrc;
  return <img src={imageSrc} alt="Trending Now channel icon" className={`channel-icon ${className}`} onError={event => { if (event.currentTarget.src !== new URL(TRENDING_NOW_CHANNEL_ICON, window.location.origin).href) event.currentTarget.src = TRENDING_NOW_CHANNEL_ICON; }} />;
}

function MemberAvatar({ name, src, className = "", version }: { name?: string | null; src?: string | null; className?: string; version?: string | number | Date | null }) {
  const initials = (name || "Member").trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase() || "M";
  let imageSrc = src || undefined;
  if (imageSrc && version) { try { const url = new URL(imageSrc); url.searchParams.set("profile_v", String(version instanceof Date ? version.getTime() : version)); imageSrc = url.toString(); } catch { /* Keep non-URL avatar sources unchanged. */ } }
  return <span className={`member-avatar ${className}`} aria-label={name || "Member"}><span aria-hidden="true">{initials}</span>{imageSrc && <img src={imageSrc} alt="" loading="eager" decoding="async" onError={event => event.currentTarget.remove()} />}</span>;
}

function Modal({ title, subtitle, onClose, children, wide = false }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className={`modal-card ${wide ? "modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
      <header className="modal-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button className="icon-button" aria-label="Close" onClick={onClose}><X size={18} /></button></header>
      {children}
    </section>
  </div>;
}

export default function Home() {
  const auth = useAuth();
  const { theme, toggleTheme, backgroundTheme, setBackgroundTheme } = useTheme();
  const signedIn = Boolean(auth.user);
  const isAdmin = auth.user?.role === "admin";
  const [modal, setModal] = useState<"share" | "admin" | "report" | "settings" | null>(null);
  const [adminTab, setAdminTab] = useState<AdminTab>("post");
  const [reportId, setReportId] = useState<number | null>(null);
  const [reportReason, setReportReason] = useState<(typeof REASONS)[number][0]>("other");
  const [reportDetails, setReportDetails] = useState("");
  const [postText, setPostText] = useState("");
  const [groupMessageText, setGroupMessageText] = useState("");
  const [selectedMedia, setSelectedMedia] = useState<SelectedMedia[]>([]);
  const [editingPostId, setEditingPostId] = useState<number | null>(null);
  const [editingMedia, setEditingMedia] = useState<BroadcastMedia[]>([]);
  const [reactionMenuFor, setReactionMenuFor] = useState<number | null>(null);
  const [commentsOpenFor, setCommentsOpenFor] = useState<number | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const reactionPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reactionPressStart = useRef<{x:number;y:number} | null>(null);
  const feedScrollRef = useRef<HTMLDivElement>(null);
  const shouldStickToBottomRef = useRef(true);
  const [description, setDescription] = useState("");
  const [bio, setBio] = useState("");
  const [profileName, setProfileName] = useState("");
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState("");
  const [qrData, setQrData] = useState("");
  const turnstileRef = useRef<HTMLDivElement>(null);
  const turnstileWidgetRef = useRef<{getResponse:()=>string;reset:()=>void;remove:()=>void}|null>(null);
  const [authMode,setAuthMode]=useState<"login"|"signup"|"forgot"|"recovery">(isPasswordRecovery()?"recovery":"login");
  const [showEmailLogin,setShowEmailLogin]=useState(false);
  const [authEmail,setAuthEmail]=useState("");
  const [authPassword,setAuthPassword]=useState("");
  const [authPasswordConfirm,setAuthPasswordConfirm]=useState("");
  const [showAuthPassword,setShowAuthPassword]=useState(false);
  const [authBusy,setAuthBusy]=useState(false);
  const [googleBusy,setGoogleBusy]=useState(false);
  const googleButtonRef = useRef<HTMLDivElement>(null);
  const [authNotice,setAuthNotice]=useState("");
  const [authCaptchaToken,setAuthCaptchaToken]=useState("");

  useEffect(() => {
    const showAuthError = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      toast.error(detail || "Google sign-in failed. Please try again.");
    };
    window.addEventListener("tp-chat-auth-error", showAuthError);
    return () => window.removeEventListener("tp-chat-auth-error", showAuthError);
  }, []);
  useEffect(() => {
    if (signedIn || (authMode !== "login" && authMode !== "signup") || !googleButtonRef.current) return;
    let active = true;
    let rawNonce = "";
    const mountGoogleButton = async () => {
      try {
        // Download Google's identity library, fetch our public client ID,
        // and prepare the nonce together instead of serially delaying the button.
        const [configResponse, nonce] = await Promise.all([
          fetch("/api/auth/google/config", { cache: "no-store" }),
          createGoogleNonce(),
          loadGoogleIdentityScript(),
        ]).then(([response, generatedNonce]) => [response, generatedNonce] as const);
        if (!configResponse.ok) throw new Error("Google sign-in configuration could not be loaded.");
        const config = await configResponse.json() as { clientId?: string };
        if (!config.clientId) throw new Error("Google sign-in is not configured on the chat server.");
        rawNonce = nonce.raw;
        if (!active || !googleButtonRef.current || !window.google?.accounts?.id) return;
        window.google.accounts.id.initialize({
          client_id: config.clientId,
          nonce: nonce.hashed,
          auto_select: false,
          callback: async (response: { credential?: string }) => {
            if (!active) return;
            setGoogleBusy(true);
            setAuthNotice("");
            try {
              await signInWithGoogleCredential(response.credential || "", rawNonce);
              // Keep Google Identity Services in the same page context. Refresh
              // the authenticated member record before allowing the channel UI
              // to render, rather than navigating away from the mobile PWA.
              const member = await auth.refresh();
              if (!member.data) {
                throw new Error("Google sign-in succeeded, but your channel profile is still loading. Please try again in a moment.");
              }
              if (!active) return;
              setGoogleBusy(false);
              toast.success("Welcome to Trending Now!");
              setAuthNotice("");
            } catch (error) {
              if (!active) return;
              setGoogleBusy(false);
              toast.error(error instanceof Error ? error.message : "Google sign-in failed. Please try again.");
            }
          },
        });
        googleButtonRef.current.innerHTML = "";
        window.google.accounts.id.renderButton(googleButtonRef.current, {
          type: "standard", theme: "outline", size: "large",
          text: "continue_with", shape: "rectangular", logo_alignment: "left",
          width: Math.max(220, Math.min(360, Math.floor(googleButtonRef.current.clientWidth || 320))),
        });
      } catch (error) {
        if (active) toast.error(error instanceof Error ? error.message : "Google sign-in could not load.");
      }
    };
    void mountGoogleButton();
    return () => { active = false; if (googleButtonRef.current) googleButtonRef.current.innerHTML = ""; };
  }, [signedIn, authMode, showEmailLogin, auth.refresh]);


  useEffect(() => {
    // Start loading Turnstile as soon as the authentication screen appears.
    // The site key request and Cloudflare script load in parallel, so the
    // security check is ready by the time the user submits the form.
    if (signedIn || authMode === "recovery" || !turnstileRef.current) return;
    let active = true;
    const container = turnstileRef.current;
    setAuthCaptchaToken("");
    mountTurnstileWidget(container, token => {
      if (active) setAuthCaptchaToken(token);
    }).then(widget => {
      if (active) turnstileWidgetRef.current = widget;
      else widget.remove();
    }).catch(error => {
      if (active) toast.error(error instanceof Error ? error.message : "Security check could not load.");
    });
    return () => {
      active = false;
      turnstileWidgetRef.current?.remove();
      turnstileWidgetRef.current = null;
      setAuthCaptchaToken("");
    };
  }, [authMode, signedIn, showEmailLogin]);
  const submitEmailAuth=async(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();setAuthNotice("");setAuthBusy(true);
    try{
      if(authMode!=="recovery"&&!authEmail.trim())throw new Error("Enter your email address.");
      const captchaToken=turnstileWidgetRef.current?.getResponse()||authCaptchaToken||"";
      // Password recovery is verified by the one-time Supabase recovery session;
      // no Turnstile widget is rendered in this mode.
      if(authMode!=="recovery"&&!captchaToken)throw new Error("Complete the security check before continuing.");
      if(authMode==="login"){if(!authPassword)throw new Error("Enter your password.");await auth.signInWithPassword(authEmail.trim(),authPassword,captchaToken);turnstileWidgetRef.current?.reset();toast.success("Welcome back!");window.location.replace("/");return;}
      else if(authMode==="signup"){
        if(authPassword.length<8)throw new Error("Use a password with at least 8 characters.");
        if(authPassword!==authPasswordConfirm)throw new Error("Your passwords do not match.");
        const token=captchaToken;
        const ok=await auth.signUp(authEmail.trim(),authPassword,token);turnstileWidgetRef.current?.reset();setAuthPassword("");setAuthPasswordConfirm("");
        if(ok)toast.success("Your account is ready. Welcome!");else{setAuthMode("login");setAuthNotice("Account created. Check your email and confirm your address before signing in.");}
      }else if(authMode==="forgot"){await auth.requestPasswordReset(authEmail.trim(),captchaToken);turnstileWidgetRef.current?.reset();setAuthNotice("If an account exists for that email, a password reset link has been sent. Check your inbox and spam folder.");}
      else{
        if(authPassword.length<8)throw new Error("Use a password with at least 8 characters.");
        if(authPassword!==authPasswordConfirm)throw new Error("Your passwords do not match.");
        await auth.updatePassword(authPassword);setAuthPassword("");setAuthPasswordConfirm("");setAuthMode("login");setAuthNotice("Password updated successfully. Sign in with your new password.");window.history.replaceState({},document.title,window.location.pathname);
      }
    }catch(e){toast.error(e instanceof Error?e.message:"Authentication failed. Please try again.");}finally{setAuthBusy(false);}
  };

  const settingsQuery = trpc.channel.settings.useQuery(undefined, { enabled: signedIn, retry: 1, refetchInterval: 2500, refetchIntervalInBackground: true, refetchOnWindowFocus: true });
  const feedQuery = trpc.channel.feed.useQuery(undefined, { enabled: signedIn, retry: 1, refetchInterval: 2000, refetchIntervalInBackground: true, refetchOnWindowFocus: true });
  const postCommentsQuery = trpc.channel.comments.useQuery({ postId: commentsOpenFor ?? 0 }, { enabled: signedIn && commentsOpenFor !== null, retry: 1, refetchInterval: 3000, refetchOnWindowFocus: true });
  const groupMessagesQuery = trpc.channel.groupMessages.useQuery(undefined, { enabled: signedIn, retry: 1, refetchInterval: 2000, refetchIntervalInBackground: true, refetchOnWindowFocus: true });
  const memberCountQuery = trpc.channel.memberCount.useQuery(undefined, { enabled: signedIn, refetchInterval: 30000, retry: 1 });
  const reportsQuery = trpc.channel.reports.useQuery(undefined, { enabled: signedIn && isAdmin && modal === "admin" && adminTab === "reports" });
  const verificationApplicationsQuery = trpc.dating.verificationApplications.useQuery(undefined, { enabled: signedIn && isAdmin && modal === "admin" && adminTab === "verification", refetchInterval: 10000 });
  const reviewVerification = trpc.dating.reviewVerification.useMutation({ onSuccess: async result => { toast.success(result.status === "approved" ? "Member verified." : "Verification application rejected."); await verificationApplicationsQuery.refetch(); }, onError: error => toast.error(error.message) });
  const ownerStatusQuery = trpc.channel.ownerStatus.useQuery(undefined, { enabled: signedIn, retry: 1 });
  const isOwner = Boolean(ownerStatusQuery.data?.isOwner);
  const adminMembersQuery = trpc.channel.adminMembers.useQuery(undefined, { enabled: signedIn && isOwner && modal === "admin" && adminTab === "admins" });
  const setMemberAdmin = trpc.channel.setMemberAdmin.useMutation({ onSuccess: async () => { toast.success("Admin access updated"); await adminMembersQuery.refetch(); }, onError: error => toast.error(error.message) });
  const utils = trpc.useUtils();
  const deleteAccount = trpc.auth.deleteMyAccount.useMutation({
    onSuccess: async () => {
      await auth.logout();
      toast.success("Your account has been permanently deleted.");
    },
    onError: error => toast.error(error.message || "Your account could not be deleted. Please try again."),
  });
  const publish = trpc.channel.publish.useMutation({ onSuccess: async () => { setPostText(""); setSelectedMedia([]); toast.success("Broadcast published"); await utils.channel.feed.invalidate(); } });
  const setGroupOpen = trpc.channel.setGroupOpen.useMutation({ onSuccess: async result => { toast.success(result.groupChatOpen ? "Group chat opened" : "Group chat closed"); await utils.channel.settings.invalidate(); } });
  const sendGroupMessage = trpc.channel.sendGroupMessage.useMutation({ onSuccess: async () => { setGroupMessageText(""); await utils.channel.groupMessages.invalidate(); } , onError: error => toast.error(error.message) });
  const deleteGroupMessage = trpc.channel.deleteGroupMessage.useMutation({ onSuccess: async () => { toast.success("Message deleted"); await utils.channel.groupMessages.invalidate(); }, onError: error => toast.error(error.message) });
  const uploadMedia = trpc.channel.uploadMedia.useMutation();
  const hidePost = trpc.channel.hidePost.useMutation({ onSuccess: async () => { toast.success("Post removed from the channel"); await utils.channel.feed.invalidate(); } });
  const editPost = trpc.channel.editPost.useMutation({ onSuccess: async () => { toast.success("Broadcast updated"); setEditingPostId(null); setEditingMedia([]); setSelectedMedia([]); setPostText(""); await utils.channel.feed.invalidate(); } });
  const saveSettings = trpc.channel.saveSettings.useMutation({ onSuccess: async () => { toast.success("Channel profile updated"); await utils.channel.settings.invalidate(); } });
  const saveProfile = trpc.auth.updateProfile.useMutation({ onSuccess: async () => { toast.success("Your public profile was updated"); await utils.auth.me.invalidate(); }, onError: error => toast.error(error.message || "Profile could not be updated.") });
  const uploadAvatar = trpc.channel.uploadAvatar.useMutation({
    onSuccess: async () => {
      setAvatarPreview(null);
      await settingsQuery.refetch();
      toast.success("Official channel picture updated");
    },
    onError: error => {
      setAvatarPreview(null);
      toast.error(error.message || "Official channel picture could not be updated.");
    },
  });
  const react = trpc.channel.react.useMutation({ onSuccess: () => utils.channel.feed.invalidate() });
  const addPostComment = trpc.channel.addComment.useMutation({ onSuccess: async () => { setCommentDraft(""); await Promise.all([postCommentsQuery.refetch(), utils.channel.feed.invalidate()]); }, onError: error => toast.error(error.message || "Comment could not be sent.") });
  const deletePostComment = trpc.channel.deleteComment.useMutation({ onSuccess: async () => { await Promise.all([postCommentsQuery.refetch(), utils.channel.feed.invalidate()]); toast.success("Comment deleted"); }, onError: error => toast.error(error.message || "Comment could not be deleted.") });
  const report = trpc.channel.report.useMutation({ onSuccess: async () => { toast.success("Report sent to the admin team"); setModal(null); setReportId(null); setReportDetails(""); await utils.channel.feed.invalidate(); } });
  const resolveReport = trpc.channel.resolveReport.useMutation({ onSuccess: async () => { toast.success("Report marked reviewed"); await utils.channel.reports.invalidate(); } });

  useEffect(() => { setProfileName(auth.user?.name || ""); }, [auth.user?.name]);
  useEffect(() => {
    if (!settingsQuery.data) return;
    setDescription(settingsQuery.data.description);
    setBio(settingsQuery.data.bio);
  }, [settingsQuery.data?.description, settingsQuery.data?.bio]);
  useEffect(() => {
    if (modal !== "share") return;
    const link = window.location.origin;
    setShareUrl(link);
    QRCode.toDataURL(link, { width: 240, margin: 1, color: { dark: "#102022", light: "#ffffff" } })
      .then(setQrData).catch(() => setQrData(""));
  }, [modal]);

  const channel = settingsQuery.data;
  // Do not interpret an unresolved settings request as a closed group chat.
  const groupChatStatusReady = settingsQuery.isSuccess && !!channel;
  const groupChatOpen = channel?.groupChatOpen === true;
  const groupMessages = [...(groupMessagesQuery.data ?? [])].sort((a, b) => {
    const timeDifference = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    return timeDifference || a.id - b.id;
  });
  const feed = [...(feedQuery.data ?? [])].sort((a, b) => {
    const timeDifference = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    return timeDifference || a.id - b.id;
  });
  const timeline = [
    ...feed.map(post => ({ kind: "broadcast" as const, createdAt: post.createdAt, id: post.id, item: post })),
    ...groupMessages.map(message => ({ kind: "message" as const, createdAt: message.createdAt, id: message.id, item: message })),
  ].sort((a, b) => {
    const timeDifference = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    return timeDifference || (a.kind === b.kind ? a.id - b.id : a.kind === "broadcast" ? -1 : 1);
  });
  const handleFeedScroll = () => {
    const node = feedScrollRef.current;
    if (!node) return;
    shouldStickToBottomRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 100;
  };
  useEffect(() => {
    const node = feedScrollRef.current;
    if (!node || (feed.length === 0 && groupMessages.length === 0) || !shouldStickToBottomRef.current) return;
    node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
  }, [feed.length, feedQuery.dataUpdatedAt, groupMessagesQuery.dataUpdatedAt]);

  const openShare = () => setModal("share");
  const openAdmin = (tab: AdminTab = "post") => { setAdminTab(tab); setModal("admin"); };
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(shareUrl || window.location.origin); toast.success("Channel link copied"); }
    catch { toast.error("Copy is unavailable here. Select the link to copy it."); }
  };
  const addMediaFiles = (files: FileList | null) => {
    if (!files?.length) return;
    const accepted: SelectedMedia[] = [];
    for (const file of Array.from(files)) {
      // Android document providers sometimes report an empty or generic
      // MIME type for a valid video. Trust a supported filename extension too.
      if (!getMediaMimeType(file)) {
        toast.error(`${file.name}: use PNG, JPG, WebP, GIF, MP4, WebM or MOV media`);
        continue;
      }
      if (file.size > 18 * 1024 * 1024) {
        toast.error(`${file.name}: maximum file size is 18 MB`);
        continue;
      }
      if (selectedMedia.length + accepted.length >= 12) {
        toast.error("A broadcast can contain up to 12 media files");
        break;
      }
      accepted.push({ id: `${Date.now()}-${accepted.length}-${file.name}`, file, label: file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ") });
    }
    if (accepted.length) setSelectedMedia(current => [...current, ...accepted].slice(0, 12));
  };
  const publishBroadcast = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!postText.trim() && selectedMedia.length === 0) return;
    try {
      const uploaded: BroadcastMedia[] = [];
      for (const item of selectedMedia) {
        const dataUrl = await readFileAsDataUrl(item.file);
        const result = await uploadMedia.mutateAsync({ dataUrl, label: item.label.trim() || item.file.name });
        uploaded.push(result);
      }
      const media = [...editingMedia, ...uploaded];
      const content = media.length
        ? MEDIA_POST_PREFIX + JSON.stringify({ text: postText.trim(), media })
        : postText.trim();
      if (editingPostId !== null) editPost.mutate({ postId: editingPostId, content });
      else publish.mutate({ content });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Media upload failed. Please try again.");
    }
  };
  const handleAvatar = (file?: File) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toast.error("Choose an image under 2 MB"); return; }
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) { toast.error("Use a PNG, JPG, or WebP image"); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      setAvatarPreview(dataUrl);
      uploadAvatar.mutate({ dataUrl });
    };
    reader.onerror = () => toast.error("That image could not be read");
    reader.readAsDataURL(file);
  };

  const savedSession = currentSession();
  const hasUsableSavedSession = Boolean(savedSession?.access_token && savedSession.expires_at > Math.floor(Date.now() / 1000));
  // Do not hold the sign-in screen behind a network auth check for visitors.
  // Only show the connection screen while restoring a still-valid saved session.
  if (auth.loading && hasUsableSavedSession) return <div className="loading-screen"><div className="loading-mark"><Icon /></div><p>Connecting to the channel…</p></div>;

  if (!signedIn) return <main className="signin-screen signin-screen-glass trending-login-page">
    <section className={"login-wrapper login-card signin-card-auth " + (authMode === "login" ? "login-choice" : "login-form-mode")} aria-labelledby="signin-title">
      <div className="logo-wrap"><div className="logo-box"><img src="/channel-avatar.png" alt="Trending Now" className="signin-brand-logo" /></div></div>
      <h1 id="signin-title" className="heading">{authMode === "signup" ? "Create your account" : authMode === "forgot" ? "Reset password" : authMode === "recovery" ? "Choose a new password" : "Welcome back"}</h1>
      <p className="signin-description subtitle">{authMode === "signup" ? "Join the Trending Now community." : authMode === "forgot" ? "Enter your email and we’ll send a secure reset link." : authMode === "recovery" ? "Choose a strong password for your account." : "Sign in to continue to Trending Now."}</p>
      {authNotice && <div className="auth-notice" role="status">{authNotice}</div>}
      {authMode === "login" ? <>
        <form className="email-auth-form email-form open" onSubmit={submitEmailAuth}>
            <label className="auth-field field"><span>Email address</span><span className="auth-input-wrap"><Mail size={20}/><i className="input-divider" aria-hidden="true"/><input type="email" autoComplete="email" required value={authEmail} onChange={e=>setAuthEmail(e.target.value)} placeholder="you@example.com"/></span></label>
            <label className="auth-field field"><span>Password</span><span className="auth-input-wrap"><KeyRound size={20}/><i className="input-divider" aria-hidden="true"/><input type={showAuthPassword ? "text" : "password"} autoComplete="current-password" required value={authPassword} onChange={e=>setAuthPassword(e.target.value)} placeholder="Enter your password"/><button type="button" className="auth-password-toggle eye-btn" onClick={()=>setShowAuthPassword(v=>!v)} aria-label={showAuthPassword ? "Hide password" : "Show password"}>{showAuthPassword ? <EyeOff size={21}/> : <Eye size={21}/>}</button></span></label>
            <div className="login-forgot-row"><button type="button" onClick={()=>{setAuthMode("forgot");setAuthNotice("");}}>Forgot password?</button></div>
            <div className="auth-captcha"><span>Security check</span><div ref={turnstileRef}/></div>
            <button className="auth-submit btn-primary" type="submit" disabled={authBusy} aria-live="polite">{authBusy && <span className="auth-loading-spinner" aria-hidden="true"/>}<span>{authBusy ? "Please wait, processing your account…" : "Sign in"}</span></button>
          </form>
      </> : <>
        <form className="email-auth-form email-form open" onSubmit={submitEmailAuth}>
          {authMode !== "recovery" && <label className="auth-field field"><span>Email address</span><span className="auth-input-wrap"><Mail size={20}/><i className="input-divider" aria-hidden="true"/><input type="email" autoComplete="email" required value={authEmail} onChange={e=>setAuthEmail(e.target.value)} placeholder="you@example.com"/></span></label>}
          {authMode !== "forgot" && <label className="auth-field field"><span>{authMode === "recovery" ? "New password" : "Password"}</span><span className="auth-input-wrap"><KeyRound size={20}/><i className="input-divider" aria-hidden="true"/><input type={showAuthPassword ? "text" : "password"} autoComplete="new-password" minLength={8} required value={authPassword} onChange={e=>setAuthPassword(e.target.value)} placeholder="Enter your password"/><button type="button" className="auth-password-toggle eye-btn" onClick={()=>setShowAuthPassword(v=>!v)} aria-label={showAuthPassword ? "Hide password" : "Show password"}>{showAuthPassword ? <EyeOff size={21}/> : <Eye size={21}/>}</button></span></label>}
          {(authMode === "signup" || authMode === "recovery") && <label className="auth-field field"><span>Confirm password</span><span className="auth-input-wrap"><KeyRound size={20}/><i className="input-divider" aria-hidden="true"/><input type={showAuthPassword ? "text" : "password"} autoComplete="new-password" minLength={8} required value={authPasswordConfirm} onChange={e=>setAuthPasswordConfirm(e.target.value)} placeholder="Confirm your password"/></span></label>}
          {authMode !== "recovery" && <div className="auth-captcha"><span>Security check</span><div ref={turnstileRef}/></div>}
          <button className="auth-submit btn-primary" type="submit" disabled={authBusy} aria-live="polite">{authBusy && <span className="auth-loading-spinner" aria-hidden="true"/>}<span>{authBusy ? "Please wait, processing your account…" : authMode === "signup" ? "Create account" : authMode === "forgot" ? "Send reset link" : "Update password"}</span></button>
        </form>
        {(authMode === "forgot" || authMode === "recovery") && <div className="login-create-account footer-text"><button type="button" onClick={() => {setAuthMode("login");setShowEmailLogin(true);setAuthNotice("");setAuthPassword("");setAuthPasswordConfirm("");}}>Back to sign in</button></div>}
      </>}
      {(authMode === "login" || authMode === "signup") && <>
        <div className="login-or divider auth-google-divider"><span>OR</span></div>
        <div className="google-signin-container auth-google-button" ref={googleButtonRef} aria-label="Continue with Google" />
        <div className="auth-mode-tabs auth-mode-tabs-bottom" role="tablist" aria-label="Account access">
          <button type="button" role="tab" aria-selected={authMode === "login"} className={authMode === "login" ? "active" : ""} onClick={() => { setAuthMode("login"); setShowEmailLogin(true); setAuthNotice(""); setAuthPassword(""); setAuthPasswordConfirm(""); }}>Sign in</button>
          <button type="button" role="tab" aria-selected={authMode === "signup"} className={authMode === "signup" ? "active" : ""} onClick={() => { setAuthMode("signup"); setShowEmailLogin(true); setAuthNotice(""); setAuthPassword(""); setAuthPasswordConfirm(""); }}>Sign up</button>
        </div>
      </>}
    </section>
  </main>;

  return <main className="app-shell">
    <aside className="channel-rail">
      <div className="brand-lockup"><span className="brand-sigil"><Radio size={19} /></span><div><b>TRENDING</b><small>CHANNELS</small></div></div>
      <div className="rail-label">YOUR BROADCASTS</div>
      <button className="rail-channel active"><Icon src={channel?.avatarUrl} version={channel?.updatedAt} /><span className="rail-channel-copy"><strong>Trending Now</strong><small>Broadcasts + group chat</small></span><span className="rail-live" /></button>
      <Link href="/community" className="community-rail-link"><Users size={15} /> Community chat <span>Open</span></Link>
      <div className="rail-bottom" />
    </aside>

    <section className="feed-column">
      <header className="feed-header"><div className="header-channel"><Icon src={channel?.avatarUrl} version={channel?.updatedAt} /><div><div className="channel-title-row"><h1>Trending Now</h1><span className="meta-verified-badge" role="img" aria-label="Official Trending Now verified channel" title="Verified channel"><Check size={13} strokeWidth={3.4} /></span></div><p><span className="signal-dot" /> Official channel <span className="separator-dot">·</span> {memberCountQuery.data ?? "—"} members</p></div></div>
        <div className="header-actions"><Link href="/community" className="app-section-link desktop-community-link"><Users size={15} /> Community</Link><Link href="/community" className="mobile-community-link" aria-label="Open Community chat"><Users size={16} /><span>Community</span></Link><button className="outline-button profile-settings-button" onClick={() => setModal("settings")}><MemberAvatar name="Trending Now" src={channel?.avatarUrl} version={channel?.updatedAt} /><span>Profile</span></button><button className="icon-button theme-toggle" aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"} title={theme === "dark" ? "Light mode" : "Dark mode"} onClick={toggleTheme}>{theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}</button></div>
      </header>
      <div className="feed-intro"><div className="intro-copy"><span className="eyebrow">BROADCAST CHANNEL</span><h2>{channel?.bio || "One channel. The pulse of now."}</h2><p>{channel?.description || "A curated broadcast from Trending Now."}</p></div><button className="info-button" onClick={openShare}><MoreHorizontal size={20} /></button></div>
      <div className="feed-scroll" ref={feedScrollRef} onScroll={handleFeedScroll}>
        <div className="feed-day-label"><span /> LIVE CONVERSATION <span /></div>
        <section className="group-chat-section unified-chat-section">
          <div className="group-chat-heading">
            <div className="group-chat-title"><Icon src={channel?.avatarUrl} version={channel?.updatedAt} className="group-chat-icon" /><div><h3>Group chat</h3><span className="group-chat-subtitle">Broadcasts and messages in one timeline</span></div></div>
            <span className={groupChatStatusReady ? (groupChatOpen ? "group-state is-open" : "group-state") : "group-state is-loading"}><i />{groupChatStatusReady ? (groupChatOpen ? "Open" : "Closed") : "Checking…"}</span>
          </div>
          {groupChatStatusReady && !groupChatOpen && <p className="group-closed-note">Chat is paused by an admin. Previous messages are still available.</p>}
          <div className="activity-timeline">
            {(feedQuery.isLoading || groupMessagesQuery.isLoading) && timeline.length === 0 ? <p className="group-empty">Loading conversation…</p> :
              feedQuery.isError && groupMessagesQuery.isError ? <div className="empty-feed"><ShieldAlert size={24} /><p>The conversation couldn’t load. Check your connection and try again.</p><Button className="outline-button" onClick={() => { void feedQuery.refetch(); void groupMessagesQuery.refetch(); }}>Retry</Button></div> :
              timeline.length === 0 ? <p className="group-empty">No activity yet. Start the conversation.</p> :
              timeline.map(event => event.kind === "broadcast" ? (() => {
                const post = event.item;
                const parsed = parseBroadcastContent(post.content);
                return <article className="post-card timeline-broadcast" key={`broadcast-${post.id}`} onContextMenu={event => event.preventDefault()} onPointerDown={event => { if (event.button !== 0) return; reactionPressStart.current = { x: event.clientX, y: event.clientY }; if (reactionPressTimer.current) clearTimeout(reactionPressTimer.current); reactionPressTimer.current = setTimeout(() => setReactionMenuFor(post.id), 650); }} onPointerMove={event => { const start = reactionPressStart.current; if (start && (Math.abs(event.clientX - start.x) > 10 || Math.abs(event.clientY - start.y) > 10) && reactionPressTimer.current) { clearTimeout(reactionPressTimer.current); reactionPressTimer.current = null; } }} onPointerUp={() => { if (reactionPressTimer.current) clearTimeout(reactionPressTimer.current); reactionPressTimer.current = null; reactionPressStart.current = null; }} onPointerCancel={() => { if (reactionPressTimer.current) clearTimeout(reactionPressTimer.current); reactionPressTimer.current = null; reactionPressStart.current = null; setReactionMenuFor(null); }} onPointerLeave={() => { if (reactionPressTimer.current) clearTimeout(reactionPressTimer.current); reactionPressTimer.current = null; reactionPressStart.current = null; }}>
                  <div className="post-avatar"><Icon src={channel?.avatarUrl} version={channel?.updatedAt} /></div>
                  <div className="post-main">
                    <div className="post-meta"><strong>{post.authorName}</strong><span className="admin-tag"><ShieldCheck size={12} /> ADMIN</span><time>{new Date(post.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</time>
                      <div className="post-menu">{isAdmin && <><button className="icon-button small admin-post-action edit-post" title="Edit broadcast" aria-label="Edit broadcast" onClick={() => { setEditingPostId(post.id); setPostText(parsed.text); setEditingMedia(parsed.media); setSelectedMedia([]); setAdminTab("post"); setModal("admin"); }}><Pencil size={15} /></button><button className="icon-button small admin-post-action delete-post" title="Delete broadcast" aria-label="Delete broadcast" onClick={() => { if (confirm("Delete this broadcast from the channel?")) hidePost.mutate({ postId: post.id }); }} disabled={hidePost.isPending}><Trash2 size={15} /></button></>}<button className="icon-button small" aria-label="Report post" title="Report post" onClick={() => { setReportId(post.id); setModal("report"); }}><MoreHorizontal size={18} /></button></div>
                    </div>
                    {parsed.text && <SharedLink className="post-content" text={parsed.text} />}
                    {parsed.media.length > 0 && <div className="post-media-collection timeline-media">
                      <div className="media-collection-heading"><span><ImagePlus size={14} /> PHOTOS & VIDEOS</span><small>{parsed.media.length} items</small></div>
                      <div className="post-media-grid">{parsed.media.map((item, mediaIndex) => <div className="post-media-item" key={item.url}>
                        {item.type === "video" ? <video src={item.url} controls preload="metadata" playsInline /> : <a className="post-image-link" href={item.url} target="_blank" rel="noreferrer"><img src={item.url} alt={item.label} loading="lazy" /></a>}
                        <div className="post-media-caption"><span>{item.type === "video" ? <FileVideo size={12} /> : <ImagePlus size={12} />}{item.label || `Media ${mediaIndex + 1}`}</span><div><a href={item.url} target="_blank" rel="noreferrer" aria-label={`Open ${item.label}`} title="Open"><Link2 size={13} /></a><a href={item.url} download={item.fileName} aria-label={`Download ${item.label}`} title="Download"><Download size={13} /></a></div></div>
                      </div>)}</div>
                    </div>}
                    <div className="post-comments">
  <button type="button" className="post-comments-toggle" aria-expanded={commentsOpenFor === post.id} onClick={() => { setCommentsOpenFor(current => current === post.id ? null : post.id); setCommentDraft(""); }}>
    <MessageCircle size={15} /> {post.commentCount || 0} {post.commentCount === 1 ? "Comment" : "Comments"} <span>{commentsOpenFor === post.id ? "Hide" : "View / add comment"}</span>
  </button>
  {commentsOpenFor === post.id && <div className="post-comments-panel">
    {postCommentsQuery.isLoading ? <p className="post-comments-empty">Loading comments…</p> : postCommentsQuery.isError ? <button type="button" className="post-comments-retry" onClick={() => void postCommentsQuery.refetch()}>Couldn’t load comments. Tap to retry.</button> : (postCommentsQuery.data || []).length === 0 ? <p className="post-comments-empty">No comments yet. Start the discussion.</p> : <div className="post-comments-list">
      {(postCommentsQuery.data || []).map(comment => <div className="post-comment" key={comment.id}>
        <MemberAvatar name={comment.authorName} className="post-comment-avatar" />
        <div className="post-comment-body"><div><strong>{comment.authorName}</strong><time>{new Date(comment.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</time></div><p>{comment.content}</p></div>
        {(isAdmin || comment.authorId === auth.user?.id) && <button type="button" className="post-comment-delete" title="Delete comment" aria-label="Delete comment" disabled={deletePostComment.isPending} onClick={() => { if (window.confirm("Delete this comment?")) deletePostComment.mutate({ commentId: comment.id }); }}><Trash2 size={14}/></button>}
      </div>)}
    </div>}
    <form className="post-comment-form" onSubmit={event => { event.preventDefault(); if (commentDraft.trim()) addPostComment.mutate({ postId: post.id, content: commentDraft.trim() }); }}>
      <input aria-label="Write a comment" value={commentDraft} maxLength={2000} onChange={event => setCommentDraft(event.target.value)} placeholder="Write a comment…" />
      <Button className="post-comment-send" type="submit" disabled={!commentDraft.trim() || addPostComment.isPending}><Send size={15}/>{addPostComment.isPending ? "Sending…" : "Send"}</Button>
    </form>
  </div>}
</div><div className="post-footer"><div className="reaction-row">{reactionMenuFor === post.id && <>{post.reactions.filter(reaction => (EMOJIS as readonly string[]).includes(reaction.emoji)).map(reaction => <button key={reaction.emoji} className={`reaction-chip ${post.myReaction === reaction.emoji ? "selected" : ""}`} onClick={() => { react.mutate({ postId: post.id, emoji: reaction.emoji as typeof EMOJIS[number] }); setReactionMenuFor(null); }}><span>{reaction.emoji}</span><b>{reaction.count}</b></button>)}<div className="emoji-picker">{EMOJIS.filter(emoji => !post.reactions.some(item => item.emoji === emoji)).map(emoji => <button key={emoji} className="add-reaction" aria-label={`React with ${emoji}`} onClick={() => { react.mutate({ postId: post.id, emoji }); setReactionMenuFor(null); }}>{emoji}</button>)}</div></>}</div><span className="post-reach"><MessageCircle size={13} /> {reactionMenuFor === post.id ? "Choose a reaction" : "Long-press to react"}</span></div>
                  </div>
                </article>;
              })() : (() => {
                const message = event.item;
                return <article className="group-message timeline-member-message" key={`message-${message.id}`}>
                  <MemberAvatar name={message.authorName} src={message.authorAvatarUrl} className="group-message-avatar" />
                  <div className="group-message-bubble">
                    <div className="group-message-top"><strong>{message.authorName}</strong>
                      {(isAdmin || message.authorId === auth.user?.id) && <button className="icon-button small delete-post" aria-label="Delete group message" title="Delete message" disabled={deleteGroupMessage.isPending} onClick={() => { if (window.confirm("Delete this member message for everyone?")) deleteGroupMessage.mutate({ messageId: message.id }); }}><Trash2 size={14} /></button>}
                    </div>
                    <SharedLink text={message.content} /><time>{new Date(message.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>
                  </div>
                </article>;
              })())}
          </div>
        </section>
      </div>
      {!groupChatStatusReady ? <div className="group-message-composer is-loading" aria-live="polite"><span className="group-loading-indicator" /> <span>Checking group chat…</span></div> : groupChatOpen ? <form className="group-message-composer" onSubmit={event => { event.preventDefault(); if (groupMessageText.trim()) sendGroupMessage.mutate({ content: groupMessageText.trim() }); }}>
        <input aria-label="Write a group message" maxLength={2000} value={groupMessageText} onChange={event => setGroupMessageText(event.target.value)} placeholder="Write a message to the group…" />
        <Button className="modal-primary" disabled={!groupMessageText.trim() || sendGroupMessage.isPending}><Send size={15} /> {sendGroupMessage.isPending ? "Sending…" : "Send"}</Button>
      </form> : <div className="group-message-composer is-closed"><LockKeyhole size={14} /><span>Group chat is closed. Only admins can reopen it.</span></div>}
      <footer className="feed-footer"><span>{!groupChatStatusReady ? <><span className="group-loading-indicator" /> Checking group chat status…</> : <><LockKeyhole size={13} /> {groupChatOpen ? "Group chat is open to members." : "Members can react to broadcasts."}</>}</span><button onClick={openShare}>Invite someone <ArrowDownToLine size={13} /></button></footer>
    </section>

    <aside className="detail-rail"><div className="detail-top"><span className="eyebrow">CHANNEL DETAILS</span><button className="icon-button" onClick={openShare} aria-label="Share channel"><Link2 size={17} /></button></div><div className="detail-avatar-wrap"><Icon src={channel?.avatarUrl} version={channel?.updatedAt} className="detail-avatar" /><span className="avatar-live" /></div><h2>Trending Now</h2><p className="detail-bio">{channel?.bio || "One channel. The pulse of now."}</p><div className="detail-divider" /><span className="detail-label">ABOUT THIS CHANNEL</span><p className="detail-description">{channel?.description || "A curated broadcast from Trending Now."}</p><div className="detail-status"><span className="signal-dot" /><span>{memberCountQuery.data ?? "—"} channel members</span></div><button className="share-wide" onClick={openShare}><Link2 size={16} /> Share channel</button><div className="detail-safety"><ShieldCheck size={17} /><div><strong>Keep it respectful</strong><p>Report anything that appears underage, non-consensual, or illegal. Admins review reports.</p></div></div>
      <div className="detail-user"><MemberAvatar name="Trending Now" src={channel?.avatarUrl} version={channel?.updatedAt} /><div><strong>{auth.user?.name || "Member"}</strong><small>{isAdmin ? "Channel admin" : "Member"}</small></div><button className="settings-mini" aria-label="Open settings" onClick={() => setModal("settings")}><Settings2 size={16} /></button></div>
    </aside>

    {modal === "settings" && <Modal title="Settings" subtitle="Manage your profile, appearance and channel preferences." onClose={() => setModal(null)} wide>
      <div className="settings-page">
        <section className="settings-section">
          <div className="settings-section-heading"><div><strong>Public profile</strong><p>This name and photo are shown beside your messages to other members.</p></div><span className="settings-section-icon"><BadgeCheck size={17} /></span></div>
          <div className="settings-profile-preview"><MemberAvatar name={auth.user?.name || auth.user?.email} src={auth.user?.avatarUrl} version={auth.user?.updatedAt} /><div><strong>{auth.user?.name || "Member"}</strong><span>{auth.user?.avatarUrl ? "Google profile photo synced" : "Initials avatar · no provider photo available"}</span></div></div>
          <form className="settings-profile-form" onSubmit={event => { event.preventDefault(); saveProfile.mutate({ name: profileName.trim() }); }}>
            <label className="field-label" htmlFor="member-display-name">Display name</label>
            <input id="member-display-name" value={profileName} onChange={event => setProfileName(event.target.value)} maxLength={60} minLength={2} required placeholder="Your name" />
            <div className="settings-inline-note">Your email address stays private.</div>
            <Button className="modal-primary" disabled={saveProfile.isPending || profileName.trim().length < 2 || profileName.trim() === (auth.user?.name || "").trim()}><Check size={15} /> {saveProfile.isPending ? "Saving…" : "Save profile"}</Button>
          </form>
        </section>
                <section className="settings-section">
          <div className="settings-section-heading"><div><strong>Notifications &amp; location</strong><p>Manage alerts and control whether your approximate dating distance can update.</p></div><span className="settings-section-icon"><Bell size={17} /></span></div>
          <div className="settings-action-list">
            <Link href="/community?tab=dating&profile=1" onClick={() => setModal(null)}>
              <MapPin size={16} /><span><strong>Location</strong><small>Manage live location sharing and approximate distance in your dating profile.</small></span><MoreHorizontal size={16} />
            </Link>
          </div>
          <p className="settings-inline-note">Match alerts are sent as push notifications when notifications are enabled on your installed app.</p>
        </section>
        <section className="settings-section appearance-section">
          <div className="settings-section-heading"><div><strong>Background themes</strong><p>Choose a look for your app. Your choice is saved on this device.</p></div><span className="settings-section-icon"><Sun size={17} /></span></div>
          <div className="background-theme-grid" role="group" aria-label="Choose background theme">
            {BACKGROUND_THEMES.map(option => <button type="button" key={option.id} className={backgroundTheme === option.id ? "background-theme-option selected" : "background-theme-option"} onClick={() => setBackgroundTheme(option.id)} aria-pressed={backgroundTheme === option.id}>
              <span className="background-theme-swatch" style={{ background: `linear-gradient(135deg, ${option.colors[0]}, ${option.colors[1]})` }}><i /><i /><i /></span>
              <strong>{option.name}</strong>{backgroundTheme === option.id && <Check size={14} />}
            </button>)}
          </div>
          <div className="appearance-mode-row"><span><strong>Light / dark mode</strong><small>Switch the overall interface brightness.</small></span><button type="button" className="outline-button" onClick={toggleTheme}>{theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}{theme === "dark" ? "Light mode" : "Dark mode"}</button></div>
        </section>
<section className="settings-section">
          <div className="settings-section-heading"><div><strong>Channel & sharing</strong><p>Invite people or manage the community channel.</p></div><span className="settings-section-icon"><Link2 size={17} /></span></div>
          <div className="settings-action-list">
            <button onClick={openShare}><Link2 size={16} /><span><strong>Share channel</strong><small>Copy your invite link or show the QR code.</small></span><MoreHorizontal size={16} /></button>
            {isAdmin && <button onClick={() => openAdmin()}><Settings2 size={16} /><span><strong>Channel management</strong><small>Publish updates, review reports and manage admins.</small></span><MoreHorizontal size={16} /></button>}
            {isAdmin && <button onClick={() => setGroupOpen.mutate({ open: !groupChatOpen })} disabled={setGroupOpen.isPending}><MessageCircle size={16} /><span><strong>{groupChatOpen ? "Close member group chat" : "Open member group chat"}</strong><small>Group chat is currently {groupChatOpen ? "open" : "closed"}.</small></span><MoreHorizontal size={16} /></button>}
          </div>
        </section>
        <section className="settings-section settings-account-section">
          <div className="settings-section-heading"><div><strong>Account</strong><p>Signed in as {auth.user?.email || "your account"}.</p></div><span className="settings-section-icon"><LockKeyhole size={17} /></span></div>
          <div className="settings-account-actions"><button onClick={() => void auth.logout()}><LogOut size={15} /> Log out</button><button className="settings-delete-action" disabled={deleteAccount.isPending} onClick={() => { if (window.confirm("Permanently delete your Trending Now chat account? This cannot be undone. Your sign-in will stop working and your reactions and reports will be erased. Published channel broadcasts will remain.")) deleteAccount.mutate(); }}><Trash2 size={15} /> {deleteAccount.isPending ? "Deleting…" : "Delete account"}</button></div>
        </section>
      </div>
    </Modal>}

    {modal === "share" && <Modal title="Share this channel" subtitle="Bring someone into the broadcast." onClose={() => setModal(null)}>
      <div className="share-modal-body"><div className="qr-frame">{qrData ? <img src={qrData} alt="QR code linking to Trending Now" /> : <div className="qr-loading"><div className="loading-spinner" /></div>}</div><span className="qr-caption">SCAN TO FIND TRENDING NOW</span>
        <div className="share-link-box"><div><span>CHANNEL LINK</span><strong>{shareUrl || window.location.origin}</strong></div><button className="copy-button" aria-label="Copy channel link" onClick={() => void copyLink()}><Copy size={16} /></button></div><Button className="share-copy-wide" onClick={() => void copyLink()}><Copy size={15} /> Copy channel link</Button><p className="share-note"><LockKeyhole size={13} /> Access is for adults 18+ and requires sign-in.</p></div>
    </Modal>}

    {modal === "report" && <Modal title="Report this post" subtitle="Your report goes to the channel admins for review." onClose={() => { setModal(null); setReportId(null); }}>
      <form className="report-form" onSubmit={event => { event.preventDefault(); if (reportId) report.mutate({ postId: reportId, reason: reportReason, details: reportDetails.trim() || undefined }); }}>
        <label className="field-label" htmlFor="report-reason">What’s the concern?</label><select id="report-reason" value={reportReason} onChange={event => setReportReason(event.target.value as typeof reportReason)}>{REASONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        <label className="field-label" htmlFor="report-details">Additional context <span>Optional</span></label><textarea id="report-details" rows={3} maxLength={500} value={reportDetails} onChange={event => setReportDetails(event.target.value)} placeholder="Help the admin team understand what to review…" />
        <div className="report-warning"><ShieldAlert size={16} /> Reports are private to the admin team. False or abusive reporting may result in account restrictions.</div><Button className="modal-primary" disabled={report.isPending}>{report.isPending ? "Sending…" : "Send report"}</Button>
      </form>
    </Modal>}

    {modal === "admin" && isAdmin && <Modal title="Channel management" subtitle="You’re in control of what the channel publishes." onClose={() => setModal(null)} wide>
      <div className="admin-tabs"><button className={adminTab === "post" ? "current" : ""} onClick={() => setAdminTab("post")}><Send size={15} /> Publish</button><button className={adminTab === "settings" ? "current" : ""} onClick={() => setAdminTab("settings")}><Settings2 size={15} /> Profile</button><button className={adminTab === "reports" ? "current" : ""} onClick={() => setAdminTab("reports")}><Flag size={15} /> Reports</button><button className={adminTab === "verification" ? "current" : ""} onClick={() => setAdminTab("verification")}><BadgeCheck size={15} /> Verification</button>{isOwner && <button className={adminTab === "admins" ? "current" : ""} onClick={() => setAdminTab("admins")}><ShieldCheck size={15} /> Admins</button>}</div>
      {adminTab === "post" && <form className="admin-form" onSubmit={publishBroadcast}><div className="admin-composer-head"><Icon src={channel?.avatarUrl} version={channel?.updatedAt} /><div><strong>Trending Now</strong><span><span className="signal-dot" /> Posting as admin</span></div></div><label className="field-label" htmlFor="post-composer">{editingPostId !== null ? "Edit broadcast caption" : "Broadcast caption"}</label><textarea id="post-composer" maxLength={3000} rows={5} value={postText} onChange={event => setPostText(event.target.value)} placeholder="Add a short update or describe this collection…" />
        <div className="media-picker-panel"><div className="media-picker-top"><div><strong>Photos & videos</strong><p>Add up to 12 items to one broadcast. Each item gets its own open and download links.</p></div><label className="media-select-button"><ImagePlus size={15} /> Add media<input type="file" accept="image/*,video/mp4,video/webm,video/quicktime" multiple onChange={event => { addMediaFiles(event.target.files); event.currentTarget.value = ""; }} /></label></div>
          {editingMedia.length > 0 && <div className="existing-media-note"><strong>{editingMedia.length} existing media item(s)</strong><span>These stay attached when you save this edit.</span></div>}
          {selectedMedia.length > 0 && <div className="selected-media-list">{selectedMedia.map(item => <div className="selected-media-row" key={item.id}><span className="selected-media-icon">{getMediaMimeType(item.file).startsWith("video/") ? <FileVideo size={17} /> : <ImagePlus size={17} />}</span><div className="selected-media-info"><input aria-label="Media label" value={item.label} maxLength={80} onChange={event => setSelectedMedia(current => current.map(media => media.id === item.id ? { ...media, label: event.target.value } : media))} /><small>{item.file.name} · {(item.file.size / (1024 * 1024)).toFixed(1)} MB</small></div><button type="button" className="icon-button small" aria-label={`Remove ${item.file.name}`} onClick={() => setSelectedMedia(current => current.filter(media => media.id !== item.id))}><X size={15} /></button></div>)}</div>}
        </div><div className="composer-bottom"><span>{postText.length}/3000 · {editingMedia.length + selectedMedia.length}/12 media items · 18 MB max each</span><div className="composer-actions">{editingPostId !== null && <Button type="button" className="outline-button" onClick={() => { setEditingPostId(null); setEditingMedia([]); setSelectedMedia([]); setPostText(""); }}>Cancel edit</Button>}<Button className="modal-primary" disabled={(!postText.trim() && selectedMedia.length + editingMedia.length === 0) || publish.isPending || editPost.isPending || uploadMedia.isPending}><Send size={15} /> {uploadMedia.isPending ? "Uploading media…" : editPost.isPending ? "Saving…" : publish.isPending ? "Publishing…" : editingPostId !== null ? "Save changes" : "Publish broadcast"}</Button></div></div></form>}
      {adminTab === "settings" && <form className="admin-form settings-form" onSubmit={event => { event.preventDefault(); saveSettings.mutate({ description, bio }); }}><div className="avatar-editor"><div className="avatar-editor-image"><Icon src={avatarPreview || channel?.avatarUrl} /></div><div><strong>Channel picture</strong><p>Square PNG, JPG or WebP · up to 2 MB</p><label className="upload-button"><ImagePlus size={15} /> {uploadAvatar.isPending ? "Uploading…" : "Upload picture"}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => handleAvatar(event.target.files?.[0])} disabled={uploadAvatar.isPending} /></label></div></div>
        <label className="field-label" htmlFor="channel-bio">Bio <span>{bio.length}/240</span></label><input id="channel-bio" maxLength={240} value={bio} onChange={event => setBio(event.target.value)} placeholder="A short line about your channel" />
        <label className="field-label" htmlFor="channel-description">Description <span>{description.length}/800</span></label><textarea id="channel-description" maxLength={800} rows={4} value={description} onChange={event => setDescription(event.target.value)} placeholder="Tell members what to expect from this channel" />
        <div className="composer-bottom"><span>Channel name stays Trending Now.</span><Button className="modal-primary" disabled={saveSettings.isPending}><Check size={15} /> {saveSettings.isPending ? "Saving…" : "Save profile"}</Button></div></form>}

      {adminTab === "verification" && <div className="admin-form">
        <div className="admin-members-intro"><strong>Dating verification applications</strong><p>Review the member’s dating profile before granting a lifetime blue badge and priority placement. Payment is already verified by Paystack.</p></div>
        {verificationApplicationsQuery.isLoading ? <p>Loading applications…</p> : (verificationApplicationsQuery.data || []).length === 0 ? <p>No pending verification applications.</p> : <div className="admin-members-list">{verificationApplicationsQuery.data!.map((application:any) => <article key={application.userId} className="admin-member-row" style={{alignItems:"flex-start",gap:12}}>
          <MemberAvatar name={application.name} src={application.avatarUrl}/>
          <div style={{flex:1,minWidth:0}}><strong>{application.name}</strong><p>{application.city_label || "Location not shared"} · {application.email}</p><p>{application.bio || "No profile bio"} </p><p><small>Paystack reference: {application.paymentReference}</small></p>
            <div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:8}}>{(application.photo_urls || []).map((url:string,index:number)=><a key={url} href={url} target="_blank" rel="noreferrer"><img src={url} alt={"Profile photo "+(index+1)} style={{width:64,height:64,objectFit:"cover",borderRadius:8}}/></a>)}</div>
            <div style={{display:"flex",gap:8,marginTop:12}}><Button className="modal-primary" disabled={reviewVerification.isPending} onClick={()=>reviewVerification.mutate({userId:application.userId,approve:true})}><Check size={14}/> Approve & verify</Button><Button className="outline-button" disabled={reviewVerification.isPending} onClick={()=>reviewVerification.mutate({userId:application.userId,approve:false})}><X size={14}/> Reject</Button></div>
          </div>
        </article>)}</div>}
      </div>}
      {adminTab === "admins" && isOwner && <div className="admin-members-panel">
        <div className="admin-members-intro"><strong>Manage administrators</strong><p>Promote existing channel members to admins or remove their admin access. Only the owner can change these roles.</p></div>
        {adminMembersQuery.isLoading ? <div className="empty-reports"><div className="loading-spinner" /></div> : adminMembersQuery.isError ? <p className="admin-members-empty">Could not load members. Try again.</p> : <div className="admin-members-list">{(adminMembersQuery.data ?? []).map(member => <article className="admin-member-row" key={member.id}>
          <MemberAvatar name={member.name || member.email} src={member.avatarUrl} className="admin-member-avatar" />
          <div className="admin-member-details"><strong>{member.name || "Member"}</strong><span>{member.email || "No email available"}</span></div>
          <span className={member.role === "admin" ? "admin-role-pill is-admin" : "admin-role-pill"}>{member.role === "admin" ? "ADMIN" : "MEMBER"}</span>
          {member.id !== auth.user?.id && <button className={member.role === "admin" ? "member-role-action remove" : "member-role-action"} disabled={setMemberAdmin.isPending} onClick={() => { const makeAdmin = member.role !== "admin"; if (window.confirm(makeAdmin ? `Make ${member.name || member.email} an admin? They will be able to publish and manage the channel.` : `Remove admin access from ${member.name || member.email}?`)) setMemberAdmin.mutate({ userId: member.id, makeAdmin }); }}>{member.role === "admin" ? "Remove admin" : "Make admin"}</button>}
        </article>)}</div>}
      </div>}
      {adminTab === "reports" && <div className="reports-panel">{reportsQuery.isLoading ? <div className="empty-reports"><div className="loading-spinner" /></div> : reportsQuery.data?.length ? reportsQuery.data.map(item => <article className="report-card" key={item.id}><div className="report-card-head"><span className={`report-status ${item.status}`}>{item.status === "open" ? "NEEDS REVIEW" : "REVIEWED"}</span><time>{new Date(item.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</time></div><strong>{REASONS.find(([value]) => value === item.reason)?.[1] || item.reason}</strong><p className="report-quoted">“{item.postContent}”</p>{item.details && <p className="report-detail-text">{item.details}</p>}<div className="report-card-actions">{item.status === "open" && <><button className="outline-button" onClick={() => resolveReport.mutate({ reportId: item.id })}><Check size={14} /> Mark reviewed</button><button className="danger-button" onClick={() => hidePost.mutate({ postId: item.postId })}><X size={14} /> Remove post</button></>}</div></article>) : <div className="empty-reports"><ShieldCheck size={23} /><p>No reports to review. Reports will appear here.</p></div>}</div>}
    </Modal>}
  </main>;
}
