import ExpoModulesCore
import UIKit

@ExpoModule("AvalonSearch")
public final class AvalonSearchModule: Module {
  public func definition() -> ModuleDefinition {
    View(AvalonSearchEvents.self) {
      ViewName("SearchEvents")
      Events("onSearchDismiss")
      AsyncFunction("observeSearch") { (view: AvalonSearchEvents) in
        view.observeSearch()
      }
    }
  }
}

/// The integrated close button dismisses UISearchController without calling the
/// search bar delegate's cancel method. Losing keyboard focus alone isn't a cancel.
final class AvalonSearchEvents: ExpoView, UISearchControllerDelegate {
  let onSearchDismiss = EventDispatcher()
  private weak var host: UIViewController?

  func observeSearch() {
    var responder: UIResponder? = self
    while let current = responder {
      if let screen = current as? UIViewController,
         let search = screen.navigationItem.searchController {
        guard search.delegate == nil || search.delegate is AvalonSearchEvents else { return }
        host = screen
        search.delegate = self
        return
      }
      responder = current.next
    }
  }

  func didDismissSearchController(_ searchController: UISearchController) {
    // The stack deactivates search on push; tabs can share a navigation item.
    guard let host, window != nil, host.navigationItem.searchController === searchController,
          host.navigationController?.topViewController === host,
          host.presentedViewController == nil, !searchController.isActive else { return }
    var ancestor: UIView? = self
    while let view = ancestor {
      if view.isHidden { return }
      ancestor = view.superview
    }
    onSearchDismiss()
  }
}
