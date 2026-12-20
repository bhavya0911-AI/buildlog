import Foundation
import JavaScriptCore

/// An error whose message reaches the page or the backend as it is.
struct HostError: Error {
  let message: String
  var code: String? = nil
  init(_ message: String, code: String? = nil) {
    self.message = message
    self.code = code
  }
  /// The way Node words a failed system call, so messages and `error.code` stay the same.
  static func system(_ call: String, _ path: String? = nil, _ number: Int32 = errno) -> HostError {
    let names: [Int32: String] = [ENOENT: "ENOENT", EACCES: "EACCES", EEXIST: "EEXIST", ENOTDIR: "ENOTDIR", EISDIR: "EISDIR", EPERM: "EPERM", ESRCH: "ESRCH", EINVAL: "EINVAL", EMFILE: "EMFILE", ENOSPC: "ENOSPC", EROFS: "EROFS"]
    let name = names[number] ?? "E\(number)"
    return HostError("\(name): \(String(cString: strerror(number)).lowercased()), \(call)" + (path.map { " '\($0)'" } ?? ""), code: name)
  }
}

/// UTF-8 to a JavaScript string. Bytes that are not valid UTF-8 become U+FFFD, as in Node.
func makeString(_ bytes: UnsafeRawBufferPointer) -> JSStringRef {
  let cf = CFStringCreateWithBytes(nil, bytes.bindMemory(to: UInt8.self).baseAddress, bytes.count, CFStringBuiltInEncodings.UTF8.rawValue, false)
  return JSStringCreateWithCFString(cf ?? (String(decoding: bytes, as: UTF8.self) as CFString))
}

/// One call from JavaScript: its arguments, read as plain Swift values.
struct Call {
  let context: JSContextRef
  let count: Int
  let values: UnsafePointer<JSValueRef?>?

  func raw(_ i: Int) -> JSValueRef? { i < count ? values![i] : nil }
  func has(_ i: Int) -> Bool { raw(i).map { !JSValueIsUndefined(context, $0) && !JSValueIsNull(context, $0) } ?? false }
  func number(_ i: Int) -> Double { raw(i).map { JSValueToNumber(context, $0, nil) } ?? .nan }
  func int(_ i: Int) -> Int { let n = number(i); return n.isFinite ? Int(n) : 0 }
  func bool(_ i: Int) -> Bool { raw(i).map { JSValueToBoolean(context, $0) } ?? false }
  func string(_ i: Int) -> String { String(decoding: utf8(i), as: UTF8.self) }
  func object(_ i: Int) -> JSObjectRef? { raw(i).flatMap { JSValueIsObject(context, $0) ? JSValueToObject(context, $0, nil) : nil } }

  func utf8(_ i: Int) -> [UInt8] {
    guard let value = raw(i), let text = JSValueToStringCopy(context, value, nil) else { return [] }
    defer { JSStringRelease(text) }
    let room = JSStringGetMaximumUTF8CStringSize(text)
    return [UInt8](unsafeUninitializedCapacity: room) { buffer, used in
      let n = buffer.withMemoryRebound(to: CChar.self) { JSStringGetUTF8CString(text, $0.baseAddress, room) }
      used = max(0, n - 1)
    }
  }

  /// The bytes a Uint8Array shows. Only valid during the call.
  func bytes(_ i: Int) throws -> UnsafeMutableRawBufferPointer {
    guard let array = object(i), let start = JSObjectGetTypedArrayBytesPtr(context, array, nil) else { throw HostError("Expected a Uint8Array") }
    return UnsafeMutableRawBufferPointer(start: start + JSObjectGetTypedArrayByteOffset(context, array, nil), count: JSObjectGetTypedArrayByteLength(context, array, nil))
  }

  var undefined: JSValueRef { JSValueMakeUndefined(context) }
  var null: JSValueRef { JSValueMakeNull(context) }
  func make(_ n: Double) -> JSValueRef { JSValueMakeNumber(context, n) }
  func make(_ n: Int) -> JSValueRef { JSValueMakeNumber(context, Double(n)) }
  func make(_ b: Bool) -> JSValueRef { JSValueMakeBoolean(context, b) }
  func make(_ s: String) -> JSValueRef {
    let text = JSStringCreateWithCFString(s as CFString)!
    defer { JSStringRelease(text) }
    return JSValueMakeString(context, text)
  }
  func make(utf8 bytes: UnsafeRawBufferPointer) -> JSValueRef {
    let text = makeString(bytes)
    defer { JSStringRelease(text) }
    return JSValueMakeString(context, text)
  }
}

/// Writes JSON straight into bytes. Rows go to JavaScript this way, which is much lighter than one call per value.
struct JSONBytes {
  var bytes: [UInt8] = []
  private static let hex = Array("0123456789abcdef".utf8)

  mutating func raw(_ text: StaticString) { bytes.append(contentsOf: UnsafeBufferPointer(start: text.utf8Start, count: text.utf8CodeUnitCount)) }
  mutating func raw(_ text: String) { bytes.append(contentsOf: text.utf8) }

  mutating func string(_ source: UnsafeBufferPointer<UInt8>) {
    bytes.append(0x22)
    var from = 0
    for i in 0..<source.count {
      let c = source[i]
      if c >= 0x20 && c != 0x22 && c != 0x5c { continue }
      if i > from { bytes.append(contentsOf: source[from..<i]) }
      from = i + 1
      switch c {
      case 0x22: raw("\\\"")
      case 0x5c: raw("\\\\")
      case 0x0a: raw("\\n")
      case 0x0d: raw("\\r")
      case 0x09: raw("\\t")
      default: raw("\\u00"); bytes.append(Self.hex[Int(c >> 4)]); bytes.append(Self.hex[Int(c & 15)])
      }
    }
    if from < source.count { bytes.append(contentsOf: source[from...]) }
    bytes.append(0x22)
  }
  mutating func string(_ text: String) {
    var copy = text
    copy.withUTF8 { string($0) }
  }
}

func json(_ value: Any) -> String {
  guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed, .withoutEscapingSlashes]) else { return "null" }
  return String(decoding: data, as: UTF8.self)
}

func parse(_ text: String) -> Any? { try? JSONSerialization.jsonObject(with: Data(text.utf8), options: .fragmentsAllowed) }
