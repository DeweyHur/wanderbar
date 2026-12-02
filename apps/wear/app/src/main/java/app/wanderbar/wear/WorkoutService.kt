package app.wanderbar.wear

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.core.app.ServiceCompat
import androidx.lifecycle.LifecycleService
import androidx.lifecycle.lifecycleScope
import androidx.wear.ongoing.OngoingActivity
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

/**
 * Runs while a workout is on: keeps heart-rate samples coming (screen off too), shows the set / rest on the
 * watch face, and buzzes the wrist when a rest is over even if the phone is in a pocket.
 */
class WorkoutService : LifecycleService() {
    private var stopListening: (() -> Unit)? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        Notes.channel(this)
        val cur = Store.load(this)
        if (cur == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        val builder = Notes.builder(this, cur.dayName, getString(R.string.recording, cur.dayName)).setOngoing(true).setSilent(true)
        runCatching {
            OngoingActivity.Builder(this, Notes.ONGOING_ID, builder)
                .setStaticIcon(R.drawable.ic_workout)
                .setTouchIntent(Notes.openApp(this))
                .build()
                .apply(this)
        }
        // From the background Android refuses a health service (body sensors are "while in use"): then the
        // exercise still records in Health Services, and opening the app starts this service.
        val started = runCatching {
            ServiceCompat.startForeground(
                this, Notes.ONGOING_ID, builder.build(),
                if (Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH else 0,
            )
        }.isSuccess
        if (!started) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (stopListening == null) stopListening = Exercise.listen(this)
        lifecycleScope.launch {
            Store.current.collectLatest { c ->
                if (c == null) {
                    stopSelf()
                    return@collectLatest
                }
                val line = when {
                    c.phase == "rest" -> getString(R.string.next_set, c.set, c.total)
                    c.exercise != null -> "${c.exercise} · " + getString(R.string.set_of, c.set, c.total)
                    else -> getString(R.string.pick)
                }
                getSystemService(NotificationManager::class.java)
                    .notify(Notes.ONGOING_ID, Notes.builder(this@WorkoutService, c.dayName, line).setOngoing(true).setSilent(true).build())
                // The rest ends on the watch's own clock (the phone may be asleep).
                val ends = c.endsAt
                if (c.phase == "rest" && ends != null && ends > System.currentTimeMillis()) {
                    delay(ends - System.currentTimeMillis())
                    Notes.buzz(this@WorkoutService)
                    getSystemService(NotificationManager::class.java)
                        .notify(Notes.ONGOING_ID, Notes.builder(this@WorkoutService, c.dayName, getString(R.string.rest_over, c.set, c.total)).setOngoing(true).build())
                }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        stopListening?.invoke()
        stopListening = null
        super.onDestroy()
    }

    companion object {
        /** Works while the watch app is in front; from the background Android may refuse (then the notification opens it). */
        fun tryStart(ctx: Context) {
            runCatching { ctx.startForegroundService(Intent(ctx, WorkoutService::class.java)) }
        }

        fun stop(ctx: Context) {
            runCatching { ctx.stopService(Intent(ctx, WorkoutService::class.java)) }
        }
    }
}
