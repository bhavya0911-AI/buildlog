import Foundation
import JavaScriptCore
import SQLite3

private let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

/// One SQLite connection, using the library that comes with macOS. Follows `node:sqlite`, which Buildlog's code is written for.
final class Database {
  private var db: OpaquePointer?
  private var statements: [String: (statement: OpaquePointer, used: Int)] = [:]
  private var clock = 0
  private static let keep = 96

  init(path: String, readOnly: Bool) throws {
    let flags = (readOnly ? SQLITE_OPEN_READONLY : SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE) | SQLITE_OPEN_URI | SQLITE_OPEN_NOMUTEX
    guard sqlite3_open_v2(path, &db, flags, nil) == SQLITE_OK else {
      let message = problem
      sqlite3_close_v2(db)
      db = nil
      throw HostError(message)
    }
    sqlite3_exec(db, "PRAGMA foreign_keys = ON", nil, nil, nil)
  }

  deinit { close() }

  private var problem: String { db.map { String(cString: sqlite3_errmsg($0)) } ?? "The database is not open" }

  func close() {
    for (statement, _) in statements.values { sqlite3_finalize(statement) }
    statements = [:]
    if db != nil { sqlite3_close_v2(db) }
    db = nil
  }

  func release() { if let db { sqlite3_db_release_memory(db) } }

  func exec(_ sql: String) throws {
    guard db != nil, sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else { throw HostError(problem) }
  }

  /// Statements are kept by their text, so each is prepared once however often it runs.
  func prepare(_ sql: String) throws -> OpaquePointer {
    clock += 1
    if let known = statements[sql] {
      statements[sql]!.used = clock
      return known.statement
    }
    if statements.count >= Self.keep, let oldest = statements.min(by: { $0.value.used < $1.value.used }) {
      sqlite3_finalize(oldest.value.statement)
      statements[oldest.key] = nil
    }
    var statement: OpaquePointer?
    guard db != nil, sqlite3_prepare_v3(db, sql, -1, UInt32(SQLITE_PREPARE_PERSISTENT), &statement, nil) == SQLITE_OK, let statement else { throw HostError(problem) }
    statements[sql] = (statement, clock)
    return statement
  }

  private func bind(_ statement: OpaquePointer, _ call: Call, from first: Int) throws {
    sqlite3_clear_bindings(statement)
    for i in first..<max(first, call.count) {
      let at = Int32(i - first + 1)
      let value = call.raw(i)!
      var code: Int32
      switch JSValueGetType(call.context, value) {
      case kJSTypeNumber: code = sqlite3_bind_double(statement, at, JSValueToNumber(call.context, value, nil))
      case kJSTypeString:
        let text = call.utf8(i)
        code = text.withUnsafeBytes { sqlite3_bind_text64(statement, at, $0.bindMemory(to: CChar.self).baseAddress ?? UnsafePointer(bitPattern: 1), sqlite3_uint64(text.count), transient, UInt8(SQLITE_UTF8)) }
      case kJSTypeNull: code = sqlite3_bind_null(statement, at)
      default: throw HostError("Provided value cannot be bound to SQLite parameter \(at).")
      }
      if code != SQLITE_OK { throw HostError(problem) }
    }
  }

  func run(_ sql: String, _ call: Call, from first: Int) throws {
    let statement = try prepare(sql)
    defer { sqlite3_reset(statement); sqlite3_clear_bindings(statement) }
    try bind(statement, call, from: first)
    while true {
      let code = sqlite3_step(statement)
      if code == SQLITE_DONE { return }
      if code != SQLITE_ROW { throw HostError(problem) }
    }
  }

  /// Rows as JSON: an array of objects, or a single object (nothing at all when there is no row).
  func rows(_ sql: String, _ call: Call, from first: Int, single: Bool) throws -> [UInt8]? {
    let statement = try prepare(sql)
    defer { sqlite3_reset(statement); sqlite3_clear_bindings(statement) }
    try bind(statement, call, from: first)
    let names: [[UInt8]] = (0..<sqlite3_column_count(statement)).map { column in
      var name = JSONBytes()
      name.string(String(cString: sqlite3_column_name(statement, column)))
      return (column == 0 ? [0x7b] : [0x2c]) + name.bytes + [0x3a]
    }
    var out = JSONBytes()
    if !single { out.raw("[") }
    var n = 0
    while true {
      let code = sqlite3_step(statement)
      if code == SQLITE_DONE { break }
      if code != SQLITE_ROW { throw HostError(problem) }
      if n > 0 { out.raw(",") }
      n += 1
      for (i, name) in names.enumerated() {
        out.bytes.append(contentsOf: name)
        let column = Int32(i)
        switch sqlite3_column_type(statement, column) {
        case SQLITE_INTEGER: out.raw(String(sqlite3_column_int64(statement, column)))
        case SQLITE_FLOAT:
          let value = sqlite3_column_double(statement, column)
          out.raw(value.isFinite ? value.description : "null")
        case SQLITE_NULL: out.raw("null")
        default:
          let text = sqlite3_column_text(statement, column)
          out.string(UnsafeBufferPointer(start: text, count: text == nil ? 0 : Int(sqlite3_column_bytes(statement, column))))
        }
      }
      out.raw("}")
      if single { return out.bytes }
    }
    if single { return nil }
    out.raw("]")
    return out.bytes
  }
}
