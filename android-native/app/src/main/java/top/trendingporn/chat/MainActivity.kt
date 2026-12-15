package top.trendingporn.chat

import android.os.Bundle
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

private val Ink = Color(0xFF101B1D)
private val Teal = Color(0xFF19B7A2)
private val Canvas = Color(0xFFF5F7F7)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = android.graphics.Color.rgb(245, 247, 247)
        window.navigationBarColor = android.graphics.Color.rgb(245, 247, 247)
        window.decorView.systemUiVisibility = android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        setContent { TrendingNowApp() }
    }
}

@Composable
private fun TrendingNowApp() {
    var signedIn by remember { mutableStateOf(false) }
    var selectedTab by remember { mutableIntStateOf(0) }
    MaterialTheme(
        colorScheme = lightColorScheme(
            primary = Teal, onPrimary = Color.White, background = Canvas,
            surface = Color.White, onSurface = Ink, onBackground = Ink
        )
    ) {
        Surface(Modifier.fillMaxSize(), color = Canvas) {
            if (!signedIn) {
                NativeSignInScreen(onContinue = { signedIn = true })
            } else {
                Scaffold(
                    containerColor = Canvas,
                    bottomBar = {
                        NavigationBar(containerColor = Color.White) {
                            val tabs = listOf("Home", "Chats", "Groups", "Profile")
                            val icons = listOf(Icons.Default.Home, Icons.Default.ChatBubble, Icons.Default.Groups, Icons.Default.Person)
                            tabs.forEachIndexed { index, label ->
                                NavigationBarItem(
                                    selected = selectedTab == index,
                                    onClick = { selectedTab = index },
                                    icon = { Icon(icons[index], contentDescription = label) },
                                    label = { Text(label) }
                                )
                            }
                        }
                    }
                ) { padding ->
                    Column(Modifier.fillMaxSize().padding(padding).padding(22.dp)) {
                        Text("TRENDING NOW", color = Teal, fontSize = 12.sp, fontWeight = FontWeight.Bold, letterSpacing = 2.sp)
                        Spacer(Modifier.height(12.dp))
                        Text(listOf("Your community", "Messages", "Your groups", "Your profile")[selectedTab], fontSize = 28.sp, fontWeight = FontWeight.Bold, color = Ink)
                        Spacer(Modifier.height(18.dp))
                        Card(colors = CardDefaults.cardColors(containerColor = Color.White), shape = RoundedCornerShape(22.dp)) {
                            Column(Modifier.padding(20.dp)) {
                                Text("Welcome to Trending Now", fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                                Spacer(Modifier.height(8.dp))
                                Text("A fresh, native Android experience is being built around your existing community account.", color = Color(0xFF657174), lineHeight = 21.sp)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun NativeSignInScreen(onContinue: () -> Unit) {
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var message by remember { mutableStateOf("Sign-in connection is being integrated.") }
    Column(
        Modifier.fillMaxSize().background(Canvas).padding(horizontal = 26.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Box(Modifier.size(76.dp).background(Ink, RoundedCornerShape(24.dp)), contentAlignment = Alignment.Center) {
            Text("TN", color = Teal, fontSize = 27.sp, fontWeight = FontWeight.Black)
        }
        Spacer(Modifier.height(24.dp))
        Text("Welcome back", fontSize = 30.sp, fontWeight = FontWeight.Bold, color = Ink)
        Spacer(Modifier.height(8.dp))
        Text("Sign in to continue to your community", color = Color(0xFF657174))
        Spacer(Modifier.height(30.dp))
        OutlinedTextField(
            value = email, onValueChange = { email = it }, modifier = Modifier.fillMaxWidth(),
            label = { Text("Email address") }, singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
            shape = RoundedCornerShape(14.dp), colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Teal, focusedLabelColor = Teal)
        )
        Spacer(Modifier.height(14.dp))
        OutlinedTextField(
            value = password, onValueChange = { password = it }, modifier = Modifier.fillMaxWidth(),
            label = { Text("Password") }, singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            shape = RoundedCornerShape(14.dp), colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Teal, focusedLabelColor = Teal)
        )
        Spacer(Modifier.height(20.dp))
        Button(
            onClick = { message = "Authentication is not connected yet. Your existing account remains unchanged." },
            modifier = Modifier.fillMaxWidth().height(54.dp),
            shape = RoundedCornerShape(15.dp)
        ) { Text("Sign in", fontWeight = FontWeight.Bold) }
        Spacer(Modifier.height(12.dp))
        OutlinedButton(
            onClick = { message = "Native Google sign-in is being connected to your existing Supabase project." },
            modifier = Modifier.fillMaxWidth().height(54.dp),
            shape = RoundedCornerShape(15.dp)
        ) { Text("Continue with Google", color = Ink) }
        Spacer(Modifier.height(18.dp))
        Text(message, color = Color(0xFF657174), fontSize = 12.sp)
    }
}
