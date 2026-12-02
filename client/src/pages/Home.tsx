import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import QRCode from "qrcode";
import { toast } from "sonner";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { mountGoogleSignInButton, mountTurnstileWidget } from "@/lib/supabaseAuth";
import { ArrowDownToLine, BadgeCheck, Check, Copy, Flag, Flame, ImagePlus, Link2, LockKeyhole, LogOut, MessageCircle, MoreHorizontal, Radio, Send, Settings2, ShieldAlert, ShieldCheck, X } from "lucide-react";

const EMOJIS = ["❤️", "🔥", "😂", "👏", "👀"] as const;
const REASONS = [
  ["underage", "Possible underage content"],
  ["nonconsensual", "Non-consensual or private content"],
  ["illegal", "Illegal or exploitative content"],
  ["other", "Other concern"],
] as const;
type AdminTab = "post" | "settings" | "reports";

function useAdultConfirmation() {
  const [accepted, setAccepted] = useState(() => {
    try { return localStorage.getItem("trending-18-confirmed") === "yes"; } catch { return false; }
  });
  const accept = () => {
    try { localStorage.setItem("trending-18-confirmed", "yes"); } catch {}
    setAccepted(true);
  };
  return { accepted, accept };
}

function Icon({ src = "/channel-avatar.png", className = "" }: { src?: string; className?: string }) {
  return <img src={src || "/channel-avatar.png"} alt="Trending Now channel icon" className={`channel-icon ${className}`} />;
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
  const { accepted, accept } = useAdultConfirmation();
  const auth = useAuth();
  const signedIn = Boolean(auth.user);
  const isAdmin = auth.user?.role === "admin";
  const [modal, setModal] = useState<"share" | "admin" | "report" | null>(null);
  const [adminTab, setAdminTab] = useState<AdminTab>("post");
  const [reportId, setReportId] = useState<number | null>(null);
  const [reportReason, setReportReason] = useState<(typeof REASONS)[number][0]>("other");
  const [reportDetails, setReportDetails] = useState("");
  const [postText, setPostText] = useState("");
  const [description, setDescription] = useState("");
  const [bio, setBio] = useState("");
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState("");
  const [qrData, setQrData] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authMode, setAuthMode] = useState<"signin" | "signup">("signin");
  const [authBusy, setAuthBusy] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const turnstileTokenRef = useRef("");
  const googleButtonRef = useRef<HTMLDivElement>(null);
  const turnstileRef = useRef<HTMLDivElement>(null);
  const turnstileController = useRef<{ getResponse: () => string; reset: () => void; remove: () => void } | null>(null);

  useEffect(() => {
    const showAuthError = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      toast.error(detail || "Google sign-in failed. Please try again.");
    };
    window.addEventListener("tp-chat-auth-error", showAuthError);
    return () => window.removeEventListener("tp-chat-auth-error", showAuthError);
  }, []);

  useEffect(() => {
    if (!accepted || auth.loading || signedIn || !googleButtonRef.current) return;
    let active = true;
    mountGoogleSignInButton(googleButtonRef.current).catch(error => {
      if (active) toast.error(error instanceof Error ? error.message : "Google sign-in could not load");
    });
    return () => { active = false; };
  }, [accepted, auth.loading, signedIn]);

  useEffect(() => {
    if (!accepted || auth.loading || signedIn || authMode !== "signup" || !turnstileRef.current) {
      turnstileController.current?.remove();
      turnstileController.current = null;
      turnstileTokenRef.current = "";
      setTurnstileToken("");
      return;
    }
    let active = true;
    mountTurnstileWidget(turnstileRef.current, token => {
      if (active) { turnstileTokenRef.current = token; setTurnstileToken(token); }
    }).then(controller => {
      if (active) turnstileController.current = controller;
      else controller.remove();
    }).catch(error => {
      if (active) toast.error(error instanceof Error ? error.message : "Security check could not load");
    });
    return () => {
      active = false;
      turnstileController.current?.remove();
      turnstileController.current = null;
      turnstileTokenRef.current = "";
    };
  }, [accepted, auth.loading, signedIn, authMode]);

  const settingsQuery = trpc.channel.settings.useQuery(undefined, { enabled: accepted && signedIn, retry: 1 });
  const feedQuery = trpc.channel.feed.useQuery(undefined, { enabled: accepted && signedIn, retry: 1 });
  const reportsQuery = trpc.channel.reports.useQuery(undefined, { enabled: accepted && signedIn && isAdmin && modal === "admin" && adminTab === "reports" });
  const utils = trpc.useUtils();
  const publish = trpc.channel.publish.useMutation({ onSuccess: async () => { setPostText(""); toast.success("Broadcast published"); await utils.channel.feed.invalidate(); } });
  const hidePost = trpc.channel.hidePost.useMutation({ onSuccess: async () => { toast.success("Post removed from the channel"); await utils.channel.feed.invalidate(); } });
  const saveSettings = trpc.channel.saveSettings.useMutation({ onSuccess: async () => { toast.success("Channel profile updated"); await utils.channel.settings.invalidate(); } });
  const uploadAvatar = trpc.channel.uploadAvatar.useMutation({ onSuccess: async () => { toast.success("Channel picture updated"); setAvatarPreview(null); await utils.channel.settings.invalidate(); } });
  const react = trpc.channel.react.useMutation({ onSuccess: () => utils.channel.feed.invalidate() });
  const report = trpc.channel.report.useMutation({ onSuccess: async () => { toast.success("Report sent to the admin team"); setModal(null); setReportId(null); setReportDetails(""); await utils.channel.feed.invalidate(); } });
  const resolveReport = trpc.channel.resolveReport.useMutation({ onSuccess: async () => { toast.success("Report marked reviewed"); await utils.channel.reports.invalidate(); } });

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
  const feed = feedQuery.data ?? [];
  const openShare = () => setModal("share");
  const openAdmin = (tab: AdminTab = "post") => { setAdminTab(tab); setModal("admin"); };
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(shareUrl || window.location.origin); toast.success("Channel link copied"); }
    catch { toast.error("Copy is unavailable here. Select the link to copy it."); }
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

  if (!accepted) return <main className="gate-screen"><div className="gate-glow" /><section className="gate-card">
    <div className="gate-icon"><Icon /></div><div className="gate-kicker"><span className="signal-dot" /> PRIVATE BROADCAST</div>
    <h1>Trending <em>Porn</em></h1><p className="gate-lede">One channel. The pulse of now.</p>
    <div className="gate-divider" />
    <div className="age-notice"><ShieldAlert size={19} /><div><strong>Adults only · 18+</strong><p>This channel is intended for adults. By continuing, you confirm that you are at least 18 years old (or the legal age in your location). This is a self-confirmation, not independent age verification.</p></div></div>
    <p className="rules-copy">No minors, non-consensual intimate content, or illegal exploitation. If something concerns you, report the post for admin review.</p>
    <Button className="gate-continue" onClick={accept}>I’m 18 or older <ArrowDownToLine size={16} /></Button>
    <span className="gate-foot"><LockKeyhole size={13} /> Age confirmation is saved on this device</span>
  </section><span className="gate-background-label">TRENDING NOW · BROADCAST CHANNEL</span></main>;

  if (auth.loading) return <div className="loading-screen"><div className="loading-mark"><Icon /></div><p>Connecting to the channel…</p></div>;

  if (!signedIn) return <main className="signin-screen"><div className="signin-orbit orbit-one" /><div className="signin-orbit orbit-two" /><section className="signin-card">
    <Icon className="signin-icon" /><div className="gate-kicker"><span className="signal-dot" /> TRENDING NOW</div><h1>Your feed,<br /><em>without the noise.</em></h1>
    <p>Sign in to follow the single broadcast channel. Members can react; publishing is reserved for admins.</p>
    <div className="google-signin-wrap"><div className="google-signin-mount" ref={googleButtonRef} aria-label="Continue with Google" /></div>
    <div className="signin-divider"><span>OR CONTINUE WITH EMAIL</span></div>
    <form className="chat-auth-form" onSubmit={async event => {
      event.preventDefault(); setAuthBusy(true);
      try {
        if (authMode === "signin") { await auth.signInWithPassword(authEmail.trim(), authPassword); toast.success("Signed in successfully"); }
        else { const captchaToken = turnstileController.current?.getResponse() || turnstileTokenRef.current || turnstileToken; if (!captchaToken) throw new Error("Please complete the Cloudflare security check first."); const active = await auth.signUp(authEmail.trim(), authPassword, captchaToken); toast.success(active ? "Account created" : "Check your email to confirm your account"); turnstileTokenRef.current = ""; turnstileController.current?.reset(); }
      } catch (error) { toast.error(error instanceof Error ? error.message : "Authentication failed"); if (authMode === "signup") { turnstileTokenRef.current = ""; turnstileController.current?.reset(); } }
      finally { setAuthBusy(false); }
    }}>
      <input type="email" autoComplete="email" required placeholder="Email address" value={authEmail} onChange={event => setAuthEmail(event.target.value)} />
      <input type="password" autoComplete={authMode === "signin" ? "current-password" : "new-password"} minLength={6} required placeholder="Password (at least 6 characters)" value={authPassword} onChange={event => setAuthPassword(event.target.value)} />
      {authMode === "signup" && <div className="turnstile-wrap"><div ref={turnstileRef} /></div>}
      <Button className="signin-button" type="submit" disabled={authBusy || (authMode === "signup" && !turnstileToken)}>{authBusy ? "Please wait…" : authMode === "signin" ? "Sign in with email" : "Create account"}</Button>
    </form>
    <button className="subtle-button" onClick={() => setAuthMode(authMode === "signin" ? "signup" : "signin")}>{authMode === "signin" ? "New here? Create an account" : "Already registered? Sign in"}</button>
    <div className="signin-safety"><ShieldCheck size={15} /> 18+ only · respectful content · admin-moderated</div>
  </section></main>;

  return <main className="app-shell">
    <aside className="channel-rail">
      <div className="brand-lockup"><span className="brand-sigil"><Radio size={19} /></span><div><b>TRENDING</b><small>CHANNELS</small></div></div>
      <div className="rail-label">YOUR BROADCASTS</div>
      <button className="rail-channel active"><Icon src={channel?.avatarUrl} /><span className="rail-channel-copy"><strong>Trending Now</strong><small>One channel · Admin broadcast</small></span><span className="rail-live" /></button>
      <div className="rail-note"><span className="rail-note-mark"><Flame size={16} /></span><div><strong>Only the signal.</strong><p>A single curated stream, no member chat.</p></div></div>
      <div className="rail-bottom"><div className="age-pill"><span className="signal-dot" /> 18+ CHANNEL</div><span>Members react, admins publish.</span></div>
    </aside>

    <section className="feed-column">
      <header className="feed-header"><div className="header-channel"><Icon src={channel?.avatarUrl} /><div><div className="channel-title-row"><h1>Trending Now</h1><BadgeCheck size={17} /></div><p><span className="signal-dot" /> Official channel <span className="separator-dot">·</span> Admin broadcasts</p></div></div>
        <div className="header-actions"><button className="outline-button" onClick={openShare}><Link2 size={16} /><span>Share</span></button>{isAdmin && <button className="admin-button" onClick={() => openAdmin()}><Settings2 size={16} /><span>Manage</span></button>}<div className="account-menu"><span className="account-initial">{(auth.user?.name || auth.user?.email || "M").slice(0, 1).toUpperCase()}</span><button className="icon-button" aria-label="Log out" onClick={() => void auth.logout()}><LogOut size={17} /></button></div></div>
      </header>
      <div className="feed-intro"><div className="intro-copy"><span className="eyebrow">BROADCAST CHANNEL</span><h2>{channel?.bio || "One channel. The pulse of now."}</h2><p>{channel?.description || "A curated broadcast from Trending Now."}</p></div><button className="info-button" onClick={openShare}><MoreHorizontal size={20} /></button></div>
      <div className="feed-scroll">
        <div className="feed-day-label"><span /> LATEST BROADCASTS <span /></div>
        {feedQuery.isLoading ? <div className="empty-feed"><div className="loading-spinner" /><p>Loading the latest from Trending Now…</p></div> : feedQuery.isError ? <div className="empty-feed"><ShieldAlert size={24} /><p>The channel couldn’t load. Check your connection and try again.</p><Button className="outline-button" onClick={() => void feedQuery.refetch()}>Retry</Button></div> : feed.length === 0 ? <div className="empty-feed"><div className="empty-bubble"><Radio size={24} /></div><span className="eyebrow">YOU’RE IN THE RIGHT PLACE</span><h3>The next signal starts here.</h3><p>New posts from channel admins will appear in this feed. Members can react, but only admins can publish.</p>{isAdmin && <Button className="empty-admin-button" onClick={() => openAdmin("post")}><Send size={15} /> Publish the first broadcast</Button>}</div> : <div className="post-list">{feed.map((post, index) => <article className="post-card" key={post.id} style={{ animationDelay: `${Math.min(index * 45, 180)}ms` }}>
          <div className="post-avatar"><Icon src={channel?.avatarUrl} /></div><div className="post-main"><div className="post-meta"><strong>{post.authorName}</strong><span className="admin-tag"><ShieldCheck size={12} /> ADMIN</span><time>{new Date(post.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</time><div className="post-menu"><button className="icon-button small" aria-label="Post options" onClick={() => { setReportId(post.id); setModal("report"); }}><MoreHorizontal size={18} /></button>{isAdmin && <button className="icon-button small remove-post" title="Remove from channel" onClick={() => { if (confirm("Remove this post from the channel feed?")) hidePost.mutate({ postId: post.id }); }}><X size={16} /></button>}</div></div>
            <p className="post-content">{post.content}</p>
            <div className="post-footer"><div className="reaction-row">{post.reactions.filter(reaction => (EMOJIS as readonly string[]).includes(reaction.emoji)).map(reaction => <button key={reaction.emoji} className={`reaction-chip ${post.myReaction === reaction.emoji ? "selected" : ""}`} onClick={() => react.mutate({ postId: post.id, emoji: reaction.emoji as typeof EMOJIS[number] })}><span>{reaction.emoji}</span><b>{reaction.count}</b></button>)}<div className="emoji-picker">{EMOJIS.filter(emoji => !post.reactions.some(item => item.emoji === emoji)).map(emoji => <button key={emoji} className="add-reaction" aria-label={`React with ${emoji}`} onClick={() => react.mutate({ postId: post.id, emoji })}>{emoji}</button>)}<button className="add-reaction report-action" aria-label="Report post" title="Report this post" onClick={() => { setReportId(post.id); setModal("report"); }}><Flag size={14} /></button></div></div><span className="post-reach"><MessageCircle size={13} /> Broadcast</span></div>
          </div></article>)}</div>}
        <div className="feed-bottom-note"><span className="signal-dot" /> You’re all caught up</div>
      </div>
      <footer className="feed-footer"><span><LockKeyhole size={13} /> Members can react, not post.</span><button onClick={openShare}>Invite someone <ArrowDownToLine size={13} /></button></footer>
    </section>

    <aside className="detail-rail"><div className="detail-top"><span className="eyebrow">CHANNEL DETAILS</span><button className="icon-button" onClick={openShare} aria-label="Share channel"><Link2 size={17} /></button></div><div className="detail-avatar-wrap"><Icon src={channel?.avatarUrl} className="detail-avatar" /><span className="avatar-live" /></div><h2>Trending Now</h2><p className="detail-bio">{channel?.bio || "One channel. The pulse of now."}</p><div className="detail-divider" /><span className="detail-label">ABOUT THIS CHANNEL</span><p className="detail-description">{channel?.description || "A curated broadcast from Trending Now."}</p><div className="detail-status"><span className="signal-dot" /><span>Official admin broadcast</span></div><button className="share-wide" onClick={openShare}><Link2 size={16} /> Share channel</button><div className="detail-safety"><ShieldCheck size={17} /><div><strong>Keep it respectful</strong><p>Report anything that appears underage, non-consensual, or illegal. Admins review reports.</p></div></div>
      <div className="detail-user"><div className="account-initial">{(auth.user?.name || auth.user?.email || "M").slice(0, 1).toUpperCase()}</div><div><strong>{auth.user?.name || "Member"}</strong><small>{isAdmin ? "Channel admin" : "Member"}</small></div>{isAdmin && <button className="settings-mini" aria-label="Admin settings" onClick={() => openAdmin("settings")}><Settings2 size={16} /></button>}</div>
    </aside>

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
      <div className="admin-tabs"><button className={adminTab === "post" ? "current" : ""} onClick={() => setAdminTab("post")}><Send size={15} /> Publish</button><button className={adminTab === "settings" ? "current" : ""} onClick={() => setAdminTab("settings")}><Settings2 size={15} /> Profile</button><button className={adminTab === "reports" ? "current" : ""} onClick={() => setAdminTab("reports")}><Flag size={15} /> Reports</button></div>
      {adminTab === "post" && <form className="admin-form" onSubmit={event => { event.preventDefault(); publish.mutate({ content: postText }); }}><div className="admin-composer-head"><Icon src={channel?.avatarUrl} /><div><strong>Trending Now</strong><span><span className="signal-dot" /> Posting as admin</span></div></div><label className="field-label" htmlFor="post-composer">New broadcast</label><textarea id="post-composer" maxLength={3000} rows={7} value={postText} onChange={event => setPostText(event.target.value)} placeholder="Write an update for the channel…" /><div className="composer-bottom"><span>{postText.length}/3000 · Only admins can publish</span><Button className="modal-primary" disabled={!postText.trim() || publish.isPending}><Send size={15} /> {publish.isPending ? "Publishing…" : "Publish broadcast"}</Button></div></form>}
      {adminTab === "settings" && <form className="admin-form settings-form" onSubmit={event => { event.preventDefault(); saveSettings.mutate({ description, bio }); }}><div className="avatar-editor"><div className="avatar-editor-image"><Icon src={avatarPreview || channel?.avatarUrl} /></div><div><strong>Channel picture</strong><p>Square PNG, JPG or WebP · up to 2 MB</p><label className="upload-button"><ImagePlus size={15} /> {uploadAvatar.isPending ? "Uploading…" : "Upload picture"}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => handleAvatar(event.target.files?.[0])} disabled={uploadAvatar.isPending} /></label></div></div>
        <label className="field-label" htmlFor="channel-bio">Bio <span>{bio.length}/240</span></label><input id="channel-bio" maxLength={240} value={bio} onChange={event => setBio(event.target.value)} placeholder="A short line about your channel" />
        <label className="field-label" htmlFor="channel-description">Description <span>{description.length}/800</span></label><textarea id="channel-description" maxLength={800} rows={4} value={description} onChange={event => setDescription(event.target.value)} placeholder="Tell members what to expect from this channel" />
        <div className="composer-bottom"><span>Channel name stays Trending Now.</span><Button className="modal-primary" disabled={saveSettings.isPending}><Check size={15} /> {saveSettings.isPending ? "Saving…" : "Save profile"}</Button></div></form>}
      {adminTab === "reports" && <div className="reports-panel">{reportsQuery.isLoading ? <div className="empty-reports"><div className="loading-spinner" /></div> : reportsQuery.data?.length ? reportsQuery.data.map(item => <article className="report-card" key={item.id}><div className="report-card-head"><span className={`report-status ${item.status}`}>{item.status === "open" ? "NEEDS REVIEW" : "REVIEWED"}</span><time>{new Date(item.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</time></div><strong>{REASONS.find(([value]) => value === item.reason)?.[1] || item.reason}</strong><p className="report-quoted">“{item.postContent}”</p>{item.details && <p className="report-detail-text">{item.details}</p>}<div className="report-card-actions">{item.status === "open" && <><button className="outline-button" onClick={() => resolveReport.mutate({ reportId: item.id })}><Check size={14} /> Mark reviewed</button><button className="danger-button" onClick={() => hidePost.mutate({ postId: item.postId })}><X size={14} /> Remove post</button></>}</div></article>) : <div className="empty-reports"><ShieldCheck size={23} /><p>No reports to review. Reports will appear here.</p></div>}</div>}
    </Modal>}
  </main>;
}
