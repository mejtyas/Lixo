import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

private let accent = Color(red: 1.0, green: 0.463, blue: 0.282)
private let accentText = Color(red: 0.102, green: 0.051, blue: 0.031)
private let background = Color(red: 0.078, green: 0.075, blue: 0.082)
private let muted = Color(red: 0.667, green: 0.647, blue: 0.678)

private enum RestPhase {
  case ready
  case running(ClosedRange<Date>)
  case paused(Double)
  case done

  /// The app marks the activity stale at the rest's end, which redraws it without the app running.
  init(_ state: RestActivityAttributes.ContentState, isStale: Bool) {
    if let remaining = state.pausedRemainingMs {
      self = .paused(remaining)
    } else if let endsAt = state.endsAt, let targetMs = state.targetMs {
      self = isStale || endsAt <= Date() ? .done : .running(endsAt.addingTimeInterval(-targetMs / 1000)...endsAt)
    } else {
      self = .ready
    }
  }

  var label: String {
    switch self {
    case .ready: return "REST TIMER"
    case .running: return "RESTING"
    case .paused: return "PAUSED"
    case .done: return "REST COMPLETE"
    }
  }
}

private func clock(_ seconds: Int) -> String {
  String(format: "%d:%02d", seconds / 60, seconds % 60)
}

private struct RestClock: View {
  let phase: RestPhase
  let restSeconds: Int

  var body: some View {
    Group {
      switch phase {
      case .running(let range): Text(timerInterval: range, countsDown: true)
      case .paused(let remaining): Text(clock(Int((remaining / 1000).rounded(.up))))
      case .done: Text("0:00")
      case .ready: Text(clock(restSeconds))
      }
    }
    .monospacedDigit()
  }
}

private struct RestButtons: View {
  let phase: RestPhase

  var body: some View {
    HStack(spacing: 8) {
      switch phase {
      case .running:
        secondary("pause.fill", "Pause rest", PauseRestIntent())
        primary("checkmark", "Finish rest", StopRestIntent())
      case .paused:
        secondary("play.fill", "Resume rest", ResumeRestIntent())
        primary("checkmark", "Finish rest", StopRestIntent())
      case .ready, .done:
        primary("play.fill", "Start rest", StartRestIntent())
      }
    }
  }

  private func primary(_ symbol: String, _ label: String, _ intent: some LiveActivityIntent) -> some View {
    button(symbol, label, intent, fill: accent, tint: accentText)
  }

  private func secondary(_ symbol: String, _ label: String, _ intent: some LiveActivityIntent) -> some View {
    button(symbol, label, intent, fill: Color.white.opacity(0.14), tint: .white)
  }

  private func button(_ symbol: String, _ label: String, _ intent: some LiveActivityIntent, fill: Color, tint: Color)
    -> some View
  {
    Button(intent: intent) {
      Image(systemName: symbol)
        .font(.system(size: 17, weight: .bold))
        .foregroundStyle(tint)
        .frame(width: 44, height: 44)
        .background(fill, in: Circle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
  }
}

private struct SetSummary: View {
  let state: RestActivityAttributes.ContentState

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(state.exerciseName).font(.system(size: 15, weight: .semibold)).foregroundStyle(.white)
      Text([state.setLabel, state.detail].filter { !$0.isEmpty }.joined(separator: " · "))
        .font(.system(size: 12)).foregroundStyle(muted)
      if let next = state.nextExercise {
        Text("Next: \(next)").font(.system(size: 12, weight: .medium)).foregroundStyle(accent)
      }
    }
    .lineLimit(1)
  }
}

private struct RestProgress: View {
  let phase: RestPhase

  var body: some View {
    if case .running(let range) = phase {
      ProgressView(timerInterval: range, countsDown: true, label: { EmptyView() }, currentValueLabel: { EmptyView() })
        .tint(accent)
    }
  }
}

private struct LockScreenView: View {
  let context: ActivityViewContext<RestActivityAttributes>

  var body: some View {
    let phase = RestPhase(context.state, isStale: context.isStale)
    VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .center, spacing: 12) {
        VStack(alignment: .leading, spacing: 0) {
          Text(phase.label).font(.system(size: 11, weight: .bold)).foregroundStyle(accent)
          RestClock(phase: phase, restSeconds: context.state.restSeconds)
            .font(.system(size: 34, weight: .semibold)).foregroundStyle(.white)
        }
        Spacer()
        RestButtons(phase: phase)
      }
      RestProgress(phase: phase)
      SetSummary(state: context.state)
    }
    .padding(16)
  }
}

struct RestActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: RestActivityAttributes.self) { context in
      LockScreenView(context: context)
        .activityBackgroundTint(background)
        .activitySystemActionForegroundColor(.white)
        .widgetURL(URL(string: "lixo:///active"))
    } dynamicIsland: { context in
      let phase = RestPhase(context.state, isStale: context.isStale)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          RestClock(phase: phase, restSeconds: context.state.restSeconds)
            .font(.system(size: 28, weight: .semibold))
        }
        DynamicIslandExpandedRegion(.trailing) {
          RestButtons(phase: phase)
        }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(alignment: .leading, spacing: 6) {
            RestProgress(phase: phase)
            SetSummary(state: context.state)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
      } compactLeading: {
        Image(systemName: "dumbbell.fill").foregroundStyle(accent)
      } compactTrailing: {
        RestClock(phase: phase, restSeconds: context.state.restSeconds)
          .frame(maxWidth: 44)
          .foregroundStyle(accent)
      } minimal: {
        Image(systemName: "dumbbell.fill").foregroundStyle(accent)
      }
      .widgetURL(URL(string: "lixo:///active"))
      .keylineTint(accent)
    }
  }
}

@main
struct LixoWidgets: WidgetBundle {
  var body: some Widget {
    RestActivityWidget()
  }
}
