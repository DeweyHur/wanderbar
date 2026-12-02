package app.wanderbar.wear

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.core.app.NotificationCompat

object Notes {
    const val CHANNEL = "workout"
    const val ONGOING_ID = 1
    const val INFO_ID = 2

    fun channel(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, ctx.getString(R.string.channel), NotificationManager.IMPORTANCE_HIGH))
    }

    fun openApp(ctx: Context): PendingIntent = PendingIntent.getActivity(
        ctx, 0,
        Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    fun builder(ctx: Context, title: String, body: String) = NotificationCompat.Builder(ctx, CHANNEL)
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

    @Suppress("DEPRECATION")
    fun buzz(ctx: Context) {
        val v = ctx.getSystemService(Vibrator::class.java) ?: return
        v.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 400, 200, 400, 200, 400), -1))
    }
}
