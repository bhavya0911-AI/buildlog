import AppKit

signal(SIGPIPE, SIG_IGN)
setvbuf(stdout, nil, _IOLBF, 0)

// macOS's text helpers would change what you type. Buildlog never had them.
UserDefaults.standard.register(defaults: [
  "WebContinuousSpellCheckingEnabled": false, "WebGrammarCheckingEnabled": false, "WebAutomaticSpellingCorrectionEnabled": false,
  "WebAutomaticQuoteSubstitutionEnabled": false, "WebAutomaticDashSubstitutionEnabled": false, "WebAutomaticTextReplacementEnabled": false, "WebAutomaticLinkDetectionEnabled": false,
  "NSAutomaticQuoteSubstitutionEnabled": false, "NSAutomaticDashSubstitutionEnabled": false, "NSAutomaticPeriodSubstitutionEnabled": false, "NSAutomaticCapitalizationEnabled": false,
  "NSAutomaticSpellingCorrectionEnabled": false, "NSAutomaticTextCompletionEnabled": false, "ApplePressAndHoldEnabled": true,
])

let app = NSApplication.shared
app.setActivationPolicy(.regular)

// One Buildlog at a time, so two never write to the same database. A test folder has its own.
let others = NSRunningApplication.runningApplications(withBundleIdentifier: Bundle.main.bundleIdentifier ?? "").filter { $0.processIdentifier != getpid() }
if ProcessInfo.processInfo.environment["BUILDLOG_DATA_DIR"] == nil, let other = others.first {
  other.activate()
  exit(0)
}
let delegate = App()
app.delegate = delegate
app.run()
