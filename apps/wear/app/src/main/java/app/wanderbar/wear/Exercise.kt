package app.wanderbar.wear

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import androidx.concurrent.futures.await
import androidx.core.content.ContextCompat
import androidx.health.services.client.ExerciseUpdateCallback
import androidx.health.services.client.HealthServices
import androidx.health.services.client.data.Availability
import androidx.health.services.client.data.DataType
import androidx.health.services.client.data.ExerciseConfig
import androidx.health.services.client.data.ExerciseLapSummary
import androidx.health.services.client.data.ExerciseTrackedStatus
import androidx.health.services.client.data.ExerciseType
import androidx.health.services.client.data.ExerciseUpdate
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import java.time.Instant

/** Heart rate (average, highest) and calories for a finished workout. */
data class Totals(val avg: Int?, val max: Int?, val kcal: Int?)

/**
 * The watch's exercise tracking (Health Services): one strength-training exercise per workout. Health Services
 * keeps tracking even while this app isn't running; the app only has to start it, end it, and listen when it
 * can.
 *
 * Lint calls ExerciseTrackedStatus's constants restricted in this alpha library; Google's own samples use them
 * the same way.
 */
@SuppressLint("RestrictedApi")
object Exercise {
    enum class Start { STARTED, ALREADY_OURS, OTHER_APP, NO_PERMISSION, FAILED }

    private val TYPE = ExerciseType.STRENGTH_TRAINING
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    /** The phone gets the live heart rate at most this often. */
    private const val LIVE_EVERY_MS = 5_000L
    private var liveSentAt = 0L

    /** Runtime permissions the watch needs to record heart rate (Wear OS 6 split body sensors into health ones). */
    fun heartPermission(): String =
        if (Build.VERSION.SDK_INT >= 36) "android.permission.health.READ_HEART_RATE" else Manifest.permission.BODY_SENSORS

    fun backgroundPermission(): String =
        if (Build.VERSION.SDK_INT >= 36) "android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND" else Manifest.permission.BODY_SENSORS_BACKGROUND

    fun granted(ctx: Context, permission: String) =
        ContextCompat.checkSelfPermission(ctx, permission) == PackageManager.PERMISSION_GRANTED

    private fun client(ctx: Context) = HealthServices.getClient(ctx).exerciseClient

    suspend fun start(ctx: Context): Start = runCatching {
        if (!granted(ctx, heartPermission())) return Start.NO_PERMISSION
        val c = client(ctx)
        when (c.getCurrentExerciseInfoAsync().await().exerciseTrackedStatus) {
            ExerciseTrackedStatus.OWNED_EXERCISE_IN_PROGRESS -> return Start.ALREADY_OURS
            // Starting ours would end the other app's workout (Samsung Health's, say): leave it alone.
            ExerciseTrackedStatus.OTHER_APP_IN_PROGRESS -> return Start.OTHER_APP
        }
        val supported = c.getCapabilitiesAsync().await().getExerciseTypeCapabilities(TYPE).supportedDataTypes
        val wanted = setOf(DataType.HEART_RATE_BPM, DataType.HEART_RATE_BPM_STATS, DataType.CALORIES_TOTAL).filter { it in supported }.toSet()
        val config = ExerciseConfig.builder(TYPE)
            .setDataTypes(wanted)
            .setIsAutoPauseAndResumeEnabled(false)
            .setIsGpsEnabled(false)
            .build()
        c.startExerciseAsync(config).await()
        Start.STARTED
    }.getOrElse { Start.FAILED }

    /** Wall-clock time of a sample (Health Services times them from boot). */
    private fun bootInstant(): Instant = Instant.ofEpochMilli(System.currentTimeMillis() - SystemClock.elapsedRealtime())

    /** Stores new heart-rate samples from an update and shows the latest. */
    fun consume(ctx: Context, update: ExerciseUpdate) {
        val id = Store.current.value?.workoutId ?: return
        val boot = bootInstant()
        val points = update.latestMetrics.getData(DataType.HEART_RATE_BPM)
            .map { it.getTimeInstant(boot).toEpochMilli() to it.value.toInt() }
            .filter { it.second in 25..250 }
        if (points.isEmpty()) return
        val latest = points.maxBy { it.first }
        Store.bpm.value = latest.second
        Store.bpmAt = latest.first
        Store.addSamples(ctx, id, points)
        // Live heart rate for the phone's workout screen, and in the watch's status notification.
        val now = System.currentTimeMillis()
        if (now - liveSentAt >= LIVE_EVERY_MS) {
            liveSentAt = now
            Store.current.value?.let { Notes.status(ctx, it) }
            scope.launch {
                PhoneLink.send(ctx, JSONObject().put("type", "hr").put("workoutId", id).put("bpm", latest.second).put("at", latest.first))
            }
        }
    }

    private fun callback(ctx: Context, onUpdate: (ExerciseUpdate) -> Unit = {}) = object : ExerciseUpdateCallback {
        override fun onExerciseUpdateReceived(update: ExerciseUpdate) {
            consume(ctx, update)
            onUpdate(update)
        }
        override fun onLapSummaryReceived(lapSummary: ExerciseLapSummary) {}
        override fun onRegistered() {}
        override fun onRegistrationFailed(throwable: Throwable) {}
        override fun onAvailabilityChanged(dataType: DataType<*, *>, availability: Availability) {}
    }

    /** Live updates while the app or its service runs. Returns a way to stop listening. */
    fun listen(ctx: Context): () -> Unit {
        val c = client(ctx)
        val cb = callback(ctx)
        c.setUpdateCallback(cb)
        return { runCatching { c.clearUpdateCallbackAsync(cb) } }
    }

    /** Ends our exercise and returns its totals (null if the watch wasn't tracking one of ours). */
    suspend fun end(ctx: Context): Totals? = runCatching {
        val c = client(ctx)
        if (c.getCurrentExerciseInfoAsync().await().exerciseTrackedStatus != ExerciseTrackedStatus.OWNED_EXERCISE_IN_PROGRESS) return null
        val ended = CompletableDeferred<ExerciseUpdate>()
        val cb = callback(ctx) { if (it.exerciseStateInfo.state.isEnded) ended.complete(it) }
        c.setUpdateCallback(cb)
        c.endExerciseAsync().await()
        val last = withTimeoutOrNull(15_000) { ended.await() }
        runCatching { c.clearUpdateCallbackAsync(cb).await() }
        val stats = last?.latestMetrics?.getData(DataType.HEART_RATE_BPM_STATS)
        val kcal = last?.latestMetrics?.getData(DataType.CALORIES_TOTAL)?.total
        Totals(avg = stats?.average?.toInt(), max = stats?.max?.toInt(), kcal = kcal?.toInt()?.takeIf { it > 0 })
    }.getOrNull()
}
