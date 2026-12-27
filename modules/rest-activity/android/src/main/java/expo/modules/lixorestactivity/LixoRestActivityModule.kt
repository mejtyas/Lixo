package expo.modules.lixorestactivity

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.lang.ref.WeakReference
import org.json.JSONArray
import org.json.JSONObject

class LixoRestActivityModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LixoRestActivity")
    Events("onRestAction")
    OnStartObserving { RestCard.observer = WeakReference(this@LixoRestActivityModule) }
    OnStopObserving { RestCard.observer = null }

    Function("sync") { json: String ->
      appContext.reactContext?.let { RestCard.summary(it.applicationContext, JSONObject(json)) }
    }

    Function<Boolean, Double?, Double?>("syncAndroid") { deadline, paused ->
      val context = appContext.reactContext ?: return@Function false
      RestCard.timer(context.applicationContext, deadline?.toLong(), paused?.toLong())
    }

    Function("takeActions") {
      appContext.reactContext?.let { RestCard.takeActions(it) } ?: "[]"
    }

    Function("end") {
      appContext.reactContext?.let { RestCard.end(it) }
    }
  }

  fun changed() = sendEvent("onRestAction", emptyMap<String, Any>())
}

// Keep the exercise summary independent of the clock. Selecting a different exercise
// must not reset an alarm or overwrite a button pressed while React was suspended.
private object RestCard {
  @Volatile var observer: WeakReference<LixoRestActivityModule>? = null
  private val refresh = Handler(Looper.getMainLooper())
  private fun prefs(context: Context) = context.getSharedPreferences("lixo-rest", Context.MODE_PRIVATE)
  private fun read(context: Context) = prefs(context).getString("card", null)?.let { JSONObject(it) }

  @Synchronized fun summary(context: Context, data: JSONObject) {
    val old = read(context)
    if (old != null && old.getString("sessionId") == data.getString("sessionId")) {
      for (key in listOf("endsAtMs", "pausedRemainingMs", "done")) data.put(key, old.opt(key))
      update(context, data, false)
    } else {
      update(context, data, true)
    }
  }

  @Synchronized fun timer(context: Context, deadline: Long?, paused: Long?): Boolean {
    val data = read(context) ?: return false
    if (prefs(context).contains("actions")) return true
    if (data.optBoolean("done") && deadline == null && paused == null) return true
    data.put("endsAtMs", deadline).put("pausedRemainingMs", paused).remove("done")
    update(context, data, true)
    return true
  }

  @Synchronized fun takeActions(context: Context): String {
    val store = prefs(context)
    val actions = store.getString("actions", null) ?: return "[]"
    store.edit().remove("actions").apply()
    return actions
  }

  @Synchronized fun press(context: Context, intent: Intent) {
    val data = read(context) ?: return
    if (intent.getStringExtra("session") != data.getString("sessionId")) return
    val kind = intent.action ?: return
    val now = System.currentTimeMillis()
    val deadline = data.optLong("endsAtMs")
    val paused = data.optLong("pausedRemainingMs")
    val action = JSONObject().put("kind", kind).put("at", now).put("sessionId", data.getString("sessionId"))
    data.remove("pausedRemainingMs")
    data.remove("endsAtMs")
    data.remove("done")
    when (kind) {
      "start" -> {
        if (deadline > now || paused > 0) return
        val duration = data.getLong("restSeconds") * 1000
        data.put("endsAtMs", now + duration).put("targetMs", duration)
        action.put("durationMs", duration)
      }
      "pause" -> if (deadline > now) data.put("pausedRemainingMs", deadline - now) else return
      "resume" -> if (paused > 0) data.put("endsAtMs", now + paused) else return
      "stop" -> if (deadline <= now && paused <= 0) return
      else -> return
    }
    val actions = JSONArray(prefs(context).getString("actions", "[]"))
    prefs(context).edit().putString("actions", actions.put(action).toString()).apply()
    update(context, data, true)
    observer?.get()?.changed()
  }

  @Synchronized fun expire(context: Context, deadline: Long) {
    val data = read(context) ?: return
    if (deadline <= 0 || data.optLong("endsAtMs") != deadline) return
    data.remove("endsAtMs")
    data.put("done", true)
    update(context, data, true)
  }

  private fun update(context: Context, data: JSONObject, resetAlarm: Boolean) {
    prefs(context).edit().putString("card", data.toString()).apply()
    refresh.removeCallbacksAndMessages(null)
    val deadline = data.optLong("endsAtMs")
    if (resetAlarm) {
      if (deadline > 0) RestNotificationExpiry.schedule(context, deadline)
      else RestNotificationExpiry.cancel(context)
    }
    RestViews.show(context, data)
    // SystemUI ticks the clock. Only refresh the bar in coarse steps with the screen on.
    if (deadline > 0) {
      val interval = maxOf(5000L, data.optLong("targetMs") / 24)
      fun tick() {
        if (deadline - System.currentTimeMillis() <= interval) return
        refresh.postDelayed({
          synchronized(this) {
            if (read(context)?.optLong("endsAtMs") != deadline) return@synchronized
            if (context.getSystemService(PowerManager::class.java)?.isInteractive == true) {
              RestViews.show(context, data)
            }
            tick()
          }
        }, interval)
      }
      tick()
    }
  }

  @Synchronized fun end(context: Context) {
    refresh.removeCallbacksAndMessages(null)
    prefs(context).edit().remove("card").apply()
    RestNotificationExpiry.cancel(context)
    RestViews.clear(context)
  }
}

class RestNotificationExpiry : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == null) RestCard.expire(context.applicationContext, intent.getLongExtra("deadline", 0))
    else RestCard.press(context.applicationContext, intent)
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
