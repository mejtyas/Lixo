// Compiled into both the app and the widget extension. Button intents run in the app's process,
// so they can update the activity and the rest notification while React Native is suspended.
import ActivityKit
import AppIntents
import Foundation
import UserNotifications

@available(iOS 17.0, *)
struct RestActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var exerciseName: String
    var setLabel: String
    var detail: String
    var nextExercise: String?
    /// Length of the rest that the lock screen start button begins.
    var restSeconds: Int
    /// Nil when no rest is running or paused.
    var targetMs: Double?
    var endsAt: Date?
    var pausedRemainingMs: Double?
  }

  var sessionId: String
  var workoutName: String
}

/// What React Native sends over the bridge. Keys match `RestActivityState` in `src/lib/rest-activity.ts`.
private struct RestActivityPayload: Decodable {
  var sessionId: String
  var workoutName: String
  var exerciseName: String
  var setLabel: String
  var detail: String
  var nextExercise: String?
  var restSeconds: Int
  var targetMs: Double?
  var endsAtMs: Double?
  var pausedRemainingMs: Double?
}

/// Looked up by name from the Expo module, which lives in a pod and cannot import app sources.
@objc(LixoRestController)
public final class LixoRestController: NSObject {
  static let notificationId = "lixo-rest-complete"
  static let actionsKey = "lixo.restActivity.actions"
  static let actionNotification = Notification.Name("LixoRestActivityAction")

  private static var lastTask: Task<Void, Never>?

  /// Runs ActivityKit work in the order it was requested.
  private static func enqueue(_ work: @escaping () async -> Void) {
    let previous = lastTask
    lastTask = Task {
      await previous?.value
      await work()
    }
  }

  @objc public static func sync(_ json: String) {
    guard #available(iOS 17.0, *),
      let payload = try? JSONDecoder().decode(RestActivityPayload.self, from: Data(json.utf8))
    else { return }
    enqueue { await apply(payload) }
  }

  @objc public static func end() {
    guard #available(iOS 17.0, *) else { return }
    enqueue {
      for activity in Activity<RestActivityAttributes>.activities {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
    }
  }

  /// Returns the lock screen button presses that React Native has not stored yet, and forgets them.
  @objc public static func takeActions() -> String {
    let actions = UserDefaults.standard.array(forKey: actionsKey) ?? []
    UserDefaults.standard.removeObject(forKey: actionsKey)
    guard let data = try? JSONSerialization.data(withJSONObject: actions) else { return "[]" }
    return String(data: data, encoding: .utf8) ?? "[]"
  }

  @available(iOS 17.0, *)
  private static var liveActivities: [Activity<RestActivityAttributes>] {
    Activity<RestActivityAttributes>.activities.filter {
      $0.activityState == .active || $0.activityState == .stale
    }
  }

  @available(iOS 17.0, *)
  private static func apply(_ payload: RestActivityPayload) async {
    let state = RestActivityAttributes.ContentState(
      exerciseName: payload.exerciseName,
      setLabel: payload.setLabel,
      detail: payload.detail,
      nextExercise: payload.nextExercise,
      restSeconds: payload.restSeconds,
      targetMs: payload.targetMs,
      endsAt: payload.endsAtMs.map { Date(timeIntervalSince1970: $0 / 1000) },
      pausedRemainingMs: payload.pausedRemainingMs
    )
    let content = ActivityContent(state: state, staleDate: state.endsAt)

    var current: Activity<RestActivityAttributes>?
    for activity in liveActivities {
      if current == nil && activity.attributes.sessionId == payload.sessionId {
        current = activity
      } else {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
    }

    if let current {
      await current.update(content)
    } else if ActivityAuthorizationInfo().areActivitiesEnabled {
      // Only succeeds while the app is in the foreground.
      _ = try? Activity.request(
        attributes: RestActivityAttributes(sessionId: payload.sessionId, workoutName: payload.workoutName),
        content: content,
        pushType: nil
      )
    }
  }

  @available(iOS 17.0, *)
  static func press(_ kind: String) async {
    guard let activity = liveActivities.first else { return }
    var state = activity.content.state
    let now = Date()

    if let endsAt = state.endsAt, endsAt <= now {
      state.targetMs = nil
      state.endsAt = nil
    }

    switch kind {
    case "start":
      state.targetMs = Double(state.restSeconds) * 1000
      state.endsAt = now.addingTimeInterval(Double(state.restSeconds))
      state.pausedRemainingMs = nil
    case "pause":
      guard let endsAt = state.endsAt else { return }
      state.pausedRemainingMs = endsAt.timeIntervalSince(now) * 1000
      state.endsAt = nil
    case "resume":
      guard let remaining = state.pausedRemainingMs else { return }
      state.endsAt = now.addingTimeInterval(remaining / 1000)
      state.pausedRemainingMs = nil
    default:
      state.targetMs = nil
      state.endsAt = nil
      state.pausedRemainingMs = nil
    }

    var action: [String: Any] = [
      "kind": kind,
      "at": (now.timeIntervalSince1970 * 1000).rounded(),
      "sessionId": activity.attributes.sessionId,
    ]
    if kind == "start" { action["durationMs"] = state.restSeconds * 1000 }
    let pending = UserDefaults.standard.array(forKey: actionsKey) ?? []
    UserDefaults.standard.set(pending + [action], forKey: actionsKey)

    await activity.update(ActivityContent(state: state, staleDate: state.endsAt))
    await scheduleNotification(endsAt: state.endsAt)
    NotificationCenter.default.post(name: actionNotification, object: nil)
  }

  /// Same identifier and wording as `scheduleRestCompleteNotification` in `src/lib/notifications.ts`.
  private static func scheduleNotification(endsAt: Date?) async {
    let center = UNUserNotificationCenter.current()
    center.removePendingNotificationRequests(withIdentifiers: [notificationId])
    guard let endsAt else { return }
    let content = UNMutableNotificationContent()
    content.title = "Rest complete"
    content.body = "Time for your next set."
    content.sound = .default
    let trigger = UNTimeIntervalNotificationTrigger(
      timeInterval: max(1, endsAt.timeIntervalSinceNow),
      repeats: false
    )
    try? await center.add(UNNotificationRequest(identifier: notificationId, content: content, trigger: trigger))
  }
}

@available(iOS 17.0, *)
struct StartRestIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Start rest"
  static var isDiscoverable = false

  func perform() async throws -> some IntentResult {
    await LixoRestController.press("start")
    return .result()
  }
}

@available(iOS 17.0, *)
struct PauseRestIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Pause rest"
  static var isDiscoverable = false

  func perform() async throws -> some IntentResult {
    await LixoRestController.press("pause")
    return .result()
  }
}

@available(iOS 17.0, *)
struct ResumeRestIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Resume rest"
  static var isDiscoverable = false

  func perform() async throws -> some IntentResult {
    await LixoRestController.press("resume")
    return .result()
  }
}

@available(iOS 17.0, *)
struct StopRestIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Finish rest"
  static var isDiscoverable = false

  func perform() async throws -> some IntentResult {
    await LixoRestController.press("stop")
    return .result()
  }
}
