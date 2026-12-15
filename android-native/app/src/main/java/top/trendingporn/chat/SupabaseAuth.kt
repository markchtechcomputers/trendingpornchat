package top.trendingporn.chat

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class SupabaseAuth(context: Context) {
    private val prefs = context.getSharedPreferences("trending_now_auth", Context.MODE_PRIVATE)
    private val client = OkHttpClient.Builder().callTimeout(25, TimeUnit.SECONDS).build()
    private val baseUrl = BuildConfig.SUPABASE_URL.trimEnd('/')
    private val apiKey = BuildConfig.SUPABASE_ANON_KEY
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    fun hasSession(): Boolean = !prefs.getString("access_token", null).isNullOrBlank()
    fun signOut() { prefs.edit().clear().apply() }
    fun email(): String = prefs.getString("email", "").orEmpty()

    private fun save(data: JSONObject) {
        val access=data.optString("access_token"); val refresh=data.optString("refresh_token")
        if(access.isBlank() || refresh.isBlank()) throw IllegalStateException("Supabase did not return a valid session.")
        val user=data.optJSONObject("user")
        prefs.edit().putString("access_token",access).putString("refresh_token",refresh)
            .putString("user_id",user?.optString("id").orEmpty()).putString("email",user?.optString("email").orEmpty())
            .putLong("expires_at",System.currentTimeMillis()/1000+data.optLong("expires_in",3600)).apply()
    }
    private fun errorMessage(body:String,status:Int):String {
        val data=try{JSONObject(body)}catch(_:Exception){JSONObject()}
        return data.optString("msg").ifBlank{data.optString("message").ifBlank{data.optString("error_description").ifBlank{data.optString("error").ifBlank{"Request failed ($status)."}}}}
    }
    private suspend fun post(path:String,payload:JSONObject):JSONObject=withContext(Dispatchers.IO) {
        val request=Request.Builder().url("$baseUrl/auth/v1/$path").header("apikey",apiKey)
            .header("Content-Type","application/json").post(payload.toString().toRequestBody(jsonType)).build()
        client.newCall(request).execute().use { response ->
            val body=response.body?.string().orEmpty()
            if(!response.isSuccessful) throw IllegalStateException(errorMessage(body,response.code))
            if(body.isBlank()) JSONObject() else JSONObject(body)
        }
    }
    suspend fun signIn(email:String,password:String,captchaToken:String) {
        require(email.isNotBlank()){"Enter your email address."};require(password.isNotBlank()){"Enter your password."}
        require(captchaToken.isNotBlank()){"Complete the security check first."}
        save(post("token?grant_type=password",JSONObject().put("email",email).put("password",password)
            .put("gotrue_meta_security",JSONObject().put("captcha_token",captchaToken))))
    }
    suspend fun signUp(email:String,password:String,captchaToken:String):Boolean {
        require(email.isNotBlank()){"Enter your email address."};require(password.length>=8){"Use a password with at least 8 characters."}
        require(captchaToken.isNotBlank()){"Complete the security check first."}
        val data=post("signup",JSONObject().put("email",email).put("password",password)
            .put("gotrue_meta_security",JSONObject().put("captcha_token",captchaToken))
            .put("options",JSONObject().put("emailRedirectTo","https://chat.trendingporn.top/")))
        if(data.has("access_token") && data.has("refresh_token")){save(data);return true}
        return false
    }
    suspend fun requestPasswordReset(email:String,captchaToken:String)=withContext(Dispatchers.IO) {
        require(email.isNotBlank()){"Enter your email address."};require(captchaToken.isNotBlank()){"Complete the security check first."}
        post("recover",JSONObject().put("email",email).put("redirect_to","https://chat.trendingporn.top/?auth=reset")
            .put("gotrue_meta_security",JSONObject().put("captcha_token",captchaToken)))
    }
    suspend fun updatePassword(password:String)=withContext(Dispatchers.IO) {
        require(password.length>=8){"Use a password with at least 8 characters."}
        val token=accessToken()
        val request=Request.Builder().url("$baseUrl/auth/v1/user").header("apikey",apiKey).header("Authorization","Bearer $token")
            .header("Content-Type","application/json").put(JSONObject().put("password",password).toString().toRequestBody(jsonType)).build()
        client.newCall(request).execute().use { response -> val body=response.body?.string().orEmpty();if(!response.isSuccessful)throw IllegalStateException(errorMessage(body,response.code)) }
    }
    suspend fun signInWithGoogle(idToken:String,rawNonce:String) {
        require(idToken.isNotBlank()){"Google did not return an ID token."}
        save(post("token?grant_type=id_token",JSONObject().put("provider","google").put("id_token",idToken).put("nonce",rawNonce)))
    }
    suspend fun accessToken():String=withContext(Dispatchers.IO) {
        val current=prefs.getString("access_token",null)?:throw IllegalStateException("Please sign in again.")
        if(prefs.getLong("expires_at",0L)>System.currentTimeMillis()/1000+60)return@withContext current
        val refresh=prefs.getString("refresh_token",null)?:throw IllegalStateException("Your session has expired. Please sign in again.")
        try { val next=post("token?grant_type=refresh_token",JSONObject().put("refresh_token",refresh));save(next);next.getString("access_token") }
        catch(e:Exception){if(e.message?.contains("refresh token",true)==true||e.message?.contains("invalid_grant",true)==true)signOut();throw e}
    }
    suspend fun googleClientId():String=withContext(Dispatchers.IO) {
        val request=Request.Builder().url("https://chat.trendingporn.top/api/auth/google/config").get().build()
        client.newCall(request).execute().use { response ->
            if(!response.isSuccessful)throw IllegalStateException("Google sign-in configuration is unavailable.")
            JSONObject(response.body?.string().orEmpty()).optString("clientId").ifBlank{throw IllegalStateException("Google sign-in is not configured on the chat server.")}
        }
    }
}
