package top.trendingporn.chat

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

class SupabaseAuth(context: Context) {
    private val prefs = context.getSharedPreferences("trending_now_auth", Context.MODE_PRIVATE)
    private val client = OkHttpClient()
    private val baseUrl = BuildConfig.SUPABASE_URL.trimEnd('/')
    private val apiKey = BuildConfig.SUPABASE_ANON_KEY
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    fun hasSession(): Boolean = !prefs.getString("access_token", null).isNullOrBlank()
    fun signOut() { prefs.edit().clear().apply() }

    suspend fun signIn(email: String, password: String, captchaToken: String) = withContext(Dispatchers.IO) {
        require(email.isNotBlank()) { "Enter your email address." }
        require(password.isNotBlank()) { "Enter your password." }
        require(captchaToken.isNotBlank()) { "Complete the security check first." }
        val payload = JSONObject().put("email", email).put("password", password)
            .put("gotrue_meta_security", JSONObject().put("captcha_token", captchaToken))
        val request = Request.Builder().url("$baseUrl/auth/v1/token?grant_type=password")
            .header("apikey", apiKey).header("Content-Type", "application/json")
            .post(payload.toString().toRequestBody(jsonType)).build()
        client.newCall(request).execute().use { response ->
            val body = response.body?.string().orEmpty()
            val data = try { JSONObject(body) } catch (_: Exception) { JSONObject() }
            if (!response.isSuccessful) {
                val detail = data.optString("msg").ifBlank {
                    data.optString("message").ifBlank {
                        data.optString("error_description").ifBlank {
                            data.optString("error").ifBlank { "Sign-in failed (${response.code})." }
                        }
                    }
                }
                throw IllegalStateException(detail)
            }
            val access = data.optString("access_token")
            val refresh = data.optString("refresh_token")
            if (access.isBlank() || refresh.isBlank()) throw IllegalStateException("Supabase did not return a valid login session.")
            prefs.edit().putString("access_token", access).putString("refresh_token", refresh)
                .putString("user_id", data.optJSONObject("user")?.optString("id")).apply()
        }
    }
}
