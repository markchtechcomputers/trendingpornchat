package top.trendingporn.chat

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChatBubble
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Person
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.launch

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
    var selectedTab by remember { mutableIntStateOf(0) }
    MaterialTheme(colorScheme = lightColorScheme(primary = Teal, onPrimary = Color.White, background = Canvas, surface = Color.White, onSurface = Ink, onBackground = Ink)) {
        Surface(Modifier.fillMaxSize(), color = Canvas) {
            if (!signedIn) NativeSignInScreen(auth) { signedIn = true }
            else Scaffold(containerColor = Canvas, bottomBar = {
                NavigationBar(containerColor = Color.White) {
                    val tabs = listOf("Home", "Chats", "Groups", "Profile")
                    val icons = listOf(Icons.Default.Home, Icons.Default.ChatBubble, Icons.Default.Groups, Icons.Default.Person)
                    tabs.forEachIndexed { index, label -> NavigationBarItem(selected = selectedTab == index, onClick = { selectedTab = index }, icon = { Icon(icons[index], contentDescription = label) }, label = { Text(label) }) }
                }
            }) { padding ->
                Column(Modifier.fillMaxSize().padding(padding).padding(22.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text("TRENDING NOW", color = Teal, fontSize = 12.sp, fontWeight = FontWeight.Bold, letterSpacing = 2.sp)
                        TextButton(onClick = { auth.signOut(); signedIn = false }) { Text("Sign out") }
                    }
                    Spacer(Modifier.height(12.dp))
                    Text(listOf("Your community", "Messages", "Your groups", "Your profile")[selectedTab], fontSize = 28.sp, fontWeight = FontWeight.Bold, color = Ink)
                    Spacer(Modifier.height(18.dp))
                    Card(colors = CardDefaults.cardColors(containerColor = Color.White), shape = RoundedCornerShape(22.dp)) {
                        Column(Modifier.padding(20.dp)) {
                            Text("Signed in", fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                            Spacer(Modifier.height(8.dp))
                            Text("Your Supabase account is connected. Community features are still being integrated into the native app.", color = Color(0xFF657174), lineHeight = 21.sp)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun NativeSignInScreen(auth: SupabaseAuth, onSignedIn: () -> Unit) {
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var captchaToken by remember { mutableStateOf("") }
    var message by remember { mutableStateOf("Complete the security check to sign in.") }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().background(Canvas).padding(horizontal = 26.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(76.dp).background(Ink, RoundedCornerShape(24.dp)), contentAlignment = Alignment.Center) { Text("TN", color = Teal, fontSize = 27.sp, fontWeight = FontWeight.Black) }
        Spacer(Modifier.height(24.dp))
        Text("Welcome back", fontSize = 30.sp, fontWeight = FontWeight.Bold, color = Ink)
        Spacer(Modifier.height(8.dp))
        Text("Sign in to continue to your community", color = Color(0xFF657174))
        Spacer(Modifier.height(24.dp))
        OutlinedTextField(value = email, onValueChange = { email = it }, modifier = Modifier.fillMaxWidth(), label = { Text("Email address") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email), shape = RoundedCornerShape(14.dp))
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(value = password, onValueChange = { password = it }, modifier = Modifier.fillMaxWidth(), label = { Text("Password") }, singleLine = true, visualTransformation = PasswordVisualTransformation(), shape = RoundedCornerShape(14.dp))
        Spacer(Modifier.height(12.dp))
        Text("Security check", modifier = Modifier.align(Alignment.Start), fontWeight = FontWeight.SemiBold, color = Ink)
        TurnstileView(onToken = { captchaToken = it })
        Spacer(Modifier.height(12.dp))
        Button(onClick = {
            scope.launch {
                busy = true
                message = "Signing in…"
                try {
                    auth.signIn(email.trim(), password, captchaToken)
                    onSignedIn()
                } catch (e: Exception) {
                    message = e.message ?: "Sign-in failed. Please try again."
                } finally { busy = false }
            }
        }, enabled = !busy && email.isNotBlank() && password.isNotBlank() && captchaToken.isNotBlank(), modifier = Modifier.fillMaxWidth().height(54.dp), shape = RoundedCornerShape(15.dp)) {
            if (busy) CircularProgressIndicator(modifier = Modifier.size(20.dp), color = Color.White, strokeWidth = 2.dp) else Text("Sign in", fontWeight = FontWeight.Bold)
        }
        Spacer(Modifier.height(12.dp))
        Text(message, color = Color(0xFF657174), fontSize = 12.sp)
    }
}

@Composable
private fun TurnstileView(onToken: (String) -> Unit) {
    AndroidView(modifier = Modifier.fillMaxWidth().height(86.dp), factory = { context ->
        WebView(context).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            webChromeClient = WebChromeClient()
            addJavascriptInterface(object {
                @JavascriptInterface fun token(value: String) { Handler(Looper.getMainLooper()).post { onToken(value) } }
            }, "NativeCaptcha")
            loadDataWithBaseURL("https://chat.trendingporn.top", """
                <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
                <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script></head>
                <body style="margin:0;background:#f5f7f7;font-family:Arial">
                <div id="captcha"></div><script>
                async function init(){try{
                  const r=await fetch('/api/auth/captcha/config',{cache:'no-store'});
                  const c=await r.json(); if(!c.siteKey) throw new Error('No site key');
                  const wait=setInterval(()=>{if(window.turnstile){clearInterval(wait);
                    turnstile.render('#captcha',{sitekey:c.siteKey,theme:'light',callback:t=>NativeCaptcha.token(t),'expired-callback':()=>NativeCaptcha.token(''),'error-callback':()=>NativeCaptcha.token('')});
                  }},100); setTimeout(()=>clearInterval(wait),15000);
                }catch(e){document.body.innerText='Security check unavailable. Reload the app and try again.';}}
                init();</script></body></html>
            """.trimIndent(), "text/html", "UTF-8", null)
        }
    }, update = {})
}
