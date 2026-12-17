import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Heart, MapPin, MessageCircle, Reply, ShieldAlert, ShieldCheck, Upload, X, Lock, RefreshCw, UserRound, Sparkles, ImagePlus } from "lucide-react";
import VerifiedBadge from "@/components/VerifiedBadge";
import { trpc } from "@/lib/trpc";
import "./Dating.css";

type DatingTab = "discover" | "matches" | "profile";
const DATING_REPLY_PREFIX = "TP_DATING_REPLY_V1:";
type DatingReplyTarget = { id: number; senderName: string; preview: string };
function parseDatingMessage(content: string) {
  if (!content.startsWith(DATING_REPLY_PREFIX)) return { text: content, replyTo: undefined as DatingReplyTarget | undefined };
  try { const data = JSON.parse(content.slice(DATING_REPLY_PREFIX.length)); return { text: typeof data.text === "string" ? data.text : "", replyTo: data.replyTo && typeof data.replyTo.id === "number" ? data.replyTo as DatingReplyTarget : undefined }; }
  catch { return { text: content, replyTo: undefined as DatingReplyTarget | undefined }; }
}
function datingMessagePreview(message: any) { if (message.imageUrl) return "Photo"; return parseDatingMessage(String(message.content || "")).text.trim().slice(0, 180) || "Message"; }
const intentions = [
  ["friendship", "Friendship"],
  ["casual_dating", "Casual dating"],
  ["serious_relationship", "Long-term relationship"],
  ["hookup", "Casual / hookup"],
  ["sugar_dating", "Sugar dating"],
  ["sugar_mummy", "Sugar mummy"],
] as const;
const genders = [["woman","Woman"],["man","Man"],["nonbinary","Non-binary"],["other","Other"]] as const;
const maxBirthDate = (() => { const d = new Date(); d.setFullYear(d.getFullYear()-18); return d.toISOString().slice(0,10); })();
async function preparePhoto(file: File): Promise<string> {
  const source = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Photo could not be read.")); };
    image.src = url;
  });
  const scale = Math.min(1, 1600 / Math.max(source.naturalWidth, source.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Photo processing is unavailable in this browser.");
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.82);
}
function distanceLabel(km: number | null,unit:"km"|"mi"="km") {
  if (km == null) return "Distance unavailable";
  const value=unit==="mi"?km/1.60934:km;
  const rounded=Math.max(1,Math.round(value));
  return `${rounded} ${unit} away`;
}
function DatingPersonCard({person,onLike,onReport,onBlock,liking}:{person:any;onLike:()=>void;onReport:()=>void;onBlock:()=>void;liking:boolean}) {
  const photos: string[] = person.photoUrls?.length ? person.photoUrls : person.avatarUrl ? [person.avatarUrl] : [];
  const [photoIndex,setPhotoIndex]=useState(0);
  const [touchStart,setTouchStart]=useState<number|null>(null);
  const movePhoto=(direction:number)=>setPhotoIndex(index=>Math.max(0,Math.min(Math.max(photos.length-1,0),index+direction)));
  const swipe=(end:number)=>{if(touchStart===null)return;const delta=end-touchStart;if(Math.abs(delta)>45)movePhoto(delta<0?1:-1);setTouchStart(null);};
  return <article className="dating-person-card">
    <div className="dating-person-photo" onTouchStart={e=>setTouchStart(e.changedTouches[0]?.clientX??null)} onTouchEnd={e=>swipe(e.changedTouches[0]?.clientX??0)}>
      {photos.length>0?<img src={photos[photoIndex]||photos[0]} alt={person.name+" profile photo "+(photoIndex+1)} loading="lazy"/>:<div className="dating-photo-placeholder"><UserRound size={42}/></div>}
      <span>{person.intention?.replaceAll("_"," ")||"Getting to know people"}</span>
      {photos.length>1&&<><button type="button" className="dating-photo-nav prev" onClick={()=>movePhoto(-1)} disabled={photoIndex===0} aria-label="Previous photo">‹</button><button type="button" className="dating-photo-nav next" onClick={()=>movePhoto(1)} disabled={photoIndex===photos.length-1} aria-label="Next photo">›</button><div className="dating-photo-dots">{photos.map((_:string,i:number)=><button type="button" key={i} className={i===photoIndex?"active":""} onClick={()=>setPhotoIndex(i)} aria-label={"Show photo "+(i+1)}/>)}</div><small className="dating-photo-count">{photoIndex+1} / {photos.length}</small></>}
    </div>
    <div className="dating-person-info"><h3>{person.name}{person.age?`, ${person.age}`:""}{person.isVerified&&<VerifiedBadge className="dating-verified-icon" title="Verified by Trending Now"/>}</h3><p>{person.cityLabel||"Location not shared"} · {distanceLabel(person.distanceKm,person.distanceUnit||"km")}</p><div className="dating-person-bio">{person.bio||"Say hello and get to know each other."}</div><div className="dating-person-details">{person.education&&<span>Education: {person.education}</span>}{person.work&&<span>Work: {person.work}</span>}{person.pets&&person.pets!=="no_preference"&&<span>Pets: {person.pets.replaceAll("_"," ")}</span>}{person.loveLanguage&&<span>Love language: {({words:"Words of affirmation",quality_time:"Quality time",gifts:"Receiving gifts",acts:"Acts of service",touch:"Physical touch"} as Record<string,string>)[person.loveLanguage]||person.loveLanguage}</span>}</div><div className="dating-card-actions"><button className="dating-like" onClick={onLike} disabled={liking}><Heart size={16}/> Like</button><button className="dating-report" title="Report profile" onClick={onReport}><ShieldAlert size={15}/></button><button className="dating-report" title="Block member" onClick={onBlock}><X size={15}/></button></div></div>
  </article>;
}
export default function Dating({initialTab="discover"}:{initialTab?:DatingTab}={}) {
  const [tab,setTab]=useState<DatingTab>(initialTab);
  const [dateOfBirth,setDateOfBirth]=useState("");
  const [gender,setGender]=useState<"woman"|"man"|"nonbinary"|"other">("woman");
  const [interestedIn,setInterestedIn]=useState<string[]>(["man"]);
  const [intention,setIntention]=useState<"friendship"|"casual_dating"|"serious_relationship"|"hookup"|"sugar_dating"|"sugar_mummy">("serious_relationship");
  const [bio,setBio]=useState("");
  const [cityLabel,setCityLabel]=useState("");
  const [education,setEducation]=useState("");
  const [work,setWork]=useState("");
  const [pets,setPets]=useState<"no_preference"|"have_pets"|"love_pets"|"no_pets"|"allergic">("no_preference");
  const [loveLanguage,setLoveLanguage]=useState<""|"words"|"quality_time"|"gifts"|"acts"|"touch">("");
  const [distanceUnit,setDistanceUnit]=useState<"km"|"mi">("km");
  const [maxDistance,setMaxDistance]=useState("50");
  const [photoUrls,setPhotoUrls]=useState<string[]>([]);
  const [location,setLocation]=useState<{latitude:number;longitude:number}|null>(null);
  const [locationTracking,setLocationTracking]=useState(false);
  const lastLocationSave=useRef<{latitude:number;longitude:number}|null>(null);
  const [clockNow,setClockNow]=useState(Date.now());
  const [selectedMatch,setSelectedMatch]=useState<any>(null);
  const [message,setMessage]=useState("");
  const [replyTo,setReplyTo]=useState<DatingReplyTarget|null>(null);
  const [mobileMoneyPhone,setMobileMoneyPhone]=useState("");
  const [mobileMoneyProvider,setMobileMoneyProvider]=useState<"mpesa"|"atl">("mpesa");
  const [mobilePayment,setMobilePayment]=useState<{reference:string;status:"waiting"|"success"|"failed"|"expired";message:string;startedAt:number}|null>(null);
  const [uploadingChatImage,setUploadingChatImage]=useState(false);
  const [savingPhotos,setSavingPhotos]=useState(false);
  const [photoProgress,setPhotoProgress]=useState({done:0,total:0});
  const [genderFilter,setGenderFilter]=useState("all");
  const [intentionFilter,setIntentionFilter]=useState("all");
  const [distanceFilter,setDistanceFilter]=useState("all");
  const [verificationPhone,setVerificationPhone]=useState("");
  const [verificationProvider,setVerificationProvider]=useState<"mpesa"|"atl">("mpesa");
  const [verificationPayment,setVerificationPayment]=useState<{reference:string;startedAt:number}|null>(null);
  const payQ=trpc.dating.paymentInfo.useQuery(undefined,{refetchInterval:5000});
  const verificationQ=trpc.dating.verificationStatus.useQuery(undefined,{refetchInterval:10000});
  const initializeVerificationMobileMoney=trpc.dating.initializeVerificationMobileMoney.useMutation();
  const verifyLifetimeVerification=trpc.dating.verifyLifetimeVerification.useMutation();
  const updateLocation=trpc.dating.updateLocation.useMutation({onError:e=>toast.error("Location could not be refreshed: "+e.message)});
  const initializeMobileMoneyPayment=trpc.dating.initializeMobileMoneyPayment.useMutation();
  const verifyMobileMoneyPayment=trpc.dating.verifyMobileMoneyPayment.useMutation();
  const verifyCardPayment=trpc.dating.verifyCardPayment.useMutation();
  const profileQ=trpc.dating.profile.useQuery(undefined,{retry:2,staleTime:0,refetchOnMount:true,refetchOnWindowFocus:true});
  const discoverQ=trpc.dating.discover.useQuery(location?{latitude:location.latitude,longitude:location.longitude}:{},{enabled:!!profileQ.data,refetchInterval:30000});
  const matchesQ=trpc.dating.matches.useQuery(undefined,{refetchInterval:15000});
  const messagesQ=trpc.dating.messages.useQuery({matchId:selectedMatch?.id||0},{enabled:!!selectedMatch&&!!payQ.data?.active,refetchInterval:2500,refetchOnWindowFocus:true});
  const saveProfile=trpc.dating.saveProfile.useMutation({onSuccess:async()=>{toast.success("Your dating profile is saved.");await profileQ.refetch();void discoverQ.refetch();setTab("discover");},onError:e=>toast.error(e.message)});
  const upload=trpc.dating.uploadPhoto.useMutation();
  const like=trpc.dating.like.useMutation({onSuccess:async result=>{if(result.matched)toast.success("It's a match! You both liked each other.");else toast.success("Like sent.");await Promise.all([discoverQ.refetch(),matchesQ.refetch()]);},onError:e=>toast.error(e.message)});
  const send=trpc.dating.sendMessage.useMutation({onSuccess:async()=>{setMessage("");setReplyTo(null);await messagesQ.refetch();},onError:e=>toast.error(e.message)});
  const sendImage=trpc.dating.sendImage.useMutation({onSuccess:async()=>{toast.success("Photo sent.");await messagesQ.refetch();}});
  const uploadChatImage=async(file?:File)=>{
    if(!file||!selectedMatch)return;
    if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>12*1024*1024){toast.error("Choose a JPG, PNG or WebP image under 12 MB.");return;}
    setUploadingChatImage(true);
    try{const dataUrl=await preparePhoto(file);await sendImage.mutateAsync({matchId:selectedMatch.id,dataUrl});}
    catch(error){toast.error(error instanceof Error?error.message:"Photo could not be sent.");}
    finally{setUploadingChatImage(false);}
  };
  const block=trpc.dating.block.useMutation({onSuccess:async()=>{toast.success("Member blocked.");setSelectedMatch(null);await Promise.all([matchesQ.refetch(),discoverQ.refetch()]);},onError:e=>toast.error(e.message)});
  const report=trpc.dating.report.useMutation({onSuccess:()=>toast.success("Report sent to the moderation team."),onError:e=>toast.error(e.message)});
  const myProfile=profileQ.data;
  const active=!!payQ.data?.active;

  const startVerificationCardPayment=()=>{
    const publicKey=payQ.data?.publicKey,email=payQ.data?.email;
    if(!publicKey||!email){toast.error("Add an email to your account and ask the administrator to configure Paystack.");return;}
    const PaystackPopup=(window as any).PaystackPop;
    if(typeof PaystackPopup!=="function"){toast.error("Paystack Checkout could not load. Refresh and try again.");return;}
    try{new PaystackPopup().newTransaction({key:publicKey,email,amount:10000,currency:"KES",channels:["card"],metadata:{app:"Trending Now",purpose:"dating_lifetime_verification",user_id:payQ.data?.userId},onSuccess:(transaction:any)=>{
      const reference=String(transaction?.reference||"");if(!reference){toast.error("Paystack did not return a payment reference.");return;}
      void verifyLifetimeVerification.mutateAsync({reference}).then(async result=>{if(result.status==="success"){toast.success("KSh 100 payment verified. Your application is awaiting admin review.");await verificationQ.refetch();}else toast.info("Payment is still processing. Check again shortly.");}).catch(e=>toast.error(e instanceof Error?e.message:"Payment verification failed."));
    },onCancel:()=>toast.info("Payment cancelled. No charge was made."),onError:(e:any)=>toast.error(e?.message||"Paystack checkout failed.")});}catch(e){toast.error(e instanceof Error?e.message:"Could not start checkout.");}
  };
  const startVerificationMobileMoney=async()=>{
    try{const charge=await initializeVerificationMobileMoney.mutateAsync({phone:verificationPhone,provider:verificationProvider});setVerificationPayment({reference:charge.reference,startedAt:Date.now()});toast.info(charge.displayText||"Approve the payment prompt on your phone.");}
    catch(e){toast.error(e instanceof Error?e.message:"Could not start mobile-money payment.");}
  };
  useEffect(()=>{
    if(!verificationPayment)return;
    let busy=false;
    const check=async()=>{if(busy)return;busy=true;try{const result=await verifyLifetimeVerification.mutateAsync({reference:verificationPayment.reference});if(result.status==="success"){setVerificationPayment(null);toast.success("KSh 100 payment verified. Your application is awaiting admin review.");await verificationQ.refetch();}else if(result.status==="failed"){setVerificationPayment(null);toast.error("Payment was not completed.");}else if(Date.now()-verificationPayment.startedAt>180000){setVerificationPayment(null);toast.info("Payment is not confirmed yet. Check your mobile-money message before trying again.");}}catch(e){if(Date.now()-verificationPayment.startedAt>180000)setVerificationPayment(null);}finally{busy=false;}};
    void check();const timer=window.setInterval(()=>void check(),5000);return()=>window.clearInterval(timer);
  },[verificationPayment]);
  const startPaystackCheckout=()=>{
    const publicKey=payQ.data?.publicKey;
    const email=payQ.data?.email;
    if(!publicKey||!email){
      const missing:string[]=[];
      if(!publicKey)missing.push("PAYSTACK_PUBLIC_KEY");
      if(!email)missing.push("your Trending Now account email");
      toast.error("Card checkout is not ready. Missing: "+missing.join(", ")+". Ask the administrator to check Render settings.");
      return;
    }
    const PaystackPopup=(window as any).PaystackPop;
    if(typeof PaystackPopup!=="function"){
      toast.error("Paystack Checkout could not load. Refresh the page and try again.");
      return;
    }
    try{
      new PaystackPopup().newTransaction({
        key:publicKey,
        email,
        amount:200,
        currency:"USD",
        metadata:{app:"Trending Now",purpose:"dating_chat_card_subscription",user_id:payQ.data?.userId},
        onSuccess:(transaction:any)=>{
          const reference=String(transaction?.reference||"");
          if(!reference){toast.error("Paystack did not return a payment reference. Contact support before trying again.");return;}
          toast.success("Payment received. Verifying your $2.00 USD payment…");
          void verifyCardPayment.mutateAsync({reference}).then(async result=>{
            if(result.status==="success"&&result.accessGranted){toast.success("Payment verified. Your 30-day chat access is active.");await payQ.refetch();}
            else if(result.status==="pending")toast.info("Payment is still processing. Refresh access status shortly.");
            else toast.error("Payment could not be verified. Contact support with your Paystack reference.");
          }).catch(error=>toast.error(error instanceof Error?error.message:"Payment verification failed."));
        },
        onCancel:()=>toast.info("Payment was cancelled. No chat access was added."),
        onError:(error:any)=>toast.error(error?.message||"Paystack could not complete checkout.")
      });
    }catch(error){
      toast.error(error instanceof Error?error.message:"Could not start Paystack checkout.");
    }
  };
  const startMobileMoneyPayment=async()=>{
    if(initializeMobileMoneyPayment.isPending)return;
    try{
      const charge=await initializeMobileMoneyPayment.mutateAsync({phone:mobileMoneyPhone,provider:mobileMoneyProvider});
      setMobilePayment({reference:charge.reference,status:"waiting",message:charge.displayText||"Approve the payment request on your phone.",startedAt:Date.now()});
    }catch(error){
      toast.error(error instanceof Error?error.message:"Could not send the mobile money prompt.");
    }
  };
  useEffect(()=>{
    if(!mobilePayment||mobilePayment.status!=="waiting")return;
    let checking=false;
    const check=async()=>{
      if(checking)return;
      checking=true;
      try{
        const result=await verifyMobileMoneyPayment.mutateAsync({reference:mobilePayment.reference});
        if(result.status==="success"){
          setMobilePayment(current=>current?{...current,status:"success",message:"Payment confirmed. Your dating chat access is now active."}:current);
          await payQ.refetch();
        }else if(result.status==="failed"){
          setMobilePayment(current=>current?{...current,status:"failed",message:result.message||"The payment was not completed. You can try again."}:current);
        }else if(Date.now()-mobilePayment.startedAt>=180000){
          setMobilePayment(current=>current?{...current,status:"expired",message:"We have not received confirmation yet. Check your M-PESA messages before trying again; do not pay twice."}:current);
        }
      }catch(error){
        if(Date.now()-mobilePayment.startedAt>=180000){
          setMobilePayment(current=>current?{...current,status:"expired",message:"We could not confirm the payment yet. Check your M-PESA messages and refresh your access status before paying again."}:current);
        }
      }finally{checking=false;}
    };
    void check();
    const timer=window.setInterval(()=>void check(),5000);
    return()=>window.clearInterval(timer);
  },[mobilePayment,verifyMobileMoneyPayment.mutateAsync,payQ.refetch]);
  const matches=matchesQ.data||[];
  const filteredPeople=useMemo(()=>(discoverQ.data||[]).filter(person=>(genderFilter==="all"||person.gender===genderFilter)&&(intentionFilter==="all"||person.intention===intentionFilter)&&(distanceFilter==="all"||person.distanceKm==null||(distanceUnit==="mi"?person.distanceKm/1.60934:person.distanceKm)<=Number(distanceFilter))),[discoverQ.data,genderFilter,intentionFilter,distanceFilter]);
  const activeMessages=useMemo(()=>messagesQ.data||[],[messagesQ.data]);
  const scrollToDatingMessage=(id:number)=>document.getElementById("dating-message-"+id)?.scrollIntoView({behavior:"smooth",block:"center"});
  const chooseDatingReply=(item:any)=>setReplyTo({id:item.id,senderName:item.senderId===payQ.data?.userId?"You":selectedMatch?.name||"Match",preview:datingMessagePreview(item)});
  useEffect(()=>{setReplyTo(null);},[selectedMatch?.id]);
  const requestLocation=()=>{if(!navigator.geolocation){toast.error("Location is not available in this browser.");return;}setLocationTracking(true);toast.info("Allow location access to keep your approximate distance up to date.");};
  useEffect(()=>{
    if(!locationTracking||!navigator.geolocation)return;
    const watchId=navigator.geolocation.watchPosition(position=>{
      const next={latitude:position.coords.latitude,longitude:position.coords.longitude};
      const previous=lastLocationSave.current;
      const radians=(n:number)=>n*Math.PI/180;
      const distance=previous?6371*2*Math.asin(Math.sqrt(Math.sin(radians(next.latitude-previous.latitude)/2)**2+Math.cos(radians(previous.latitude))*Math.cos(radians(next.latitude))*Math.sin(radians(next.longitude-previous.longitude)/2)**2)):Infinity;
      if(distance>=0.5){
        setLocation(next);
        lastLocationSave.current=next;
        updateLocation.mutate(next);
        void discoverQ.refetch();
      }
    },()=>{setLocationTracking(false);toast.error("Location permission was not granted. Your saved area will remain in use.");},{enableHighAccuracy:false,maximumAge:60000,timeout:15000});
    return()=>navigator.geolocation.clearWatch(watchId);
  },[locationTracking]); 
  useEffect(()=>{const timer=window.setInterval(()=>setClockNow(Date.now()),1000);return()=>window.clearInterval(timer);},[]);
  const subscriptionExpiry=payQ.data?.expiresAt?new Date(payQ.data.expiresAt).getTime():0;
  const remainingMs=Math.max(0,subscriptionExpiry-clockNow);
  const remainingDays=Math.floor(remainingMs/86400000);
  const remainingHours=Math.floor((remainingMs%86400000)/3600000);
  const remainingMinutes=Math.floor((remainingMs%3600000)/60000);
  const remainingSeconds=Math.floor((remainingMs%60000)/1000);
  const subscriptionCountdown=remainingMs>0?`${remainingDays}d ${remainingHours}h ${remainingMinutes}m ${remainingSeconds}s`:"Expired";
  const addPhotos=async(files:FileList|null)=>{
    if(!files?.length)return;
    const chosen=Array.from(files).slice(0,Math.max(0,5-photoUrls.length));
    if(!chosen.length){toast.error("You can add up to five photos.");return;}
    if(chosen.length<files.length)toast.info("Only the first available photo slots were selected.");
    const valid=chosen.filter(file=>["image/jpeg","image/png","image/webp"].includes(file.type)&&file.size<=12*1024*1024);
    chosen.filter(file=>!valid.includes(file)).forEach(file=>toast.error(file.name+": choose JPG, PNG or WebP under 12 MB."));
    if(!valid.length)return;
    const previews=valid.map(file=>URL.createObjectURL(file));
    setPhotoUrls(current=>[...current,...previews].slice(0,5));
    setSavingPhotos(true);setPhotoProgress({done:0,total:valid.length});
    await Promise.all(valid.map(async(file,index)=>{
      try{
        const uploaded=await upload.mutateAsync({dataUrl:await preparePhoto(file)});
        if(!uploaded.url)throw new Error("Storage did not return a photo URL.");
        setPhotoUrls(current=>current.map(url=>url===previews[index]?uploaded.url:url));
      }catch(error){
        setPhotoUrls(current=>current.filter(url=>url!==previews[index]));
        URL.revokeObjectURL(previews[index]);
        toast.error(file.name+": "+(error instanceof Error?error.message:"Upload failed."));
      }finally{setPhotoProgress(current=>({...current,done:current.done+1}));}
    }));
    setSavingPhotos(false);
  };
  const startProfile=()=>{if(myProfile){setDateOfBirth(myProfile.dateOfBirth);setGender(myProfile.gender as any);setInterestedIn(myProfile.interestedIn);setIntention(myProfile.intention as any);setBio(myProfile.bio);setCityLabel(myProfile.cityLabel);setEducation(myProfile.education||"");setWork(myProfile.work||"");setPets((myProfile.pets||"no_preference") as typeof pets);setLoveLanguage((myProfile.loveLanguage||"") as typeof loveLanguage);setDistanceUnit((myProfile.distanceUnit||"km") as "km"|"mi");setMaxDistance(String(myProfile.maxDistance??50));setPhotoUrls(myProfile.photoUrls);}setTab("profile");};
  const initialProfileOpened=useRef(false);
  useEffect(()=>{if(initialTab==="profile"&&profileQ.isSuccess&&!initialProfileOpened.current){initialProfileOpened.current=true;startProfile();}},[initialTab,profileQ.isSuccess,profileQ.data]);
  const submitProfile=(e:React.FormEvent)=>{e.preventDefault();if(!dateOfBirth||dateOfBirth>maxBirthDate){toast.error("Dating is only for people aged 18 and over.");return;}if(!interestedIn.length){toast.error("Choose at least one gender you are interested in.");return;}saveProfile.mutate({dateOfBirth,gender,interestedIn:interestedIn as any,intention,bio,cityLabel,photoUrls:photoUrls.filter(url=>url.startsWith("/chat-media/")),latitude:location?.latitude??null,longitude:location?.longitude??null,education,work,pets,loveLanguage,distanceUnit,maxDistance:Number(maxDistance),confirmAdult:true});};
  const chooseTab=(next:DatingTab)=>{setTab(next);setSelectedMatch(null);};
  return <div className="dating-root">
    <header className="dating-header"><div><span className="dating-eyebrow"><Sparkles size={13}/> TRENDING NOW · DATING</span><h1>Meet someone new.</h1><p>Discover adults nearby, make mutual matches and chat privately.</p></div><button className="dating-profile-button dating-profile-icon-only" onClick={startProfile} aria-label={myProfile?"Edit profile":"Create profile"} title={myProfile?"Edit profile":"Create profile"}><UserRound size={19}/></button></header>
    <nav className="dating-tabs"><button className={tab==="discover"?"active":""} onClick={()=>chooseTab("discover")}><Heart size={16}/> Discover</button><button className={tab==="matches"?"active":""} onClick={()=>chooseTab("matches")}><MessageCircle size={16}/> Matches <small>{matches.length}</small></button><button className={tab==="profile"?"active":""} onClick={startProfile}><UserRound size={16}/> My profile</button></nav>
    {tab==="profile"&&<form className="dating-panel dating-profile-form" onSubmit={submitProfile}>
      <div className="dating-panel-heading"><div><h2>Your dating profile</h2><p>Only adults 18+ can join. Your date of birth is used to check eligibility and is not shown publicly.</p></div><ShieldCheck size={22}/></div>
      <label>Date of birth<input type="date" max={maxBirthDate} value={dateOfBirth} onChange={e=>setDateOfBirth(e.target.value)} required/></label>
      <div className="dating-form-grid"><label>Gender<select value={gender} onChange={e=>setGender(e.target.value as any)}>{genders.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label><label>What are you looking for?<select value={intention} onChange={e=>setIntention(e.target.value as any)}>{intentions.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label></div>
      <fieldset><legend>Interested in</legend><div className="dating-checks">{genders.map(([v,l])=><label key={v}><input type="checkbox" checked={interestedIn.includes(v)} onChange={e=>setInterestedIn(old=>e.target.checked?[...old,v]:old.filter(x=>x!==v))}/>{l}</label>)}</div></fieldset>
      <label>About you<textarea rows={4} maxLength={600} value={bio} onChange={e=>setBio(e.target.value)} placeholder="A little about yourself and what makes you smile…"/></label>
      <label>City or area<input maxLength={100} value={cityLabel} onChange={e=>setCityLabel(e.target.value)} placeholder="e.g. Westlands, Nairobi"/></label>
      <div className="dating-form-grid"><label>Education<select value={education} onChange={e=>setEducation(e.target.value)}><option value="">Prefer not to say</option><option>Secondary school</option><option>College</option><option>University</option><option>Postgraduate</option><option>Trade / vocational</option><option>Other</option></select></label><label>Work<input maxLength={100} value={work} onChange={e=>setWork(e.target.value)} placeholder="Your role or profession"/></label></div>
      <div className="dating-form-grid"><label>Pets<select value={pets} onChange={e=>setPets(e.target.value as typeof pets)}><option value="no_preference">No preference</option><option value="have_pets">I have pets</option><option value="love_pets">I love pets</option><option value="no_pets">I don’t have pets</option><option value="allergic">Allergic to pets</option></select></label><label>Love language<select value={loveLanguage} onChange={e=>setLoveLanguage(e.target.value as typeof loveLanguage)}><option value="">Prefer not to say</option><option value="words">Words of affirmation</option><option value="quality_time">Quality time</option><option value="gifts">Receiving gifts</option><option value="acts">Acts of service</option><option value="touch">Physical touch</option></select></label></div>
      <section className="dating-distance-preference"><h3>Preferred distance</h3><p>Choose how far away you would like to meet people.</p><div className="dating-form-grid"><label>Distance unit<select value={distanceUnit} onChange={e=>setDistanceUnit(e.target.value as "km"|"mi")}><option value="km">Kilometres (km)</option><option value="mi">Miles (mi)</option></select></label><label>Maximum distance<select value={maxDistance} onChange={e=>setMaxDistance(e.target.value)}><option value="1">Less than 1 {distanceUnit}</option><option value="5">Up to 5 {distanceUnit}</option><option value="10">Up to 10 {distanceUnit}</option><option value="25">Up to 25 {distanceUnit}</option><option value="50">Up to 50 {distanceUnit}</option><option value="100">Up to 100 {distanceUnit}</option><option value="250">Up to 250 {distanceUnit}</option><option value="99999">Any distance</option></select></label></div></section><section className="dating-discovery-preferences"><div><h3>Discovery preferences</h3><p>Choose who appears in your Discover results. These controls are kept with your profile settings.</p></div><div className="dating-form-grid"><label>Gender<select value={genderFilter} onChange={e=>setGenderFilter(e.target.value)}><option value="all">Everyone</option>{genders.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label><label>Looking for<select value={intentionFilter} onChange={e=>setIntentionFilter(e.target.value)}><option value="all">Any intention</option>{intentions.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label><label>Discovery distance<select value={distanceFilter} onChange={e=>setDistanceFilter(e.target.value)}><option value="all">Any distance</option><option value="1">Under 1 {distanceUnit}</option><option value="5">Within 5 {distanceUnit}</option><option value="10">Within 10 {distanceUnit}</option><option value="25">Within 25 {distanceUnit}</option><option value="50">Within 50 {distanceUnit}</option><option value="100">Within 100 {distanceUnit}</option></select></label></div><button type="button" className="dating-location-button" onClick={requestLocation}><MapPin size={15}/> Show approximate distance</button></section>
      <div className="dating-photo-section"><div><b>Profile photos</b><small>Up to 5 photos · JPG, PNG or WebP · 5 MB each</small></div><label className="dating-upload"><Upload size={16}/> Add photos<input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden disabled={savingPhotos||photoUrls.length>=5} onChange={e=>void addPhotos(e.target.files)}/></label></div>
      <div className="dating-photo-grid">{photoUrls.map((url,i)=><div key={url} className={url.startsWith("blob:")?"is-uploading":""}><img src={url} alt={"Profile photo "+(i+1)}/>{url.startsWith("blob:")&&<span className="dating-photo-uploading">Uploading…</span>}<button type="button" onClick={()=>{if(url.startsWith("blob:"))URL.revokeObjectURL(url);setPhotoUrls(old=>old.filter(x=>x!==url));}} aria-label="Remove photo"><X size={14}/></button></div>)}</div>{savingPhotos&&<div className="dating-upload-progress" role="status">Saving photos securely… {photoProgress.done}/{photoProgress.total}</div>}
      <div className="dating-location-status"><button type="button" className="dating-location-button" onClick={requestLocation}><MapPin size={16}/>{locationTracking?"Location tracking enabled":location?"Refresh approximate location":"Enable live location updates"}</button><small className="dating-privacy-note">With your permission, your approximate distance refreshes as you move while Trending Now is open. Exact coordinates are private and never shown to other members. You can turn tracking off at any time.</small>{locationTracking&&<button type="button" className="dating-location-stop" onClick={()=>setLocationTracking(false)}>Pause location updates</button>}</div>
      <section className="dating-subscription-status" aria-live="polite"><div><b>Chat Premium</b><small>{active?"Your match chats are unlocked":"Subscribe to unlock one-to-one match chats"}</small></div><strong className={active?"is-active":"is-inactive"}>{active?"ACTIVE":"INACTIVE"}</strong>{subscriptionExpiry>0&&<p>{active?"Time remaining: ":"Subscription "}<b>{subscriptionCountdown}</b><br/><small>Access ends {new Date(subscriptionExpiry).toLocaleString()}</small></p>}</section>

      <section className="dating-verification-card" aria-live="polite">
        <div className="dating-verification-heading"><div><span className="dating-verification-symbol"><VerifiedBadge size={26}/></span><div><b>Get Top Rank by Being Verified</b><small>A one-time KSh 100 lifetime feature. Approved profiles receive a blue verified badge and priority placement in Discover.</small></div></div><strong>KSh 100</strong></div>
        {verificationQ.data?.isVerified?<p className="dating-verification-status approved"><VerifiedBadge size={17}/> Your profile is verified for life.</p>:verificationQ.data?.status==="pending"?<p className="dating-verification-status pending">Payment verified. Your application is waiting for admin review.</p>:<> {verificationQ.data?.status==="rejected"&&<p className="dating-verification-status rejected">Your previous application was not approved. You may submit a new application after updating your profile.</p>}
          <div className="dating-verification-actions"><button type="button" className="dating-primary" onClick={startVerificationCardPayment} disabled={verifyLifetimeVerification.isPending}>Pay by card – KSh 100</button></div>
          <div className="dating-verification-mobile"><label>Mobile-money number<input value={verificationPhone} onChange={e=>setVerificationPhone(e.target.value)} placeholder="0712345678" inputMode="tel"/></label><label>Provider<select value={verificationProvider} onChange={e=>setVerificationProvider(e.target.value as "mpesa"|"atl")}><option value="mpesa">M-PESA</option><option value="atl">Airtel Money</option></select></label><button type="button" className="dating-secondary" onClick={()=>void startVerificationMobileMoney()} disabled={initializeVerificationMobileMoney.isPending||!verificationPhone.trim()||!!verificationPayment}>{verificationPayment?"Waiting for payment…":initializeVerificationMobileMoney.isPending?"Sending prompt…":"Pay by mobile money"}</button></div>
          <small className="dating-verification-note">Your payment is verified by Paystack. The badge is only activated after an administrator reviews your profile. No recurring fee.</small>
        </>}
      </section>
      <label className="dating-adult-confirm"><input type="checkbox" required/> I confirm I am 18 or older and agree to use this feature respectfully.</label>
      <button className="dating-primary" type="submit" disabled={saveProfile.isPending||savingPhotos}>{saveProfile.isPending?"Saving profile…":"Save dating profile"}</button>
    </form>}
    {tab==="discover"&&(profileQ.isLoading?<div className="dating-empty" role="status">Checking your dating profile…</div>:profileQ.isError?<div className="dating-empty"><h2>Could not check your dating profile</h2><p>{profileQ.error.message||"Please try again to load your saved profile."}</p><button className="dating-secondary" onClick={()=>void profileQ.refetch()}>Try again</button></div>:!myProfile?<div className="dating-empty"><Heart size={30}/><h2>Set up your dating profile</h2><p>Create a profile before discovering other members.</p><button className="dating-primary" onClick={startProfile}>Create my profile</button></div>:<><div className="dating-discover-tools"><span><b>{filteredPeople.length}</b> {filteredPeople.length===1?"profile":"profiles"} to explore</span><button type="button" className="dating-preferences-shortcut" onClick={()=>setTab("profile")}><UserRound size={15}/> Discovery preferences</button><button onClick={requestLocation}><MapPin size={15}/> {location?"Update distance":"Show approximate distance"}</button></div><div className="dating-card-grid" aria-label="Swipe through member profiles">{filteredPeople.map(person=><DatingPersonCard key={person.userId} person={person} liking={like.isPending} onLike={()=>like.mutate({userId:person.userId})} onReport={()=>{const reason=prompt("Why are you reporting this profile? Enter: underage, harassment, fake_profile, nonconsensual or other.");if(reason&&["underage","harassment","fake_profile","nonconsensual","other"].includes(reason))report.mutate({userId:person.userId,reason:reason as any,details:""});else if(reason)toast.error("Choose one of the listed report reasons.");}} onBlock={()=>{if(confirm("Block this member? They will no longer appear in your dating discovery or matches."))block.mutate({userId:person.userId});}}/>)}</div>{discoverQ.isLoading&&<div className="dating-empty">Loading profiles…</div>}{discoverQ.isError&&<div className="dating-empty"><h2>Profiles could not load</h2><p>{discoverQ.error.message||"Please refresh and try again."}</p><button className="dating-secondary" onClick={()=>void discoverQ.refetch()}>Try again</button></div>}{!discoverQ.isLoading&&!discoverQ.isError&&filteredPeople.length===0&&(discoverQ.data||[]).length>0&&<div className="dating-empty"><Heart size={28}/><h2>No profiles match these filters</h2><p>Try showing everyone or choosing another intention.</p><button className="dating-secondary" onClick={()=>{setGenderFilter("all");setIntentionFilter("all");setDistanceFilter("all");}}>Clear filters</button></div>}{!discoverQ.isLoading&&!discoverQ.isError&&(discoverQ.data||[]).length===0&&<div className="dating-empty"><Heart size={28}/><h2>No approved profiles are available yet</h2><p>New profiles will appear here as soon as they are active and approved.</p><button className="dating-secondary" onClick={()=>void discoverQ.refetch()}>Refresh profiles</button></div>}</>)}
    {mobilePayment&&<div className="dating-payment-overlay" role="presentation"><section className="dating-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="dating-payment-title">
      <button className="dating-payment-close" type="button" onClick={()=>{if(mobilePayment.status!=="waiting")setMobilePayment(null);}} aria-label="Close payment status" disabled={mobilePayment.status==="waiting"}><X size={19}/></button>
      <div className={"dating-payment-mark "+mobilePayment.status}>{mobilePayment.status==="success"?<ShieldCheck size={30}/>:mobilePayment.status==="failed"||mobilePayment.status==="expired"?<X size={30}/>:<span className="dating-payment-spinner"/>}</div>
      <h2 id="dating-payment-title">{mobilePayment.status==="success"?"Payment successful":mobilePayment.status==="failed"?"Payment not completed":mobilePayment.status==="expired"?"Still waiting for confirmation":"Check your phone"}</h2>
      <p>{mobilePayment.status==="waiting"?"A "+(mobileMoneyProvider==="mpesa"?"Safaricom M-PESA":"Airtel Money")+" payment request has been sent to "+mobileMoneyPhone+". Enter your wallet PIN securely on your phone to approve KES 190.":mobilePayment.message}</p>
      {mobilePayment.status==="waiting"&&<div className="dating-payment-steps"><b>What to do next</b><span>1. Keep your phone nearby.</span><span>2. Open the payment prompt from {mobileMoneyProvider==="mpesa"?"Safaricom":"Airtel"}.</span><span>3. Confirm KES 190 and enter your PIN on your phone.</span><small>{mobilePayment.message} · Waiting for secure confirmation…</small></div>}
      {mobilePayment.status==="success"?<button className="dating-primary" type="button" onClick={()=>setMobilePayment(null)}>Continue to chats</button>:mobilePayment.status==="waiting"?<button className="dating-secondary" type="button" disabled={verifyMobileMoneyPayment.isPending} onClick={()=>void verifyMobileMoneyPayment.mutateAsync({reference:mobilePayment.reference}).then(result=>{if(result.status==="success"){setMobilePayment(current=>current?{...current,status:"success",message:"Payment confirmed. Your dating chat access is now active."}:current);void payQ.refetch();}else if(result.status==="failed")setMobilePayment(current=>current?{...current,status:"failed",message:result.message||"Payment was not completed."}:current);}).catch(error=>toast.error(error instanceof Error?error.message:"Could not check payment status."))}><RefreshCw size={15}/> Check payment status</button>:<><button className="dating-primary" type="button" onClick={()=>setMobilePayment(null)}>Close</button><button className="dating-secondary" type="button" onClick={()=>void payQ.refetch()}>Refresh access status</button></>}
    </section></div>}
    {tab==="matches"&&<><section className="dating-subscription-status dating-subscription-inline" aria-live="polite"><div><b>Chat Premium</b><small>{active?"Your match chats are unlocked":"Renew to unlock your match chats"}</small></div><strong className={active?"is-active":"is-inactive"}>{active?"ACTIVE":"INACTIVE"}</strong>{subscriptionExpiry>0&&<p>{active?"Time remaining: ":"Subscription "}<b>{subscriptionCountdown}</b><br/><small>Access ends {new Date(subscriptionExpiry).toLocaleString()}</small></p>}</section><div className="dating-matches-layout"><div className="dating-match-list">{matches.length===0?<div className="dating-empty"><Heart size={28}/><h2>Your matches will appear here</h2><p>Like someone. If they like you back, it becomes a match.</p></div>:matches.map(m=><button className={"dating-match-row "+(selectedMatch?.id===m.id?"selected":"")} key={m.id} onClick={()=>setSelectedMatch(m)}><img src={m.photoUrls?.[0]||m.avatarUrl||"/channel-avatar.png"} alt=""/><span><b>{m.name}{m.isVerified&&<VerifiedBadge className="dating-verified-icon" title="Verified by Trending Now"/>}</b><small>{m.intention?.replaceAll("_"," ")||"Mutual match"}</small></span><Heart size={15}/></button>)}</div><section className="dating-match-chat">{!selectedMatch?<div className="dating-match-placeholder"><span><MessageCircle size={25}/></span><h2>Choose a match</h2><p>Select someone from your matches to open a private conversation.</p></div>:!active?<div className="dating-paywall"><Lock size={30}/><h2>Unlock your match chats</h2><p>Unlock match chats for 30 days: $2.00 USD by card or KES 190 by M-PESA/Airtel Money. Payments are verified securely by our server.</p><div className="dating-payment-method"><b>Pay by card</b><button className="dating-primary" type="button" onClick={()=>void startPaystackCheckout()} disabled={!payQ.data?.publicKey||verifyCardPayment.isPending}>{"Continue with card · $2.00 USD / 30 days"}</button><small>International card checkout. Use the same email as your Trending Now account. One-time payment; access lasts 30 days.</small></div><div className="dating-payment-divider"><span>OR PAY FROM YOUR PHONE</span></div><div className="dating-payment-method"><b>Kenya mobile money · KES 190</b><label>Mobile money provider<select value={mobileMoneyProvider} onChange={e=>setMobileMoneyProvider(e.target.value as "mpesa"|"atl")}><option value="mpesa">Safaricom M-PESA</option><option value="atl">Airtel Money Kenya</option></select></label><label>Phone number<input type="tel" inputMode="tel" autoComplete="tel" placeholder="07XX XXX XXX or +2547XX XXX XXX" value={mobileMoneyPhone} onChange={e=>setMobileMoneyPhone(e.target.value)} /></label><button className="dating-primary dating-mobile-money-button" type="button" onClick={()=>void startMobileMoneyPayment()} disabled={initializeMobileMoneyPayment.isPending||!mobileMoneyPhone.trim()}>{initializeMobileMoneyPayment.isPending?"Sending payment prompt…":"Send payment push · KES 190"}</button><small>Approve the payment request securely on your phone.</small></div></div>:<><header className="dating-chat-header"><img src={selectedMatch.photoUrls?.[0]||selectedMatch.avatarUrl||"/channel-avatar.png"} alt=""/><div><b>{selectedMatch.name}{selectedMatch.isVerified&&<VerifiedBadge className="dating-verified-icon" title="Verified by Trending Now"/>}</b><small>Mutual match</small></div><button onClick={()=>{if(confirm("Block this member and close the match?"))block.mutate({userId:selectedMatch.userId});}} title="Block member"><ShieldAlert size={16}/></button></header><div className="dating-chat-messages">{activeMessages.map(m=>{const parsed=parseDatingMessage(String(m.content||""));return <div id={"dating-message-"+m.id} className={(m.senderId===payQ.data?.userId?"mine":"theirs")+" dating-chat-message"} key={m.id}>{parsed.replyTo&&<button type="button" className="dating-reply-quote" onClick={()=>scrollToDatingMessage(parsed.replyTo!.id)}><b>↪ {parsed.replyTo.senderName}</b><span>{parsed.replyTo.preview}</span></button>}{m.imageUrl?<a className="dating-chat-image-link" href={m.imageUrl} target="_blank" rel="noreferrer"><img className="dating-chat-image" src={m.imageUrl} alt="Photo shared in dating chat" loading="lazy"/></a>:parsed.text}<small>{new Date(m.createdAt).toLocaleString()}</small><button type="button" className="dating-message-reply" onClick={()=>chooseDatingReply(m)} aria-label="Reply to message"><Reply size={13}/> Reply</button></div>;})}</div><form className="dating-chat-compose" onSubmit={e=>{e.preventDefault();if(message.trim()){const content=replyTo?DATING_REPLY_PREFIX+JSON.stringify({text:message.trim(),replyTo}):message.trim();send.mutate({matchId:selectedMatch.id,content});}}}>{replyTo&&<div className="dating-reply-compose"><div><b>Replying to {replyTo.senderName}</b><span>{replyTo.preview}</span></div><button type="button" onClick={()=>setReplyTo(null)} aria-label="Cancel reply"><X size={16}/></button></div>}<label className="dating-chat-image-button" title="Send a photo"><ImagePlus size={18}/><input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={uploadingChatImage||sendImage.isPending} onChange={e=>{const file=e.target.files?.[0];void uploadChatImage(file);e.currentTarget.value="";}}/></label><input value={message} onChange={e=>setMessage(e.target.value)} maxLength={4000} placeholder={replyTo?"Write your reply…":"Write a message…"}/><button type="submit" disabled={!message.trim()||send.isPending}><MessageCircle size={16}/></button></form>{uploadingChatImage&&<div className="dating-chat-upload-status">Sending photo securely…</div>}</>}</section></div></>}
  </div>;
}
