package expo.modules.lixorestactivity

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class LixoRestActivityModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LixoRestActivity")

    Function<Boolean, Double?, Double?>("syncAndroid") { endsAtMs, pausedRemainingMs ->
      val context = appContext.reactContext ?: return@Function false
      syncNotification(context, endsAtMs?.toLong(), pausedRemainingMs?.toLong())
      true
    }

    Function("end") {
      appContext.reactContext?.let { syncNotification(it, null, null) }
    }
  }

  // Notification permission is requested by the existing rest alert flow. It can be revoked
  // between the check and notify(), so handle that race without interrupting the timer.
  @SuppressLint("MissingPermission")
  @Suppress("DEPRECATION")
  private fun syncNotification(context: Context, endsAt: Long?, pausedRemaining: Long?) {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    val remaining = endsAt?.minus(System.currentTimeMillis()) ?: pausedRemaining ?: 0L
    val clear = remaining <= 0 || !manager.areNotificationsEnabled()
    if (clear || endsAt == null) {
      // Remove the previous deadline before posting a paused notification.
      manager.cancel(NOTIFICATION_ID)
      RestNotificationExpiry.cancel(context)
      if (clear) return
    }

    val notification = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Running rest timer", NotificationManager.IMPORTANCE_LOW)
      )
      Notification.Builder(context, CHANNEL_ID).apply {
        if (endsAt != null) setTimeoutAfter(remaining)
      }
    } else {
      Notification.Builder(context)
    }

    notification
      .setSmallIcon(R.drawable.lixo_rest_timer)
      .setContentTitle(if (endsAt != null) "Rest timer" else "Rest timer paused")
      .setOngoing(true)
      .setOnlyAlertOnce(true)

    if (endsAt != null) {
      // SystemUI updates this countdown even while React Native is suspended.
      notification.setWhen(endsAt).setShowWhen(true)
        .setUsesChronometer(true).setChronometerCountDown(true)
    } else {
      val seconds = (remaining + 999) / 1000
      notification.setShowWhen(false)
        .setContentText("${seconds / 60}:${(seconds % 60).toString().padStart(2, '0')} remaining")
    }

    try {
      manager.notify(NOTIFICATION_ID, notification.openLixo(context).build())
      if (endsAt != null) {
        manager.cancel(COMPLETE_ID)
        RestNotificationExpiry.schedule(context, endsAt)
      }
    } catch (_: SecurityException) {
      // The user revoked notification permission.
    }
  }

  private companion object {
    const val CHANNEL_ID = "rest-timer-progress"
  }
}

private const val NOTIFICATION_ID = 7412
private const val COMPLETE_ID = 7413

private fun Notification.Builder.openLixo(context: Context) = apply {
  context.packageManager.getLaunchIntentForPackage(context.packageName)?.let { intent ->
    setContentIntent(PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE))
  }
}

class RestNotificationExpiry : BroadcastReceiver() {
  @SuppressLint("MissingPermission")
  @Suppress("DEPRECATION")
  override fun onReceive(context: Context, intent: Intent) {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    val deadline = intent.getLongExtra("deadline", 0)
    if (deadline <= 0 || !manager.areNotificationsEnabled()) return
    // A previous broadcast may already be queued when the user starts another rest.
    if (manager.activeNotifications.any { it.id == NOTIFICATION_ID && it.notification.`when` != deadline }) return
    manager.cancel(NOTIFICATION_ID)
    val alert = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      // The app creates this channel before requesting notification permission.
      Notification.Builder(context, "rest-timers")
    } else {
      Notification.Builder(context).setDefaults(Notification.DEFAULT_ALL)
    }
    try {
      manager.notify(COMPLETE_ID, alert.openLixo(context)
        .setSmallIcon(R.drawable.lixo_rest_timer)
        .setContentTitle("Rest complete")
        .setContentText("Time for your next set.")
        .setAutoCancel(true)
        .build())
    } catch (_: SecurityException) {
      // Notifications were disabled during delivery.
    }
  }

  companion object {
    private const val FLAGS = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT
    private val handler = Handler(Looper.getMainLooper())

    fun cancel(context: Context) {
      handler.removeCallbacksAndMessages(null)
      val operation = PendingIntent.getBroadcast(
        context, 0, Intent(context, RestNotificationExpiry::class.java),
        FLAGS or PendingIntent.FLAG_NO_CREATE
      ) ?: return
      context.getSystemService(AlarmManager::class.java)?.cancel(operation)
      operation.cancel()
    }

    fun schedule(context: Context, deadline: Long) {
      cancel(context)
      val alarms = context.getSystemService(AlarmManager::class.java) ?: return
      val intent = Intent(context, RestNotificationExpiry::class.java).putExtra("deadline", deadline)
      val operation = PendingIntent.getBroadcast(context, 0, intent, FLAGS)
      val remaining = (deadline - System.currentTimeMillis()).coerceAtLeast(0)
      val trigger = SystemClock.elapsedRealtime() + remaining
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()) {
        alarms.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, trigger, operation)
      } else {
        // Android can batch the alarm. Deliver at the deadline while the process is
        // running, retaining the system alarm if suspended. Only one send can succeed.
        alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, trigger, operation)
        handler.postDelayed({
          try {
            operation.send()
          } catch (_: PendingIntent.CanceledException) {
            // Already delivered or cancelled.
          }
        }, remaining)
      }
    }
  }
}
