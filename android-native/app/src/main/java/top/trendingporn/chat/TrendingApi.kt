package top.trendingporn.chat

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.MediaType.Companion.toMediaType
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

class TrendingApi(private val auth: SupabaseAuth) {
    private val client = OkHttpClient.Builder().callTimeout(30, TimeUnit.SECONDS).build()
    private val jsonType = "application/json; charset=utf-8".toMediaType()
    private val endpoint = "https://chat.trendingporn.top/api/trpc/"

    private fun unwrap(raw: String): JSONObject {
        val root = JSONObject(raw)
        val data = root.optJSONObject("result")?.optJSONObject("data")
        val value = data?.opt("json")
        return when (value) {
            is JSONObject -> value
            is JSONArray -> JSONObject().put("items", value)
            else -> data ?: root
        }
    }

    suspend fun query(name: String, input: JSONObject = JSONObject()): JSONObject = withContext(Dispatchers.IO) {
        val token = auth.accessToken()
        val encoded = if (input.length() == 0) "" else "?input=" + URLEncoder.encode(JSONObject().put("json", input).toString(), "UTF-8")
        val request = Request.Builder().url(endpoint + name + encoded)
            .header("Authorization", "Bearer $token").get().build()
        client.newCall(request).execute().use { response ->
            val body = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IllegalStateException(parseError(body, response.code))
            unwrap(body)
        }
    }

    suspend fun mutate(name: String, input: JSONObject): JSONObject = withContext(Dispatchers.IO) {
        val token = auth.accessToken()
        val body = JSONObject().put("json", input).toString().toRequestBody(jsonType)
        val request = Request.Builder().url(endpoint + name)
            .header("Authorization", "Bearer $token").header("Content-Type", "application/json")
            .post(body).build()
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IllegalStateException(parseError(raw, response.code))
            unwrap(raw)
        }
    }

    private fun parseError(raw: String, status: Int): String {
        return try {
            val root = JSONObject(raw)
            root.optJSONObject("error")?.optJSONObject("json")?.optString("message")
                ?: root.optJSONArray("error")?.optJSONObject(0)?.optJSONObject("json")?.optString("message")
                ?: "Server request failed ($status)."
        } catch (_: Exception) { "Server request failed ($status)." }
    }
}
