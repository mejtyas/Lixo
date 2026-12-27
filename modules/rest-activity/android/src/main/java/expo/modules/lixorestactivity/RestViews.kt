package expo.modules.lixorestactivity

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject

internal object RestViews {
  private const val TIMER = 7412
  private const val COMPLETE = 7413
  private const val CHANNEL = "rest-timer-progress"

  fun clear(context: Context) {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    manager.cancel(TIMER)
    manager.cancel(COMPLETE)
  }

  @SuppressLint("MissingPermission")
  @Suppress("DEPRECATION")
  fun show(context: Context, data: JSONObject) {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    if (!manager.areNotificationsEnabled()) return
    val deadline = data.optLong("endsAtMs")
    val paused = data.optLong("pausedRemainingMs")
    val done = data.optBoolean("done")
    val running = deadline > 0
    val remaining = when {
      running -> deadline - System.currentTimeMillis()
      paused > 0 -> paused
      done -> 0L
      else -> data.getLong("restSeconds") * 1000
    }
    if (running && remaining <= 0) return
    val phase = when {
      running -> "RESTING"
      paused > 0 -> "PAUSED"
      done -> "REST COMPLETE"
      else -> "REST TIMER"
    }
    val exercise = data.getString("exerciseName")
    val set = data.optString("setLabel")
    val detail = data.optString("detail")
    fun caption(vararg parts: String) = parts.filter { it.isNotBlank() }.joinToString(" · ")
    val summary = caption(set, detail)
    val compact = caption(set.replace(" of ", "/"), detail.removePrefix("Last "))
    val next = if (data.isNull("nextExercise")) "" else data.getString("nextExercise")
    val toggle = when {
      running -> "pause"
      paused > 0 -> "resume"
      else -> "start"
    }

    fun action(kind: String): PendingIntent {
      val intent = Intent(context, RestNotificationExpiry::class.java).setAction(kind)
        .putExtra("session", data.getString("sessionId"))
      return PendingIntent.getBroadcast(context, 0, intent,
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    fun layout(expanded: Boolean) = RemoteViews(context.packageName,
      if (expanded) R.layout.lixo_rest_expanded else R.layout.lixo_rest_compact
    ).apply {
      setViewVisibility(R.id.clock, if (running) View.VISIBLE else View.GONE)
      setViewVisibility(R.id.frozen, if (running) View.GONE else View.VISIBLE)
      setChronometerCountDown(R.id.clock, true)
      setChronometer(R.id.clock, SystemClock.elapsedRealtime() + remaining, null, running)
      val seconds = (remaining + 999) / 1000
      setTextViewText(R.id.frozen, "${(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}")
      setTextViewText(R.id.exercise, exercise)
      val subtitle = if (expanded) summary else if (running) compact else phase
      setTextViewText(R.id.summary, subtitle)
      setViewVisibility(R.id.summary, if (subtitle.isEmpty()) View.GONE else View.VISIBLE)
      setImageViewResource(R.id.toggle, when (toggle) {
        "pause" -> R.drawable.lixo_pause
        "resume" -> R.drawable.lixo_play
        else -> R.drawable.lixo_start
      })
      setContentDescription(R.id.toggle, when (toggle) {
        "pause" -> "Pause rest"
        "resume" -> "Resume rest"
        else -> "Start rest"
      })
      setOnClickPendingIntent(R.id.toggle, action(toggle))
      setInt(R.id.toggle, "setBackgroundResource",
        if (toggle == "start") R.drawable.lixo_action else R.drawable.lixo_secondary)
      if (expanded) {
        setTextViewText(R.id.phase, phase)
        val active = running || paused > 0
        setViewVisibility(R.id.finish_rest, if (active) View.VISIBLE else View.GONE)
        setOnClickPendingIntent(R.id.finish_rest, action("stop"))
        setViewVisibility(R.id.progress, if (active) View.VISIBLE else View.GONE)
        setProgressBar(R.id.progress, maxOf(1, data.optInt("targetMs")), remaining.toInt(), false)
        setViewVisibility(R.id.next_exercise, if (next.isEmpty()) View.GONE else View.VISIBLE)
        setTextViewText(R.id.next_exercise, "Next: $next")
      }
    }

    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL, "Workout and rest timer", NotificationManager.IMPORTANCE_LOW)
      )
      if (done) manager.createNotificationChannel(
        NotificationChannel("rest-timers", "Rest timers", NotificationManager.IMPORTANCE_HIGH)
      )
      Notification.Builder(context, if (done) "rest-timers" else CHANNEL).apply {
        setTimeoutAfter(if (running) remaining else 3_600_000L)
      }
    } else {
      Notification.Builder(context).apply { if (done) setDefaults(Notification.DEFAULT_ALL) }
    }
    builder.setSmallIcon(R.drawable.lixo_rest_timer)
      .setColor(Color.rgb(255, 118, 72))
      .setContentTitle(exercise)
      .setContentText(if (done) "Rest complete" else summary)
      .setShowWhen(false)
      .setOngoing(!done)
      .setOnlyAlertOnce(true)
      .setStyle(Notification.DecoratedCustomViewStyle())
      .setCustomContentView(layout(false))
      .setCustomBigContentView(layout(true))
    context.packageManager.getLaunchIntentForPackage(context.packageName)?.let { intent ->
      builder.setContentIntent(PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE))
    }
    try {
      manager.cancel(if (done) TIMER else COMPLETE)
      manager.notify(if (done) COMPLETE else TIMER, builder.build())
    } catch (_: SecurityException) {
      // Permission can change between the check and notify().
    }
  }
}
