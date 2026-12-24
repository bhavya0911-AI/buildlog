import Foundation

/// Tells what inside a folder changes: names directly in it, one a line. Nothing at all means it could be anything.
final class Watcher {
  private var stream: FSEventStreamRef?
  private let changed: (String) -> Void
  private let root: String
  private static let queue = DispatchQueue(label: "buildlog.watch", qos: .utility)

  init(path: String, changed: @escaping (String) -> Void) throws {
    self.changed = changed
    guard access(path, R_OK) == 0 else { throw HostError.system("watch", path) }
    // Changes are told by real path, without links.
    let real = realpath(path, nil)
    root = (real.map { String(cString: $0) } ?? path) + "/"
    free(real)
    var context = FSEventStreamContext(version: 0, info: Unmanaged.passUnretained(self).toOpaque(), retain: nil, release: nil, copyDescription: nil)
    let callback: FSEventStreamCallback = { _, info, count, paths, flags, _ in
      let watcher = Unmanaged<Watcher>.fromOpaque(info!).takeUnretainedValue()
      let paths = paths.assumingMemoryBound(to: UnsafePointer<CChar>.self)
      let unsure = FSEventStreamEventFlags(kFSEventStreamEventFlagMustScanSubDirs | kFSEventStreamEventFlagRootChanged | kFSEventStreamEventFlagMount | kFSEventStreamEventFlagUnmount)
      var names = Set<Substring>()
      for i in 0..<count {
        let path = String(cString: paths[i])
        guard flags[i] & unsure == 0, path.hasPrefix(watcher.root), let name = path.dropFirst(watcher.root.count).split(separator: "/").first, !name.contains("\n") else { return watcher.changed("") }
        names.insert(name)
      }
      watcher.changed(names.joined(separator: "\n"))
    }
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
