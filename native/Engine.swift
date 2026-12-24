import CryptoKit
import Foundation
import JavaScriptCore

private final class Function {
  let run: (Call) throws -> JSValueRef
  init(_ run: @escaping (Call) throws -> JSValueRef) { self.run = run }
}

private let invoke: JSObjectCallAsFunctionCallback = { context, function, _, count, arguments, exception in
  let body = Unmanaged<Function>.fromOpaque(JSObjectGetPrivate(function)).takeUnretainedValue()
  let call = Call(context: context!, count: count, values: arguments)
  do { return try body.run(call) } catch {
    let problem = error as? HostError
    var message: JSValueRef? = call.make(problem?.message ?? error.localizedDescription)
    let made = JSObjectMakeError(context, 1, &message, nil)
    if let code = problem?.code, let made {
      let key = JSStringCreateWithUTF8CString("code")
      JSObjectSetProperty(context, made, key, call.make(code), 0, nil)
      JSStringRelease(key)
    }
    exception?.pointee = made
    return call.undefined
  }
}

private let functionClass: JSClassRef = {
  var definition = kJSClassDefinitionEmpty
  definition.callAsFunction = invoke
  definition.finalize = { object in if let held = JSObjectGetPrivate(object) { Unmanaged<Function>.fromOpaque(held).release() } }
  return JSClassCreate(&definition)
}()

/// Runs Buildlog's TypeScript in macOS's own JavaScriptCore, on a thread of its own with a small event loop.
/// `__host` is everything the code can reach: files, SQLite, processes and timers. `src/runtime` puts Node's names on it.
final class Engine {
  typealias Job = () -> Void
  private let gate = NSCondition()
  private var jobs: [Job] = []
  private var timers: [(at: Double, id: Int)] = []
  private var stopped = false
  private var vm: JSVirtualMachine!
  private(set) var context: JSContext!
  private var databases: [Int: Database] = [:]
  private var children: [Int: Child] = [:]
  private var watchers: [Int: Watcher] = [:]
  private var next = 0
  private let name: String
  /// Work since memory was last given back.
  private var dirty = false

  /// Added to `__host` by whoever made the engine, before the code runs.
  private let extras: (Engine) -> Void
  var failed: (String) -> Void = { FileHandle.standardError.write(Data("buildlog: \($0)\n".utf8)) }

  init(name: String, script: URL, extras: @escaping (Engine) -> Void) {
    self.name = name
    self.extras = extras
    let thread = Thread { [self] in loop(script) }
    thread.name = "buildlog.\(name)"
    thread.stackSize = 8 << 20
    thread.qualityOfService = name == "sync" ? .utility : .userInitiated
    thread.start()
  }

  func post(_ job: @escaping Job) {
    gate.lock()
    if !stopped { jobs.append(job) }
    gate.signal()
    gate.unlock()
  }

  /// Ends the loop and frees everything the code held.
  func stop() {
    gate.lock()
    stopped = true
    gate.signal()
    gate.unlock()
  }

  /// Calls a function the code put on the global object, with strings. Only on the engine's own thread.
  func call(_ function: String, _ arguments: Any...) {
    _ = context.objectForKeyedSubscript(function)?.call(withArguments: arguments)
  }

  private static func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e6 }

  private func loop(_ script: URL) {
    autoreleasepool {
      vm = JSVirtualMachine()
      context = JSContext(virtualMachine: vm)
      context.name = "Buildlog \(name)"
      context.exceptionHandler = { [unowned self] _, error in
        let stack = error?.objectForKeyedSubscript("stack")?.toString() ?? ""
        failed("\(error?.toString() ?? "Unknown error")\n\(stack)")
      }
      let host = JSValue(newObjectIn: context)!
      context.setObject(host, forKeyedSubscript: "__host" as NSString)
      install()
      extras(self)
      if let source = try? String(contentsOf: script, encoding: .utf8) { context.evaluateScript(source, withSourceURL: script) } else { failed("Missing \(script.path)") }
    }
    while true {
      var job: Job?
      var due: Int?
      gate.lock()
      while !stopped {
        if !jobs.isEmpty {
          job = jobs.removeFirst()
          break
        }
        let now = Self.now()
        if let at = timers.indices.min(by: { timers[$0].at == timers[$1].at ? timers[$0].id < timers[$1].id : timers[$0].at < timers[$1].at }) {
          if timers[at].at <= now {
            due = timers.remove(at: at).id
            break
          }
          if dirty, timers[at].at - now > 1_500 { if !gate.wait(until: Date(timeIntervalSinceNow: 1)) { break } } else { gate.wait(until: Date(timeIntervalSinceNow: (timers[at].at - now) / 1000)) }
        } else if dirty { if !gate.wait(until: Date(timeIntervalSinceNow: 1)) { break } } else { gate.wait() }
      }
      let done = stopped
      gate.unlock()
      if done { break }
      autoreleasepool {
        if let job {
          job()
          dirty = true
        } else if let due {
          context.objectForKeyedSubscript("__timer")?.call(withArguments: [due])
          dirty = true
        } else { tidy() }
      }
    }
    autoreleasepool {
      watchers.values.forEach { $0.close() }
      watchers = [:]
      databases.values.forEach { $0.close() }
      databases = [:]
      context = nil
      vm = nil
    }
    malloc_zone_pressure_relief(nil, 0)
  }

  /// Nothing has happened for a second: hand memory that is no longer used back to the system.
  private func tidy() {
    dirty = false
    databases.values.forEach { $0.release() }
    collect()
    malloc_zone_pressure_relief(nil, 0)
  }

  /// JSGarbageCollect only asks for a collection, on a run loop this thread does not have. This one happens now.
  private static let collectNow = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "JSSynchronousGarbageCollectForDebugging").map { unsafeBitCast($0, to: (@convention(c) (JSContextRef) -> Void).self) }
  private func collect() {
    let global = context.jsGlobalContextRef!
    if let now = Self.collectNow { return now(global) }
    JSGarbageCollect(global)
    while CFRunLoopRunInMode(.defaultMode, 0.05, true) == .handledSource {}
  }

  func define(_ name: String, _ run: @escaping (Call) throws -> JSValueRef) {
    let global = context.jsGlobalContextRef
    let made = JSObjectMake(global, functionClass, Unmanaged.passRetained(Function(run)).toOpaque())
    context.objectForKeyedSubscript("__host").setObject(JSValue(jsValueRef: made, in: context), forKeyedSubscript: name as NSString)
  }

  private func id() -> Int {
    next += 1
    return next
  }

  private func database(_ c: Call) throws -> Database {
    guard let db = databases[c.int(0)] else { throw HostError("The database is not open") }
    return db
  }

  private func install() {
    let environment = ProcessInfo.processInfo.environment
    define("info") { c in c.make(json(["env": environment, "pid": Int(getpid()), "home": NSHomeDirectory(), "tmp": NSTemporaryDirectory(), "platform": "darwin"])) }
    define("log") { c in
      FileHandle.standardError.write(Data((c.string(0) + "\n").utf8))
      return c.undefined
    }
    define("timer") { [unowned self] c in
      let timer = id()
      timers.append((Self.now() + max(0, c.number(0).isFinite ? c.number(0) : 0), timer))
      return c.make(timer)
    }
    define("cancelTimer") { [unowned self] c in
      let timer = c.int(0)
      timers.removeAll { $0.id == timer }
      return c.undefined
    }
    define("uuid") { c in c.make(UUID().uuidString.lowercased()) }
    define("hash") { c in
      let data = c.object(1) == nil ? Data(c.utf8(1)) : Data(try c.bytes(1))
      let digest: any Sequence<UInt8> = c.string(0) == "sha1" ? Array(Insecure.SHA1.hash(data: data)) : Array(SHA256.hash(data: data))
      return c.make(digest.map { String(format: "%02x", $0) }.joined())
    }
    define("kill") { c in
      guard Darwin.kill(pid_t(c.int(0)), Int32(c.int(1))) == 0 else { throw HostError.system("kill") }
      return c.make(true)
    }
    installFiles()
    installText()

    define("dbOpen") { [unowned self] c in
      let db = id()
      databases[db] = try Database(path: c.string(0), readOnly: c.bool(1))
      return c.make(db)
    }
    define("dbClose") { [unowned self] c in
      databases.removeValue(forKey: c.int(0))?.close()
      return c.undefined
    }
    define("dbExec") { [unowned self] c in
      try database(c).exec(c.string(1))
      return c.undefined
    }
    define("dbCheck") { [unowned self] c in
      _ = try database(c).prepare(c.string(1))
      return c.undefined
    }
    define("dbRun") { [unowned self] c in
      try database(c).run(c.string(1), c, from: 2)
      return c.undefined
    }
    for (name, single) in [("dbAll", false), ("dbGet", true)] {
      define(name) { [unowned self] c in
        guard let bytes = try database(c).rows(c.string(1), c, from: 2, single: single) else { return c.undefined }
        return bytes.withUnsafeBytes { c.make(utf8: $0) }
      }
    }

    define("spawn") { [unowned self] c in
      let want = parse(c.string(0)) as? [String: Any] ?? [:]
      let child = id()
      let made = try Child(file: want["file"] as? String ?? "", args: want["args"] as? [String] ?? [], cwd: want["cwd"] as? String, env: want["env"] as? [String: String] ?? environment) { [weak self] event in
        self?.post { [weak self] in
          guard let self else { return }
          switch event {
          case .out(let text): call("__child", child, "stdout", text)
          case .err(let text): call("__child", child, "stderr", text)
          case .close(let code, let signal):
            children[child] = nil
            call("__child", child, "close", code.map { $0 as Any } ?? NSNull(), signal.map { $0 as Any } ?? NSNull())
          }
        }
      }
      children[child] = made
      return c.make("[\(child),\(made.pid)]")
    }
    define("childWrite") { [unowned self] c in
      children[c.int(0)]?.write(c.utf8(1))
      return c.undefined
    }
    define("childEnd") { [unowned self] c in
      children[c.int(0)]?.end()
      return c.undefined
    }
    define("childKill") { [unowned self] c in c.make(children[c.int(0)]?.kill(Int32(c.int(1))) ?? false) }

    define("watch") { [unowned self] c in
      let watcher = id()
      watchers[watcher] = try Watcher(path: c.string(0)) { [weak self] names in self?.post { [weak self] in self?.call("__watch", watcher, names) } }
      return c.make(watcher)
    }
    define("unwatch") { [unowned self] c in
      watchers.removeValue(forKey: c.int(0))?.close()
      return c.undefined
    }
  }

  private func installText() {
    define("decode") { c in
      let all = try c.bytes(0)
      let from = min(max(0, c.int(1)), all.count), to = min(max(from, c.int(2)), all.count)
      return c.make(utf8: UnsafeRawBufferPointer(rebasing: UnsafeRawBufferPointer(all)[from..<to]))
    }
    define("encodeInto") { c in
      let text = c.utf8(0)
      let target = try c.bytes(1)
      let n = min(text.count, target.count)
      text.withUnsafeBytes { if n > 0 { target.baseAddress!.copyMemory(from: $0.baseAddress!, byteCount: n) } }
      return c.make(n)
    }
    define("byteLength") { c in c.make(c.utf8(0).count) }
  }

  private func installFiles() {
    define("stat") { c in
      var s = stat()
      guard stat(c.string(0), &s) == 0 else { throw HostError.system("stat", c.string(0)) }
      // The same arithmetic as Node, so times saved by earlier versions still compare equal.
      let mtime = Double(s.st_mtimespec.tv_sec) * 1000 + Double(s.st_mtimespec.tv_nsec) / 1_000_000
      let kind = s.st_mode & S_IFMT
      return c.make("[\(s.st_size),\(mtime),\(s.st_ino),\(kind == S_IFDIR ? 1 : 0),\(kind == S_IFREG ? 1 : 0)]")
    }
    define("exists") { c in c.make(access(c.string(0), F_OK) == 0) }
    define("access") { c in
      guard access(c.string(0), Int32(c.int(1))) == 0 else { throw HostError.system("access", c.string(0)) }
      return c.undefined
    }
    define("readdir") { c in
      let path = c.string(0)
      guard let dir = opendir(path) else { throw HostError.system("scandir", path) }
      defer { closedir(dir) }
      var out = JSONBytes()
      out.raw("[")
      while let entry = readdir(dir) {
        let length = Int(entry.pointee.d_namlen)
        var type = entry.pointee.d_type
        let name = withUnsafePointer(to: &entry.pointee.d_name) { $0.withMemoryRebound(to: UInt8.self, capacity: length) { Array(UnsafeBufferPointer(start: $0, count: length)) } }
        if name == [0x2e] || name == [0x2e, 0x2e] { continue }
        if type == DT_UNKNOWN {
          var s = stat()
          if lstat("\(path)/\(String(decoding: name, as: UTF8.self))", &s) == 0 { type = UInt8((s.st_mode & S_IFMT) >> 12) }
        }
        out.raw(out.bytes.count > 1 ? ",[" : "[")
        name.withUnsafeBufferPointer { out.string($0) }
        out.raw(type == UInt8(DT_DIR) ? ",1]" : type == UInt8(DT_REG) ? ",2]" : ",0]")
      }
      out.raw("]")
      return out.bytes.withUnsafeBytes { c.make(utf8: $0) }
    }
    define("readFile") { c in
      let path = c.string(0)
      let fd = open(path, O_RDONLY | O_CLOEXEC)
      guard fd >= 0 else { throw HostError.system("open", path) }
      defer { close(fd) }
      var s = stat()
      fstat(fd, &s)
      if s.st_mode & S_IFMT == S_IFDIR { throw HostError.system("read", nil, EISDIR) }
      var bytes = [UInt8]()
      var room = max(Int(s.st_size) + 1, 4096)
      while true {
        let before = bytes.count
        bytes.append(contentsOf: repeatElement(0, count: room))
        let n = bytes.withUnsafeMutableBytes { read(fd, $0.baseAddress! + before, room) }
        bytes.removeLast(room - max(0, n))
        if n < 0 { throw HostError.system("read", path) }
        if n == 0 { break }
        room = 65_536
      }
      return bytes.withUnsafeBytes { c.make(utf8: $0) }
    }
    define("writeFile") { c in
      let path = c.string(0)
      let fd = open(path, O_WRONLY | O_CREAT | O_CLOEXEC | (c.bool(2) ? O_APPEND : O_TRUNC), 0o666)
      guard fd >= 0 else { throw HostError.system("open", path) }
      defer { close(fd) }
      let bytes = c.utf8(1)
      var from = 0
      while from < bytes.count {
        let n = bytes.withUnsafeBytes { write(fd, $0.baseAddress! + from, bytes.count - from) }
        if n < 0 && errno == EINTR { continue }
        if n < 0 { throw HostError.system("write", path) }
        from += n
      }
      return c.undefined
    }
    define("open") { c in
      let fd = open(c.string(0), O_RDONLY | O_CLOEXEC)
      guard fd >= 0 else { throw HostError.system("open", c.string(0)) }
      return c.make(Int(fd))
    }
    define("read") { c in
      let into = try c.bytes(1)
      let offset = min(max(0, c.int(2)), into.count), length = min(max(0, c.int(3)), into.count - offset)
      if length == 0 { return c.make(0) }
      while true {
        let n = pread(Int32(c.int(0)), into.baseAddress! + offset, length, off_t(c.int(4)))
        if n < 0 && errno == EINTR { continue }
        if n < 0 { throw HostError.system("read") }
        return c.make(n)
      }
    }
    define("close") { c in
      close(Int32(c.int(0)))
      return c.undefined
    }
    define("mkdir") { c in
      let path = c.string(0)
      if c.bool(1) {
        do { try FileManager.default.createDirectory(atPath: path, withIntermediateDirectories: true) } catch { throw HostError("The folder \(path) could not be made: \(error.localizedDescription)") }
      } else if mkdir(path, 0o777) != 0 { throw HostError.system("mkdir", path) }
      return c.undefined
    }
    define("realpath") { c in
      guard let real = realpath(c.string(0), nil) else { throw HostError.system("realpath", c.string(0)) }
      defer { free(real) }
      return c.make(String(cString: real))
    }
  }
}
