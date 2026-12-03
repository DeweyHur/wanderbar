package app.wanderbar.wear

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** What the phone says is happening now (null = no workout). Times are epoch milliseconds. */
data class Current(
    val workoutId: String,
    val dayName: String,
    val startedAt: Long,
    val exercise: String? = null,
    val set: Int = 0,
    val total: Int = 0,
    /** "work", "timed", "rest", or null when the phone is on the exercise list. */
    val phase: String? = null,
    val endsAt: Long? = null,
    val target: String? = null,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("workoutId", workoutId).put("dayName", dayName).put("startedAt", startedAt)
        .put("exercise", exercise).put("set", set).put("total", total).put("phase", phase)
        .put("endsAt", endsAt).put("target", target)

    companion object {
        fun fromJson(o: JSONObject) = Current(
            workoutId = o.getString("workoutId"),
            dayName = o.optString("dayName"),
            startedAt = o.optLong("startedAt"),
            exercise = o.optStringOrNull("exercise"),
            set = o.optInt("set"),
            total = o.optInt("total"),
            phase = o.optStringOrNull("phase"),
            endsAt = if (o.isNull("endsAt") || !o.has("endsAt")) null else o.optLong("endsAt"),
            target = o.optStringOrNull("target"),
        )
    }
}

fun JSONObject.optStringOrNull(key: String): String? = if (!has(key) || isNull(key)) null else optString(key)

/**
 * The watch's own copy of the workout, kept in preferences so it survives the app being closed: the current
 * workout, heart-rate samples (a file per workout), and finished summaries waiting for the phone to confirm.
 */
object Store {
    private const val PREFS = "wanderbar"
    /** At most one stored heart-rate sample every few seconds keeps an hour well under a message's size. */
    private const val SAMPLE_EVERY_MS = 5_000L

    private val _current = MutableStateFlow<Current?>(null)
    val current: StateFlow<Current?> = _current
    /** Latest heart rate while the watch app or its service is running. */
    val bpm = MutableStateFlow<Int?>(null)
    /** When [bpm] was measured (a stale one isn't shown). */
    @Volatile var bpmAt = 0L
    private var lastSampleAt = 0L

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun load(ctx: Context): Current? {
        val raw = prefs(ctx).getString("current", null)
        val c = raw?.let { runCatching { Current.fromJson(JSONObject(it)) }.getOrNull() }
        _current.value = c
        return c
    }

    fun setCurrent(ctx: Context, c: Current?) {
        prefs(ctx).edit().apply { if (c == null) remove("current") else putString("current", c.toJson().toString()) }.apply()
        _current.value = c
    }

    private fun samplesFile(ctx: Context, id: String) = File(ctx.filesDir, "hr-" + id.replace(Regex("[^\\w-]"), "") + ".csv")

    fun addSamples(ctx: Context, id: String, samples: List<Pair<Long, Int>>) {
        val keep = samples.sortedBy { it.first }.filter { (t, _) -> (t - lastSampleAt >= SAMPLE_EVERY_MS).also { ok -> if (ok) lastSampleAt = t } }
        if (keep.isEmpty()) return
        samplesFile(ctx, id).appendText(keep.joinToString("") { (t, b) -> "$t,$b\n" })
    }

    fun samples(ctx: Context, id: String): List<Pair<Long, Int>> {
        val f = samplesFile(ctx, id)
        if (!f.exists()) return emptyList()
        return f.readLines().mapNotNull { line ->
            val p = line.split(",")
            if (p.size == 2) p[0].toLongOrNull()?.let { t -> p[1].toIntOrNull()?.let { b -> t to b } } else null
        }
    }

    fun clearSamples(ctx: Context, id: String) {
        samplesFile(ctx, id).delete()
        lastSampleAt = 0L
    }

    /** Summaries the phone hasn't confirmed yet (sent again whenever the phone asks). */
    fun pending(ctx: Context): List<JSONObject> {
        val arr = runCatching { JSONArray(prefs(ctx).getString("pending", "[]")) }.getOrDefault(JSONArray())
        return (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }
    }

    fun addPending(ctx: Context, summary: JSONObject) {
        val list = pending(ctx).filter { it.optString("workoutId") != summary.optString("workoutId") } + summary
        // Keep the last few only.
        prefs(ctx).edit().putString("pending", JSONArray(list.takeLast(5)).toString()).apply()
    }

    fun removePending(ctx: Context, workoutId: String) {
        val list = pending(ctx).filter { it.optString("workoutId") != workoutId }
        prefs(ctx).edit().putString("pending", JSONArray(list).toString()).apply()
    }
}
