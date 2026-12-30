import ExpoModulesCore
import QuickLook
import UIKit

public final class PlanItFilePreviewModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PlanItFilePreview")

    AsyncFunction("open") { (uri: String, name: String) async -> Bool in
      guard let url = Self.attachmentURL(uri) else { return false }
      return await MainActor.run {
        guard let parent = self.appContext?.utilities?.currentViewController() else { return false }
        return FilePreview.present(url: url, name: name, from: parent)
      }
    }
  }

  private static func attachmentURL(_ uri: String) -> URL? {
    let files = FileManager.default
    guard uri.hasPrefix("file:///"),
          let path = String(uri.dropFirst("file://".count)).removingPercentEncoding,
          let documents = files.urls(for: .documentDirectory, in: .userDomainMask).first else { return nil }
    let folder = documents.appendingPathComponent("attachments", isDirectory: true).resolvingSymlinksInPath()
    let file = URL(fileURLWithPath: path).standardizedFileURL.resolvingSymlinksInPath()
    guard file.path.hasPrefix(folder.path + "/"), files.isReadableFile(atPath: file.path),
          (try? file.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else { return nil }
    return file
  }
}

private final class PreviewItem: NSObject, QLPreviewItem {
  let previewItemURL: URL?
  let previewItemTitle: String?

  init(url: URL, name: String) {
    previewItemURL = url
    previewItemTitle = name
  }
}

@MainActor
private final class FilePreview: NSObject, QLPreviewControllerDataSource, QLPreviewControllerDelegate {
  // Quick Look retains neither its data source nor its delegate.
  private static var active: FilePreview?
  private weak var controller: QLPreviewController?
  private let item: PreviewItem

  private init(item: PreviewItem) {
    self.item = item
  }

  static func present(url: URL, name: String, from parent: UIViewController) -> Bool {
    let item = PreviewItem(url: url, name: name)
    guard active?.controller == nil, parent.viewIfLoaded?.window != nil,
          !parent.isBeingDismissed, parent.presentedViewController == nil,
          QLPreviewController.canPreview(item) else { return false }

    let source = FilePreview(item: item)
    let controller = QLPreviewController()
    controller.dataSource = source
    controller.delegate = source
    source.controller = controller
    active = source
    parent.present(controller, animated: true)
    return true
  }

  func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }

  func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem {
    item
  }

  func previewControllerDidDismiss(_ controller: QLPreviewController) {
    if Self.active === self { Self.active = nil }
  }
}
