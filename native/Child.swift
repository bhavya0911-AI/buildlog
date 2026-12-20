import Foundation

/// A process started for the backend, with its three streams. Events arrive on a background queue, in order.
final class Child {
  enum Event { case out(String), err(String), close(code: Int32?, signal: Int32?) }
  let pid: pid_t
  private let input: Int32
  private let writes = DispatchQueue(label: "buildlog.child.stdin", qos: .userInitiated)
  private var open = true

  init(file: String, args: [String], cwd: String?, env: [String: String], event: @escaping (Event) -> Void) throws {
    var pipes: [[Int32]] = []
    for _ in 0..<3 {
      var ends: [Int32] = [0, 0]
      guard pipe(&ends) == 0 else {
        let problem = HostError.system("spawn", file)
        for p in pipes { p.forEach { _ = Darwin.close($0) } }
        throw problem
      }
      pipes.append(ends)
    }
    var actions: posix_spawn_file_actions_t?
    posix_spawn_file_actions_init(&actions)
    posix_spawn_file_actions_adddup2(&actions, pipes[0][0], 0)
    posix_spawn_file_actions_adddup2(&actions, pipes[1][1], 1)
    posix_spawn_file_actions_adddup2(&actions, pipes[2][1], 2)
    if let cwd { posix_spawn_file_actions_addchdir_np(&actions, cwd) }
    var attributes: posix_spawnattr_t?
    posix_spawnattr_init(&attributes)
    // Only the three streams are handed down, and signals work as they would from a shell.
    var all = sigset_t(), none = sigset_t()
    sigfillset(&all)
    sigdelset(&all, SIGKILL)
    sigdelset(&all, SIGSTOP)
    sigemptyset(&none)
    posix_spawnattr_setsigdefault(&attributes, &all)
    posix_spawnattr_setsigmask(&attributes, &none)
    posix_spawnattr_setflags(&attributes, Int16(POSIX_SPAWN_CLOEXEC_DEFAULT | POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK))

    let argv = ([file] + args).map { strdup($0) } + [nil]
    let envp = env.map { strdup("\($0.key)=\($0.value)") } + [nil]
    defer {
      argv.forEach { free($0) }
      envp.forEach { free($0) }
      posix_spawn_file_actions_destroy(&actions)
      posix_spawnattr_destroy(&attributes)
    }
    var pid: pid_t = 0
    // A name without a slash is looked up in the PATH the child is given.
    var code: Int32 = ENOENT
    var candidates: [String] = [file]
    if !file.contains("/") {
      let path: String = env["PATH"] ?? "/usr/bin:/bin"
      candidates = path.components(separatedBy: ":").map { (dir: String) -> String in dir + "/" + file }.filter { (one: String) -> Bool in access(one, X_OK) == 0 }
    }
    for path in candidates {
      code = posix_spawn(&pid, path, &actions, &attributes, argv, envp)
      if code == 0 { break }
    }
    _ = Darwin.close(pipes[0][0])
    _ = Darwin.close(pipes[1][1])
    _ = Darwin.close(pipes[2][1])
    guard code == 0 else {
      _ = Darwin.close(pipes[0][1])
      _ = Darwin.close(pipes[1][0])
      _ = Darwin.close(pipes[2][0])
      throw HostError("spawn \(file) \(HostError.system("spawn", nil, code).code!)", code: HostError.system("spawn", nil, code).code)
    }
    self.pid = pid
    input = pipes[0][1]

    let ended = DispatchGroup()
    for (fd, isOut) in [(pipes[1][0], true), (pipes[2][0], false)] {
      ended.enter()
      let thread = Thread {
        var tail: [UInt8] = []
        let size = 65_536
        let buffer = UnsafeMutableRawPointer.allocate(byteCount: size, alignment: 1)
        defer { buffer.deallocate() }
        while true {
          let n = read(fd, buffer, size)
          if n < 0 && errno == EINTR { continue }
          if n <= 0 { break }
          autoreleasepool {
            tail.append(contentsOf: UnsafeRawBufferPointer(start: buffer, count: n))
            // A character can be cut in two by the end of a read. Its first bytes wait for the rest.
            let whole = tail.count - Self.unfinished(tail)
            guard whole > 0 else { return }
            let text = String(decoding: tail[..<whole], as: UTF8.self)
            tail.removeFirst(whole)
            event(isOut ? .out(text) : .err(text))
          }
        }
        if !tail.isEmpty { event(isOut ? .out(String(decoding: tail, as: UTF8.self)) : .err(String(decoding: tail, as: UTF8.self))) }
        _ = Darwin.close(fd)
        ended.leave()
      }
      thread.stackSize = 256 * 1024
      thread.start()
    }
    let waiter = Thread { [weak self] in
      var status: Int32 = 0
      while waitpid(pid, &status, 0) == -1 && errno == EINTR {}
      self?.exited = true
      ended.wait()
      let signal = status & 0x7f
      event(.close(code: signal == 0 ? (status >> 8) & 0xff : nil, signal: signal == 0 ? nil : signal))
    }
    waiter.stackSize = 256 * 1024
    waiter.start()
  }

  private(set) var exited = false

  static func unfinished(_ bytes: [UInt8]) -> Int {
    for back in 1...3 where back <= bytes.count {
      let c = bytes[bytes.count - back]
      if c & 0xc0 == 0x80 { continue }
      let length = c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : c >= 0xc0 ? 2 : 1
      return length > back ? back : 0
    }
    return 0
  }

  /// Written on its own queue, so a process that reads slowly never holds up the app.
  func write(_ bytes: [UInt8]) {
    writes.async { [self] in
      var from = 0
      while open && from < bytes.count {
        let n = bytes.withUnsafeBytes { Darwin.write(input, $0.baseAddress! + from, bytes.count - from) }
        if n < 0 && errno == EINTR { continue }
        if n < 0 { finish(); return }
        from += n
      }
    }
  }
  private func finish() {
    if open { _ = Darwin.close(input) }
    open = false
  }
  func end() { writes.async { self.finish() } }
  func kill(_ signal: Int32) -> Bool { !exited && Darwin.kill(pid, signal) == 0 }
}
