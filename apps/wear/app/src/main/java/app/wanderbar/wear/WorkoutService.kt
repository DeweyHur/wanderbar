package app.wanderbar.wear

import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.core.app.ServiceCompat
import androidx.lifecycle.LifecycleService
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

/**
 * Runs while a workout is on and the watch app has been opened: keeps heart-rate samples coming with the screen
 * off. The set / rest status and the rest-over buzz don't need it (status notification and RestAlarm).
 */
class WorkoutService : LifecycleService() {
    private var stopListening: (() -> Unit)? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        val cur = Store.load(this)
        if (cur == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        // From the background Android refuses a health service (body sensors are "while in use"): then the
        // exercise still records in Health Services, and opening the app starts this service.
        val started = runCatching {
            ServiceCompat.startForeground(
                this, Notes.ONGOING_ID, Notes.buildStatus(this, cur),
                if (Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH else 0,
            )
        }.isSuccess
        if (!started) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (stopListening == null) stopListening = Exercise.listen(this)
        lifecycleScope.launch {
            Store.current.collectLatest { if (it == null) stopSelf() }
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
