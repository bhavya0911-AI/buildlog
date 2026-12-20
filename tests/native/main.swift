import Foundation
import JavaScriptCore

// Runs the bundled tests on the same engine the app uses. See scripts/test-native.mjs.
signal(SIGPIPE, SIG_IGN)
let engine = Engine(name: "tests", script: URL(fileURLWithPath: CommandLine.arguments[1])) { engine in
  engine.define("remove") { c in
    try? FileManager.default.removeItem(atPath: c.string(0))
    return c.undefined
  }
  engine.define("rename") { c in
    guard rename(c.string(0), c.string(1)) == 0 else { throw HostError.system("rename", c.string(0)) }
    return c.undefined
  }
  engine.define("mkdtemp") { c in
    var name = Array((c.string(0) + "XXXXXX").utf8CString)
    guard Darwin.mkdtemp(&name) != nil else { throw HostError.system("mkdtemp", c.string(0)) }
    return c.make(String(cString: name))
  }
  engine.define("exit") { c in exit(Int32(c.int(0))) }
}
engine.failed = { problem in
  print("Uncaught: \(problem)")
  exit(1)
}
while true { sleep(1000) }
