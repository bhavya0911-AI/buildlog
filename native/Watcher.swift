import Foundation

/// Tells when anything inside a folder changes.
final class Watcher {
  private var stream: FSEventStreamRef?
  private let changed: () -> Void
  private static let queue = DispatchQueue(label: "buildlog.watch", qos: .utility)

  init(path: String, changed: @escaping () -> Void) throws {
    self.changed = changed
    guard access(path, R_OK) == 0 else { throw HostError.system("watch", path) }
    var context = FSEventStreamContext(version: 0, info: Unmanaged.passUnretained(self).toOpaque(), retain: nil, release: nil, copyDescription: nil)
    let callback: FSEventStreamCallback = { _, info, _, _, _, _ in Unmanaged<Watcher>.fromOpaque(info!).takeUnretainedValue().changed() }
    guard let stream = FSEventStreamCreate(nil, callback, &context, [path] as CFArray, FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 0.05, FSEventStreamCreateFlags(kFSEventStreamCreateFlagFileEvents | kFSEventStreamCreateFlagNoDefer)) else { throw HostError("The folder \(path) cannot be watched") }
    FSEventStreamSetDispatchQueue(stream, Self.queue)
    guard FSEventStreamStart(stream) else {
      FSEventStreamInvalidate(stream)
      FSEventStreamRelease(stream)
      throw HostError("The folder \(path) cannot be watched")
    }
    self.stream = stream
  }

  func close() {
    guard let stream else { return }
    self.stream = nil
    FSEventStreamStop(stream)
    FSEventStreamInvalidate(stream)
    // Waits for a callback that is still running, which uses this object.
    Self.queue.sync {}
    FSEventStreamRelease(stream)
  }
  deinit { close() }
}
