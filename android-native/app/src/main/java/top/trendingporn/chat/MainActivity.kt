package top.trendingporn.chat

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.util.Base64
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.Image
import androidx.compose.ui.res.painterResource
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChatBubble
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.security.SecureRandom

private val Ink = Color(0xFF101B1D)
private val Teal = Color(0xFF19B7A2)
private val Canvas = Color(0xFFF5F7F7)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = android.graphics.Color.rgb(245, 247, 247)
        window.navigationBarColor = android.graphics.Color.rgb(245, 247, 247)
        window.decorView.systemUiVisibility = android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        setContent { TrendingNowApp(SupabaseAuth(this)) }
    }
}

@Composable
private fun TrendingNowApp(auth: SupabaseAuth) {
    var signedIn by remember { mutableStateOf(auth.hasSession()) }
    MaterialTheme(colorScheme = lightColorScheme(primary = Teal, onPrimary = Color.White, background = Canvas, surface = Color.White, onSurface = Ink, onBackground = Ink)) {
        Surface(Modifier.fillMaxSize(), color = Canvas) {
            if (!signedIn) NativeSignInScreen(auth) { signedIn = true }
            else NativeCommunityApp(auth) { auth.signOut(); signedIn = false }
        }
    }
}

@Composable
private fun NativeSignInScreen(auth: SupabaseAuth, onSignedIn: () -> Unit) {
    var mode by remember { mutableStateOf("login") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf("") }
    var captchaToken by remember { mutableStateOf("") }
    var message by remember { mutableStateOf("Complete the security check to continue.") }
    var busy by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    Column(Modifier.fillMaxSize().background(Canvas).padding(horizontal = 25.dp, vertical = 20.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        Image(painter = painterResource(id = R.mipmap.ic_launcher), contentDescription = "Trending Now logo", modifier = Modifier.size(84.dp))
        Spacer(Modifier.height(20.dp))
        Text(when(mode) { "signup" -> "Create account"; "forgot" -> "Reset password"; else -> "Welcome back" }, fontSize = 29.sp, fontWeight = FontWeight.Bold, color = Ink)
        Spacer(Modifier.height(7.dp))
        Text(when(mode) { "signup" -> "Join your Trending Now community"; "forgot" -> "We'll email you a secure reset link"; else -> "Sign in to continue to your community" }, color = Color(0xFF657174))
        Spacer(Modifier.height(24.dp))
        OutlinedTextField(value=email,onValueChange={email=it},modifier=Modifier.fillMaxWidth(),label={Text("Email address")},singleLine=true,keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Email),shape=RoundedCornerShape(14.dp))
        if (mode != "forgot") {
            Spacer(Modifier.height(11.dp))
            OutlinedTextField(value=password,onValueChange={password=it},modifier=Modifier.fillMaxWidth(),label={Text("Password")},singleLine=true,visualTransformation=PasswordVisualTransformation(),shape=RoundedCornerShape(14.dp))
        }
        if (mode == "signup") {
            Spacer(Modifier.height(11.dp))
            OutlinedTextField(value=confirm,onValueChange={confirm=it},modifier=Modifier.fillMaxWidth(),label={Text("Confirm password")},singleLine=true,visualTransformation=PasswordVisualTransformation(),shape=RoundedCornerShape(14.dp))
        }
        Spacer(Modifier.height(12.dp))
        Text("Security check",modifier=Modifier.align(Alignment.Start),fontWeight=FontWeight.SemiBold,color=Ink)
        TurnstileView(onToken={captchaToken=it})
        Spacer(Modifier.height(14.dp))
        Button(onClick={
            scope.launch {
                busy=true; message="Please wait…"
                try {
                    when(mode) {
                        "signup" -> {
                            if(password != confirm) throw IllegalStateException("Your passwords do not match.")
                            val created=auth.signUp(email.trim(),password,captchaToken)
                            if(!created) { message="Check your email to confirm your account, then sign in."; mode="login" }
                            else onSignedIn()
                        }
                        "forgot" -> { auth.requestPasswordReset(email.trim(),captchaToken); message="If the account exists, a password reset email has been sent." }
                        else -> { auth.signIn(email.trim(),password,captchaToken); onSignedIn() }
                    }
                } catch(e:Exception) { message=e.message ?: "Something went wrong. Please try again." }
                finally { busy=false }
            }
        },enabled=!busy && email.isNotBlank() && captchaToken.isNotBlank() && (mode=="forgot" || password.isNotBlank()),modifier=Modifier.fillMaxWidth().height(54.dp),shape=RoundedCornerShape(15.dp)) {
            if(busy) CircularProgressIndicator(Modifier.size(20.dp),color=Color.White,strokeWidth=2.dp)
            else Text(if(mode=="signup") "Create account" else if(mode=="forgot") "Send reset link" else "Sign in",fontWeight=FontWeight.Bold)
        }
        if(mode=="login" || mode=="signup") {
            Spacer(Modifier.height(8.dp))
            OutlinedButton(onClick={
                scope.launch {
                    busy=true
                    try { signInGoogle(context,auth); onSignedIn() }
                    catch(e:Exception) { message=e.message ?: "Google sign-in failed." }
                    finally { busy=false }
                }
            },enabled=!busy,modifier=Modifier.fillMaxWidth().height(52.dp),shape=RoundedCornerShape(15.dp)) { Text("Continue with Google",color=Ink) }
        }
        Spacer(Modifier.height(6.dp))
        when(mode) {
            "login" -> Row(verticalAlignment=Alignment.CenterVertically) {
                TextButton(onClick={mode="forgot";captchaToken="";message="Complete the security check to request a reset."}) { Text("Forgot password?") }
                Text("·",color=Color.Gray)
                TextButton(onClick={mode="signup";captchaToken="";message="Complete the security check to create an account."}) { Text("Create account") }
            }
            else -> TextButton(onClick={mode="login";captchaToken="";message="Complete the security check to sign in."}) { Text("Back to sign in") }
        }
        Spacer(Modifier.height(8.dp))
        Text(message,color=Color(0xFF657174),fontSize=12.sp)
    }
}

private suspend fun signInGoogle(context: android.content.Context, auth: SupabaseAuth) {
    val clientId=auth.googleClientId()
    val nonceBytes=ByteArray(32).also { SecureRandom().nextBytes(it) }
    val rawNonce=Base64.encodeToString(nonceBytes,Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    val hashedNonce=MessageDigest.getInstance("SHA-256").digest(rawNonce.toByteArray()).joinToString("") { "%02x".format(it) }
    val option=GetGoogleIdOption.Builder().setFilterByAuthorizedAccounts(false).setServerClientId(clientId).setAutoSelectEnabled(false).setNonce(hashedNonce).build()
    val request=GetCredentialRequest.Builder().addCredentialOption(option).build()
    val result=CredentialManager.create(context).getCredential(context,request)
    val credential=result.credential
    if(credential is CustomCredential && credential.type==GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
        auth.signInWithGoogle(GoogleIdTokenCredential.createFrom(credential.data).idToken,rawNonce)
    } else throw IllegalStateException("Google did not return a supported sign-in credential.")
}

@Composable
private fun TurnstileView(onToken:(String)->Unit) {
    AndroidView(modifier=Modifier.fillMaxWidth().height(86.dp),factory={context->
        WebView(context).apply {
            settings.javaScriptEnabled=true;settings.domStorageEnabled=true;webChromeClient=WebChromeClient()
            addJavascriptInterface(object { @JavascriptInterface fun token(value:String) { Handler(Looper.getMainLooper()).post { onToken(value) } } },"NativeCaptcha")
            loadDataWithBaseURL("https://chat.trendingporn.top", """
                <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
                <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script></head>
                <body style="margin:0;background:#f5f7f7;font-family:Arial"><div id="captcha"></div><script>
                async function init(){try{const r=await fetch('/api/auth/captcha/config',{cache:'no-store'});const c=await r.json();if(!c.siteKey)throw new Error();
                const wait=setInterval(()=>{if(window.turnstile){clearInterval(wait);turnstile.render('#captcha',{sitekey:c.siteKey,theme:'light',callback:t=>NativeCaptcha.token(t),'expired-callback':()=>NativeCaptcha.token(''),'error-callback':()=>NativeCaptcha.token('')});}},100);
                setTimeout(()=>clearInterval(wait),15000);}catch(e){document.body.innerText='Security check unavailable. Please retry.';}}init();</script></body></html>
            """.trimIndent(),"text/html","UTF-8",null)
        }
    },update={})
}

@Composable
private fun NativeCommunityApp(auth:SupabaseAuth,onSignOut:()->Unit) {
    val api=remember { TrendingApi(auth) }
    var tab by remember { mutableIntStateOf(0) }
    var refreshKey by remember { mutableIntStateOf(0) }
    var friend by remember { mutableStateOf<JSONObject?>(null) }
    var channel by remember { mutableStateOf<JSONObject?>(null) }
    Scaffold(containerColor=Canvas,topBar={
        TopBar(title=friend?.optString("name") ?: channel?.optString("name") ?: listOf("Your community","Chats","Groups","Discover","Your profile")[tab],onRefresh={refreshKey++},onSignOut=onSignOut)
    },bottomBar={
        NavigationBar(containerColor=Color.White) {
            val labels=listOf("Home","Chats","Groups","Discover","Profile")
            val icons=listOf(Icons.Default.Home,Icons.Default.ChatBubble,Icons.Default.Groups,Icons.Default.Search,Icons.Default.Person)
            labels.forEachIndexed { i,label -> NavigationBarItem(selected=tab==i,onClick={friend=null;channel=null;tab=i},icon={Icon(icons[i],contentDescription=label)},label={Text(label)}) }
        }
    }) { padding ->
        when {
            friend!=null -> DirectChatScreen(api,friend!!,Modifier.padding(padding),{friend=null},refreshKey)
            channel!=null -> ChannelChatScreen(api,channel!!,Modifier.padding(padding),{channel=null},refreshKey)
            tab==0 -> HomeFeedScreen(api,Modifier.padding(padding),refreshKey)
            tab==1 -> FriendsScreen(api,Modifier.padding(padding),refreshKey){friend=it}
            tab==2 -> ChannelsScreen(api,Modifier.padding(padding),refreshKey){channel=it}
            tab==3 -> DiscoverScreen(api,Modifier.padding(padding),refreshKey)
            else -> ProfileScreen(api,auth,Modifier.padding(padding),onSignOut)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TopBar(title:String,onRefresh:()->Unit,onSignOut:()->Unit) {
    TopAppBar(title={Text(title,fontWeight=FontWeight.Bold,color=Ink)},actions={
        IconButton(onClick=onRefresh){Icon(Icons.Default.Refresh,contentDescription="Refresh")}
        TextButton(onClick=onSignOut){Text("Sign out")}
    },colors=TopAppBarDefaults.topAppBarColors(containerColor=Canvas))
}

@Composable
private fun HomeFeedScreen(api:TrendingApi,modifier:Modifier,refreshKey:Int) {
    var data by remember { mutableStateOf(JSONObject()) };var error by remember { mutableStateOf("") };var loading by remember { mutableStateOf(true) }
    LaunchedEffect(refreshKey){while(true){loading=true;error="";try{data=api.query("channel.feed")}catch(e:Exception){error=e.message ?: "Could not load feed."};loading=false;delay(5000)}}
    val posts=data.optJSONArray("posts") ?: data.optJSONArray("items") ?: JSONArray()
    Column(modifier.fillMaxSize().padding(16.dp)) {
        Text("Trending Now",fontSize=24.sp,fontWeight=FontWeight.Bold,color=Ink)
        Text("Your existing community feed",color=Color.Gray)
        Spacer(Modifier.height(12.dp))
        if(loading) CircularProgressIndicator()
        if(error.isNotBlank()) Text(error,color=MaterialTheme.colorScheme.error)
        if(posts.length()==0 && !loading && error.isBlank()) Text("No community posts are available yet.",color=Color.Gray)
        LazyColumn(verticalArrangement=Arrangement.spacedBy(10.dp)) {
            items((0 until posts.length()).map{posts.optJSONObject(it) ?: JSONObject()}) { item ->
                DataCard(item.optString("authorName",item.optString("name","Community update")),item.optString("content",item.optString("text",item.toString())))
            }
        }
    }
}

@Composable
private fun FriendsScreen(api:TrendingApi,modifier:Modifier,refreshKey:Int,onOpen:(JSONObject)->Unit) {
    var data by remember { mutableStateOf(JSONObject()) };var error by remember { mutableStateOf("") }
    LaunchedEffect(refreshKey){while(true){try{data=api.query("community.friends");error=""}catch(e:Exception){error=e.message ?: "Could not load chats."};delay(3000)}}
    val rows=data.optJSONArray("items") ?: data.optJSONArray("friends") ?: JSONArray()
    Column(modifier.fillMaxSize().padding(16.dp)) {
        Text("Your conversations",fontSize=22.sp,fontWeight=FontWeight.Bold,color=Ink)
        if(error.isNotBlank()) Text(error,color=MaterialTheme.colorScheme.error)
        if(rows.length()==0) Text("No conversations to show yet.",color=Color.Gray)
        LazyColumn { items((0 until rows.length()).map{rows.optJSONObject(it) ?: JSONObject()}) { item ->
            DataCard(item.optString("name",item.optString("friendName","Member")),item.optString("lastMessage","Open conversation"),Modifier.fillMaxWidth().clickable{onOpen(item)})
        } }
    }
}

@Composable
private fun ChannelsScreen(api:TrendingApi,modifier:Modifier,refreshKey:Int,onOpen:(JSONObject)->Unit) {
    var data by remember { mutableStateOf(JSONObject()) };var error by remember { mutableStateOf("") }
    LaunchedEffect(refreshKey){while(true){try{data=api.query("community.channels");error=""}catch(e:Exception){error=e.message ?: "Could not load groups."};delay(4000)}}
    val rows=data.optJSONArray("items") ?: data.optJSONArray("channels") ?: JSONArray()
    val scope=rememberCoroutineScope()
    var joining by remember { mutableIntStateOf(0) }
    Column(modifier.fillMaxSize().padding(16.dp)) {
        Text("Community groups",fontSize=22.sp,fontWeight=FontWeight.Bold,color=Ink)
        if(error.isNotBlank()) Text(error,color=MaterialTheme.colorScheme.error)
        if(rows.length()==0) Text("No groups or channels are available yet.",color=Color.Gray)
        LazyColumn { items((0 until rows.length()).map{rows.optJSONObject(it) ?: JSONObject()}) { item ->
            val id=item.optInt("id")
            val joined=item.optBoolean("joined")
            DataCard(item.optString("name","Community group"),item.optString("description","Open group") + if(joined) "\\nTap to open" else "\\nTap to join",Modifier.fillMaxWidth().clickable(enabled=joining==0) {
                if(joined) onOpen(item) else scope.launch {
                    joining=id
                    try { api.mutate("community.joinChannel",JSONObject().put("channelId",id)); onOpen(item) }
                    catch(e:Exception) { error=e.message ?: "Could not join this group." }
                    finally { joining=0 }
                }
            })
        } }
    }
}

@Composable
private fun DirectChatScreen(api:TrendingApi,friend:JSONObject,modifier:Modifier,onBack:()->Unit,refreshKey:Int) {
    val id=friend.optInt("friendshipId",friend.optInt("id"))
    var data by remember { mutableStateOf(JSONObject()) };var draft by remember { mutableStateOf("") };var error by remember { mutableStateOf("") }
    val scope=rememberCoroutineScope()
    suspend fun load(){data=api.query("community.messages",JSONObject().put("friendshipId",id))}
    LaunchedEffect(id,refreshKey){while(true){try{load();error=""}catch(e:Exception){error=e.message ?: "Could not load messages."};delay(1500)}}
    val rows=data.optJSONArray("items") ?: data.optJSONArray("messages") ?: JSONArray()
    Column(modifier.fillMaxSize().padding(12.dp)) {
        TextButton(onClick=onBack){Text("← Back to chats")}
        if(error.isNotBlank()) Text(error,color=MaterialTheme.colorScheme.error)
        LazyColumn(Modifier.weight(1f),reverseLayout=true,verticalArrangement=Arrangement.spacedBy(7.dp)) {
            items((0 until rows.length()).map{rows.optJSONObject(it) ?: JSONObject()}.reversed()){m->DataCard(m.optString("senderName","Member"),m.optString("content",m.optString("message","")))}
        }
        Row(verticalAlignment=Alignment.CenterVertically) {
            OutlinedTextField(draft,{draft=it},Modifier.weight(1f),placeholder={Text("Write a message")},shape=RoundedCornerShape(14.dp))
            Spacer(Modifier.width(8.dp))
            Button(onClick={val text=draft.trim();if(text.isNotEmpty())scope.launch{try{api.mutate("community.sendMessage",JSONObject().put("friendshipId",id).put("content",text));draft="";load();error=""}catch(e:Exception){error=e.message ?: "Message failed"}}}){Text("Send")}
        }
    }
}

@Composable
private fun ChannelChatScreen(api:TrendingApi,channel:JSONObject,modifier:Modifier,onBack:()->Unit,refreshKey:Int) {
    val id=channel.optInt("channelId",channel.optInt("id"))
    var data by remember { mutableStateOf(JSONObject()) };var draft by remember { mutableStateOf("") };var error by remember { mutableStateOf("") }
    val scope=rememberCoroutineScope()
    suspend fun load(){data=api.query("community.channelMessages",JSONObject().put("channelId",id))}
    LaunchedEffect(id,refreshKey){while(true){try{load();error=""}catch(e:Exception){error=e.message ?: "Could not load group messages."};delay(1500)}}
    val rows=data.optJSONArray("items") ?: data.optJSONArray("messages") ?: JSONArray()
    Column(modifier.fillMaxSize().padding(12.dp)) {
        TextButton(onClick=onBack){Text("← Back to groups")}
        if(error.isNotBlank()) Text(error,color=MaterialTheme.colorScheme.error)
        LazyColumn(Modifier.weight(1f),reverseLayout=true,verticalArrangement=Arrangement.spacedBy(7.dp)) {
            items((0 until rows.length()).map{rows.optJSONObject(it) ?: JSONObject()}.reversed()){m->DataCard(m.optString("senderName","Member"),m.optString("content",m.optString("message","")))}
        }
        Row(verticalAlignment=Alignment.CenterVertically) {
            OutlinedTextField(draft,{draft=it},Modifier.weight(1f),placeholder={Text("Write a group message")},shape=RoundedCornerShape(14.dp))
            Spacer(Modifier.width(8.dp))
            Button(onClick={val text=draft.trim();if(text.isNotEmpty())scope.launch{try{api.mutate("community.sendChannelMessage",JSONObject().put("channelId",id).put("content",text));draft="";load();error=""}catch(e:Exception){error=e.message ?: "Message failed"}}}){Text("Send")}
        }
    }
}


@Composable
private fun DiscoverScreen(api:TrendingApi,modifier:Modifier,refreshKey:Int) {
    var term by remember { mutableStateOf("") }
    var results by remember { mutableStateOf(JSONArray()) }
    var requests by remember { mutableStateOf(JSONArray()) }
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableIntStateOf(0) }
    val scope=rememberCoroutineScope()
    LaunchedEffect(refreshKey) {
        while(true) {
            try { requests=api.query("community.requests").optJSONArray("items") ?: JSONArray(); error="" }
            catch(e:Exception) { error=e.message ?: "Could not load friend requests." }
            delay(3500)
        }
    }
    LaunchedEffect(term) {
        if(term.trim().length>=2) {
            delay(350)
            try { results=api.query("community.searchUsers",JSONObject().put("q",term.trim())).optJSONArray("items") ?: JSONArray(); error="" }
            catch(e:Exception) { error=e.message ?: "Search failed." }
        } else results=JSONArray()
    }
    Column(modifier.fillMaxSize().padding(16.dp)) {
        Text("Find people",fontSize=23.sp,fontWeight=FontWeight.Bold,color=Ink)
        Spacer(Modifier.height(10.dp))
        OutlinedTextField(value=term,onValueChange={term=it},modifier=Modifier.fillMaxWidth(),singleLine=true,label={Text("Search name or email")},leadingIcon={Icon(Icons.Default.Search,contentDescription=null)})
        if(error.isNotBlank()) Text(error,color=MaterialTheme.colorScheme.error)
        if(term.trim().length<2) Text("Enter at least two characters to search.",color=Color.Gray)
        LazyColumn(Modifier.weight(1f,fill=false),verticalArrangement=Arrangement.spacedBy(8.dp)) {
            items((0 until results.length()).map{results.optJSONObject(it) ?: JSONObject()}) { item ->
                val id=item.optInt("id")
                DataCard(item.optString("name","Member"),item.optString("role","user").replaceFirstChar{it.uppercase()},Modifier.fillMaxWidth().clickable(enabled=busy==0) {
                    scope.launch { busy=id; try { api.mutate("community.sendFriendRequest",JSONObject().put("userId",id)); error="Friend request sent." } catch(e:Exception) { error=e.message ?: "Could not send request." }; busy=0 }
                })
            }
        }
        Divider()
        Text("Friend requests",fontSize=19.sp,fontWeight=FontWeight.Bold,color=Ink)
        LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp)) {
            items((0 until requests.length()).map{requests.optJSONObject(it) ?: JSONObject()}) { item ->
                val user=item.optJSONObject("user") ?: JSONObject()
                val requestId=item.optInt("id")
                val incoming=item.optString("direction")=="incoming"
                Row(Modifier.fillMaxWidth().padding(vertical=4.dp),verticalAlignment=Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(user.optString("name","Member"),fontWeight=FontWeight.SemiBold,color=Ink)
                        Text(if(incoming) "Wants to connect" else "Request sent",color=Color.Gray,fontSize=12.sp)
                    }
                    if(incoming) {
                        TextButton(onClick={scope.launch{busy=requestId;try{api.mutate("community.respondFriendRequest",JSONObject().put("requestId",requestId).put("accept",true));requests=api.query("community.requests").optJSONArray("items")?:JSONArray()}catch(e:Exception){error=e.message?: "Could not accept request."};busy=0}},enabled=busy==0){Text("Accept")}
                        TextButton(onClick={scope.launch{busy=requestId;try{api.mutate("community.respondFriendRequest",JSONObject().put("requestId",requestId).put("accept",false));requests=api.query("community.requests").optJSONArray("items")?:JSONArray()}catch(e:Exception){error=e.message?: "Could not decline request."};busy=0}} ,enabled=busy==0){Text("Decline")}
                    }
                }
            }
        }
    }
}

@Composable
private fun ProfileScreen(api:TrendingApi,auth:SupabaseAuth,modifier:Modifier,onSignOut:()->Unit) {
    var name by remember { mutableStateOf("") };var error by remember { mutableStateOf("") };var saved by remember { mutableStateOf(false) }
    val scope=rememberCoroutineScope()
    LaunchedEffect(Unit){try{name=api.query("auth.me").optString("name",auth.email().substringBefore("@"))}catch(e:Exception){error=e.message ?: "Could not load profile."}}
    Column(modifier.fillMaxSize().padding(18.dp)) {
        Text("Your profile",fontSize=23.sp,fontWeight=FontWeight.Bold,color=Ink)
        Text(auth.email(),color=Color.Gray)
        Spacer(Modifier.height(18.dp))
        OutlinedTextField(value=name,onValueChange={name=it},modifier=Modifier.fillMaxWidth(),label={Text("Display name")},singleLine=true)
        Spacer(Modifier.height(10.dp))
        Button(onClick={scope.launch{try{api.mutate("auth.updateProfile",JSONObject().put("name",name));saved=true;error=""}catch(e:Exception){error=e.message ?: "Could not update profile."}}},modifier=Modifier.fillMaxWidth()){Text("Save profile")}
        if(saved) Text("Profile updated",color=Teal)
        if(error.isNotBlank()) Text(error,color=MaterialTheme.colorScheme.error)
        Spacer(Modifier.height(20.dp))
        OutlinedButton(onClick=onSignOut,modifier=Modifier.fillMaxWidth()){Text("Sign out")}
    }
}

@Composable
private fun DataCard(title:String,body:String,modifier:Modifier=Modifier) {
    Card(modifier,colors=CardDefaults.cardColors(containerColor=Color.White),shape=RoundedCornerShape(16.dp)) {
        Column(Modifier.padding(15.dp)) {
            Text(title,fontWeight=FontWeight.SemiBold,color=Ink)
            Spacer(Modifier.height(5.dp))
            Text(body,color=Color(0xFF657174),lineHeight=20.sp)
        }
    }
}
