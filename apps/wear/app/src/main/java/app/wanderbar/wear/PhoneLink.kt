package app.wanderbar.wear

import android.content.Context
import com.google.android.gms.wearable.Wearable
import kotlinx.coroutines.tasks.await
import org.json.JSONObject

/** Sends JSON to the phone app over the Wear Data Layer (the path its messaging module listens on). */
object PhoneLink {
    const val PATH = "/expo-wear-msg"

    suspend fun send(ctx: Context, payload: JSONObject): Boolean = runCatching {
        val nodes = Wearable.getNodeClient(ctx).connectedNodes.await()
        if (nodes.isEmpty()) return false
        val bytes = payload.toString().toByteArray(Charsets.UTF_8)
        val client = Wearable.getMessageClient(ctx)
        nodes.forEach { client.sendMessage(it.id, PATH, bytes).await() }
        true
    }.getOrDefault(false)
}
