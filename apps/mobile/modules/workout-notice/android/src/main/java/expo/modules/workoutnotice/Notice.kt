package expo.modules.workoutnotice

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import java.util.Locale

object Notice {
  private const val LIVE = "workout_live"
  private const val OVER = "workout_rest_over"
  private const val ID_LIVE = 7101
  private const val ID_OVER = 7102
  private const val REQ_ALARM = 7103
  private val PATTERN = longArrayOf(0, 400, 200, 400, 200, 400)

  data class Content(
    val title: String,
    val text: String,
    /** Epoch ms when the rest ends; 0 = not resting. */
    val restEndsAt: Long,
    val url: String,
    val overTitle: String,
    val overText: String,
    /** The text once the rest is over ("Set 2 of 4 — go"). */
    val goText: String,
  )

  private val ko get() = Locale.getDefault().language == "ko"

  private fun channels(ctx: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
    nm.createNotificationChannel(
      NotificationChannel(LIVE, if (ko) "운동 중" else "Workout in progress", NotificationManager.IMPORTANCE_LOW).apply {
        setShowBadge(false)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      },
    )
    nm.createNotificationChannel(
      NotificationChannel(OVER, if (ko) "휴식 끝" else "Rest's over", NotificationManager.IMPORTANCE_HIGH).apply {
        enableVibration(true)
        vibrationPattern = PATTERN
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        setSound(
          RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
          AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
        )
      },
    )
  }

  private fun icon(ctx: Context): Int {
    val id = ctx.resources.getIdentifier("notification_icon", "drawable", ctx.packageName)
    return if (id != 0) id else ctx.applicationInfo.icon
  }

  private fun open(ctx: Context, url: String): PendingIntent {
    val view = Intent(Intent.ACTION_VIEW, Uri.parse(url)).setPackage(ctx.packageName)
    val intent = (if (url.isNotEmpty() && view.resolveActivity(ctx.packageManager) != null) view else ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: view)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(ctx, ID_LIVE, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  private fun live(ctx: Context, title: String, text: String, endsAt: Long, url: String): Notification =
    NotificationCompat.Builder(ctx, LIVE)
      .setSmallIcon(icon(ctx))
      .setContentTitle(title)
      .setContentText(text)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_WORKOUT)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(open(ctx, url))
      .apply {
        if (endsAt > System.currentTimeMillis()) {
          // The countdown runs in the notification itself, no updates needed.
          setWhen(endsAt)
          setShowWhen(true)
          setUsesChronometer(true)
          setChronometerCountDown(true)
        } else {
          setShowWhen(false)
        }
      }
      .build()

  private fun post(ctx: Context, id: Int, n: Notification) {
    val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
    try {
      nm.notify(id, n)
    } catch (_: SecurityException) {
      // Notifications not allowed: nothing to show.
    }
  }

  private fun alarmIntent(ctx: Context, c: Content?): PendingIntent {
    val i = Intent(ctx, RestOverReceiver::class.java)
    if (c != null) {
      i.putExtra("title", c.title).putExtra("goText", c.goText).putExtra("url", c.url)
        .putExtra("overTitle", c.overTitle).putExtra("overText", c.overText)
    }
    return PendingIntent.getBroadcast(ctx, REQ_ALARM, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  fun show(ctx: Context, c: Content) {
    channels(ctx)
    // A new rest clears the last "rest's over" (not any other update: it may have only just rung).
    if (c.restEndsAt > System.currentTimeMillis()) ctx.getSystemService(NotificationManager::class.java)?.cancel(ID_OVER)
    post(ctx, ID_LIVE, live(ctx, c.title, c.text, c.restEndsAt, c.url))
    val am = ctx.getSystemService(AlarmManager::class.java) ?: return
    if (c.restEndsAt > System.currentTimeMillis()) {
      val pi = alarmIntent(ctx, c)
      try {
        if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, c.restEndsAt, pi)
        else am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, c.restEndsAt, pi)
      } catch (_: SecurityException) {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, c.restEndsAt, pi)
      }
    } else {
      am.cancel(alarmIntent(ctx, null))
    }
  }

  fun hide(ctx: Context) {
    val nm = ctx.getSystemService(NotificationManager::class.java)
    nm?.cancel(ID_LIVE)
    nm?.cancel(ID_OVER)
    ctx.getSystemService(AlarmManager::class.java)?.cancel(alarmIntent(ctx, null))
  }

  /** The rest is over: buzz, and the workout notification says the next set is up. */
  fun restOver(ctx: Context, i: Intent) {
    channels(ctx)
    val url = i.getStringExtra("url") ?: ""
    post(ctx, ID_LIVE, live(ctx, i.getStringExtra("title") ?: "", i.getStringExtra("goText") ?: "", 0, url))
    post(
      ctx,
      ID_OVER,
      NotificationCompat.Builder(ctx, OVER)
        .setSmallIcon(icon(ctx))
        .setContentTitle(i.getStringExtra("overTitle") ?: "")
        .setContentText(i.getStringExtra("overText") ?: "")
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setCategory(NotificationCompat.CATEGORY_ALARM)
        .setVibrate(PATTERN)
        .setDefaults(NotificationCompat.DEFAULT_SOUND)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setAutoCancel(true)
        .setTimeoutAfter(5 * 60_000L)
        .setContentIntent(open(ctx, url))
        .build(),
    )
  }
}

class RestOverReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) = Notice.restOver(ctx, intent)
}
