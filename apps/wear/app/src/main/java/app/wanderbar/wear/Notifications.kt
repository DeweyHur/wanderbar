package app.wanderbar.wear

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.os.Build
import android.os.SystemClock
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status

object Notes {
    /** Things to notice: workout started, rest over (buzzes). */
    const val CHANNEL = "workout_alerts"
    /** The quiet ongoing status (set, rest countdown) on the watch face and in notifications. */
    const val STATUS_CHANNEL = "workout_status"
    const val ONGOING_ID = 1
    const val INFO_ID = 2
    private val PATTERN = longArrayOf(0, 400, 200, 400, 200, 400)

    fun channel(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, ctx.getString(R.string.channel), NotificationManager.IMPORTANCE_HIGH).apply {
                enableVibration(true)
                vibrationPattern = PATTERN
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(STATUS_CHANNEL, ctx.getString(R.string.status_channel), NotificationManager.IMPORTANCE_LOW).apply {
                enableVibration(false)
                setSound(null, null)
            },
        )
    }

    fun openApp(ctx: Context): PendingIntent = PendingIntent.getActivity(
        ctx, 0,
        Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    fun builder(ctx: Context, title: String, body: String, channel: String = CHANNEL) = NotificationCompat.Builder(ctx, channel)
        .setSmallIcon(R.drawable.ic_workout)
        .setContentTitle(title)
        .setContentText(body)
        .setContentIntent(openApp(ctx))
        .setCategory(NotificationCompat.CATEGORY_WORKOUT)

    /** A one-off note on the watch (workout started, couldn't record, …). */
    fun info(ctx: Context, title: String, body: String) {
        channel(ctx)
        runCatching {
            ctx.getSystemService(NotificationManager::class.java)
                .notify(INFO_ID, builder(ctx, title, body).setAutoCancel(true).setPriority(NotificationCompat.PRIORITY_HIGH).build())
        }
    }

    fun clearInfo(ctx: Context) = ctx.getSystemService(NotificationManager::class.java).cancel(INFO_ID)

    /** "Rest's over · set 3 of 4", with a buzz. */
    fun restOver(ctx: Context, c: Current) {
        channel(ctx)
        val body = listOfNotNull(c.exercise, ctx.getString(R.string.set_of, c.set, c.total)).joinToString(" · ")
        runCatching {
            ctx.getSystemService(NotificationManager::class.java).notify(
                INFO_ID,
                builder(ctx, ctx.getString(R.string.rest_over_title), body)
                    .setCategory(NotificationCompat.CATEGORY_ALARM)
                    .setAutoCancel(true)
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setVibrate(PATTERN)
                    .setTimeoutAfter(60_000)
                    .build(),
            )
        }
    }

    /** What the line says now: the rest's next set, the set being done, or "pick the next exercise". */
    private fun line(ctx: Context, c: Current): String {
        val what = when {
            c.phase == "rest" -> ctx.getString(R.string.next_set, c.set, c.total)
            c.exercise != null -> "${c.exercise} · " + ctx.getString(R.string.set_of, c.set, c.total)
            else -> ctx.getString(R.string.pick)
        }
        // The heart rate while it's fresh (the watch app's service is measuring).
        val bpm = Store.bpm.value
        return if (bpm != null && System.currentTimeMillis() - Store.bpmAt < 20_000) "$what · ♥ $bpm" else what
    }

    /**
     * The ongoing status for the workout. During a rest the notification and the watch-face indicator count
     * down live (the system ticks them, the app doesn't have to run).
     */
    fun buildStatus(ctx: Context, c: Current): Notification {
        channel(ctx)
        val resting = c.phase == "rest" && c.endsAt != null && c.endsAt > System.currentTimeMillis()
        val b = builder(ctx, if (resting) ctx.getString(R.string.rest) else c.dayName, line(ctx, c), STATUS_CHANNEL)
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
        if (resting) {
            b.setUsesChronometer(true).setChronometerCountDown(true).setWhen(c.endsAt!!).setShowWhen(true)
        }
        val status = if (resting) {
            val zeroAt = SystemClock.elapsedRealtime() + (c.endsAt!! - System.currentTimeMillis())
            Status.Builder().addTemplate("#rest# #time#")
                .addPart("rest", Status.TextPart(ctx.getString(R.string.rest)))
                .addPart("time", Status.TimerPart(zeroAt))
                .build()
        } else {
            Status.Builder().addTemplate("#line#").addPart("line", Status.TextPart(line(ctx, c))).build()
        }
        runCatching {
            OngoingActivity.Builder(ctx, ONGOING_ID, b)
                .setStaticIcon(R.drawable.ic_workout)
                .setTouchIntent(openApp(ctx))
                .setStatus(status)
                .build()
                .apply(ctx)
        }
        return b.build()
    }

    fun status(ctx: Context, c: Current) {
        runCatching { ctx.getSystemService(NotificationManager::class.java).notify(ONGOING_ID, buildStatus(ctx, c)) }
    }

    fun clearStatus(ctx: Context) = ctx.getSystemService(NotificationManager::class.java).cancel(ONGOING_ID)

    /** Whether the watch app may show notifications at all (off = nothing on the wrist, the phone notifies). */
    fun allowed(ctx: Context): Boolean {
        val nm = NotificationManagerCompat.from(ctx)
        if (!nm.areNotificationsEnabled()) return false
        channel(ctx)
        return nm.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
    }

    /**
     * Android ignores vibrations from an app in the background unless they're alarm / notification ones, so the
     * buzz says it's an alarm (it is: the rest is over).
     */
    @Suppress("DEPRECATION")
    fun buzz(ctx: Context) {
        val v = ctx.getSystemService(Vibrator::class.java) ?: return
        val effect = VibrationEffect.createWaveform(PATTERN, -1)
        runCatching {
            if (Build.VERSION.SDK_INT >= 33) v.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM))
            else v.vibrate(effect, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
        }
    }
}
