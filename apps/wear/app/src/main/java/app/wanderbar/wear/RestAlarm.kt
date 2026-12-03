package app.wanderbar.wear

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

/**
 * The end of a rest, on the watch's own clock: an alarm set when the phone says a rest started, so the wrist
 * buzzes on time with the watch app closed and the phone asleep in a pocket.
 */
object RestAlarm {
    private const val REQUEST = 7

    private fun intent(ctx: Context) = PendingIntent.getBroadcast(
        ctx, REQUEST, Intent(ctx, RestAlarmReceiver::class.java),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    /** Exact alarms need "Alarms & reminders" (asked once in the watch app); without it Android may be late. */
    fun exactAllowed(ctx: Context): Boolean =
        Build.VERSION.SDK_INT < 31 || ctx.getSystemService(AlarmManager::class.java).canScheduleExactAlarms()

    fun schedule(ctx: Context, endsAt: Long) {
        val am = ctx.getSystemService(AlarmManager::class.java)
        val pi = intent(ctx)
        am.cancel(pi)
        if (endsAt <= System.currentTimeMillis()) return
        runCatching {
            if (exactAllowed(ctx)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endsAt, pi)
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endsAt, pi)
        }
    }

    fun cancel(ctx: Context) {
        ctx.getSystemService(AlarmManager::class.java).cancel(intent(ctx))
    }
}

/** The rest is over: buzz and say which set is next (only if the phone hasn't moved on already). */
class RestAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val c = Store.load(ctx) ?: return
        val ends = c.endsAt ?: return
        if (c.phase != "rest" || ends > System.currentTimeMillis() + 2_000) return
        Notes.restOver(ctx, c)
        Notes.buzz(ctx)
        // The countdown is over: show the set again on the watch face.
        Notes.status(ctx, c.copy(phase = "work", endsAt = null))
    }
}
