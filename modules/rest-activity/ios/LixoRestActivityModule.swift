import ExpoModulesCore

public class LixoRestActivityModule: Module {
  private var observer: NSObjectProtocol?

  /// `LixoRestController` is compiled into the app target (targets/rest-activity/_shared).
  private var controller: AnyObject? { NSClassFromString("LixoRestController") }

  public func definition() -> ModuleDefinition {
    Name("LixoRestActivity")

    Events("onRestAction")

    Function("sync") { (json: String) in
      _ = self.controller?.perform(NSSelectorFromString("sync:"), with: json)
    }

    Function("end") {
      _ = self.controller?.perform(NSSelectorFromString("end"))
    }

    Function("takeActions") { () -> String in
      let result = self.controller?.perform(NSSelectorFromString("takeActions"))
      return result?.takeUnretainedValue() as? String ?? "[]"
    }

    OnStartObserving {
      self.observer = NotificationCenter.default.addObserver(
        forName: Notification.Name("LixoRestActivityAction"), object: nil, queue: nil
      ) { [weak self] _ in
        self?.sendEvent("onRestAction", [:])
      }
    }

    OnStopObserving {
      if let observer = self.observer { NotificationCenter.default.removeObserver(observer) }
      self.observer = nil
    }
  }
}
