package app.wanderbar.wear

import android.content.Context
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.WearableListenerService
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject

/**
 * Messages from the phone app. The watch starts recording when a workout starts on the phone, follows the
 * current set and rest, and when the workout is finished sends back heart rate and calories (kept until the
 * phone confirms).
 */
class PhoneListenerService : WearableListenerService() {
    override fun onMessageReceived(event: MessageEvent) {
        if (!event.path.startsWith(PhoneLink.PATH)) return
        val msg = runCatching { JSONObject(String(event.data, Charsets.UTF_8)) }.getOrNull() ?: return
        runBlocking { handle(applicationContext, msg) }
    }

    companion object {
        suspend fun handle(ctx: Context, msg: JSONObject) {
            Store.load(ctx)
            when (msg.optString("type")) {
                "start" -> start(ctx, msg)
                "state" -> state(ctx, msg)
                "finish" -> finish(ctx, msg.optString("workoutId"), msg.optLong("endedAt", System.currentTimeMillis()))
                "cancel" -> cancel(ctx)
                "sync" -> Store.pending(ctx).forEach { PhoneLink.send(ctx, it) }
                "ack" -> {
                    val id = msg.optString("workoutId")
                    Store.removePending(ctx, id)
                    Store.clearSamples(ctx, id)
                }
            }
        }

        private suspend fun start(ctx: Context, msg: JSONObject) {
            val c = Current(workoutId = msg.getString("workoutId"), dayName = msg.optString("dayName"), startedAt = msg.optLong("startedAt", System.currentTimeMillis()))
            // A new workout (or the same one sent again): don't drop the samples of the same one.
            if (Store.current.value?.workoutId != c.workoutId) Store.clearSamples(ctx, c.workoutId)
            Store.setCurrent(ctx, c)
            RestAlarm.cancel(ctx)
            Notes.status(ctx, c)
            val status = when (Exercise.start(ctx)) {
                Exercise.Start.STARTED, Exercise.Start.ALREADY_OURS -> {
                    Notes.info(ctx, ctx.getString(R.string.started_title), ctx.getString(R.string.started_body, c.dayName))
                    WorkoutService.tryStart(ctx)
                    "recording"
                }
                Exercise.Start.OTHER_APP -> {
                    Notes.info(ctx, ctx.getString(R.string.app_name), ctx.getString(R.string.other_app))
                    "other_app"
                }
                Exercise.Start.NO_PERMISSION -> {
                    Notes.info(ctx, ctx.getString(R.string.app_name), ctx.getString(R.string.no_permission))
                    "no_permission"
                }
                Exercise.Start.FAILED -> "failed"
            }
            PhoneLink.send(
                ctx,
                JSONObject().put("type", "watch_status").put("workoutId", c.workoutId).put("status", status).put("alerts", Notes.allowed(ctx)),
            )
        }

        private fun state(ctx: Context, msg: JSONObject) {
            val cur = Store.current.value ?: return
            if (cur.workoutId != msg.optString("workoutId")) return
            val next = cur.copy(
                    exercise = msg.optStringOrNull("exercise"),
                    set = msg.optInt("set"),
                    total = msg.optInt("total"),
                    phase = msg.optStringOrNull("phase"),
                    endsAt = if (msg.has("endsAt") && !msg.isNull("endsAt")) msg.optLong("endsAt") else null,
                    target = msg.optStringOrNull("target"),
                )
            Store.setCurrent(ctx, next)
            // A rest: the watch rings at its end by itself. Anything else: no alarm pending.
            val ends = next.endsAt
            if (next.phase == "rest" && ends != null) RestAlarm.schedule(ctx, ends) else RestAlarm.cancel(ctx)
            Notes.status(ctx, next)
        }

        private suspend fun finish(ctx: Context, workoutId: String, endedAt: Long) {
            val cur = Store.current.value
            RestAlarm.cancel(ctx)
            val totals = Exercise.end(ctx)
            WorkoutService.stop(ctx)
            Notes.clearStatus(ctx)
            Store.setCurrent(ctx, null)
            Notes.clearInfo(ctx)
            if (totals == null && Store.samples(ctx, workoutId).isEmpty()) return
            val samples = Store.samples(ctx, workoutId)
            val bpm = samples.map { it.second }
            val summary = JSONObject()
                .put("type", "summary")
                .put("workoutId", workoutId)
                .put("startedAt", cur?.startedAt ?: samples.firstOrNull()?.first ?: endedAt)
                .put("endedAt", endedAt)
                .put("avg", totals?.avg ?: bpm.takeIf { it.isNotEmpty() }?.average()?.toInt() ?: JSONObject.NULL)
                .put("max", totals?.max ?: bpm.maxOrNull() ?: JSONObject.NULL)
                .put("kcal", totals?.kcal ?: JSONObject.NULL)
                .put("samples", JSONArray(samples.map { JSONArray().put(it.first).put(it.second) }))
            Store.addPending(ctx, summary)
            PhoneLink.send(ctx, summary)
            Notes.info(ctx, ctx.getString(R.string.done), cur?.dayName ?: "")
        }

        private suspend fun cancel(ctx: Context) {
            val id = Store.current.value?.workoutId
            RestAlarm.cancel(ctx)
            Exercise.end(ctx)
            WorkoutService.stop(ctx)
            Notes.clearStatus(ctx)
            Store.setCurrent(ctx, null)
            if (id != null) Store.clearSamples(ctx, id)
            Notes.clearInfo(ctx)
        }
    }
}

