import AppKit
import SwiftUI

/// Phase 6: tells Mac users about the cross-platform ReleaseDock (design-preview/swift-new-app-notice.html).
/// Shown on launch at most once a day until the user downloads it or chooses Don't Show Again;
/// "Get the New ReleaseDock…" in the app menu always opens it.
enum NewAppNotice {
    static let downloadURL = URL(string: "https://github.com/mahbubur001/releasedock/releases/tag/desktop-v0.4.0")!
    static let newAppBundleIdentifier = "com.releasedock.desktop"

    private static let dismissedKey = "NewAppNoticeDismissed"
    private static let lastShownKey = "NewAppNoticeLastShown"

    static func shouldShowOnLaunch(defaults: UserDefaults = .standard, now: Date = Date()) -> Bool {
        if defaults.bool(forKey: dismissedKey) { return false }
        if !NSRunningApplication.runningApplications(withBundleIdentifier: newAppBundleIdentifier).isEmpty { return false }
        if let last = defaults.object(forKey: lastShownKey) as? Date, now.timeIntervalSince(last) < 24 * 60 * 60 {
            return false
        }
        return true
    }

    static func markShown(defaults: UserDefaults = .standard) {
        defaults.set(Date(), forKey: lastShownKey)
    }

    static func dismissForever(defaults: UserDefaults = .standard) {
        defaults.set(true, forKey: dismissedKey)
    }
}

struct NewAppNoticeView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 14) {
                Image(nsImage: NSApplication.shared.applicationIconImage)
                    .resizable()
                    .frame(width: 56, height: 56)
                VStack(alignment: .leading, spacing: 6) {
                    Text("The new ReleaseDock is ready")
                        .font(.headline)
                    Text("ReleaseDock 0.4 is a new app for Mac, Windows and Linux. It uses the same products, release history and saved passwords as this one, so there is nothing to move.")
                        .fixedSize(horizontal: false, vertical: true)
                    Text("This version still works, but it won't get new features.")
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            VStack(alignment: .leading, spacing: 4) {
                Text("1. Download ReleaseDock 0.4 and open the .dmg.")
                Text("2. Drag ReleaseDock to Applications and choose **Replace**.")
                Text("3. Open it. \(Text("macOS may ask once whether it can use each saved password: choose Always Allow.").foregroundColor(.secondary))")
            }
            .fixedSize(horizontal: false, vertical: true)
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 8))
            .padding(.leading, 70)

            HStack {
                Button("Don't Show Again") {
                    NewAppNotice.dismissForever()
                    dismiss()
                }
                Spacer()
                Button("Later") { dismiss() }
                    .keyboardShortcut(.cancelAction)
                Button("Download the New App") {
                    openURL(NewAppNotice.downloadURL)
                    NewAppNotice.dismissForever()
                    dismiss()
                }
                .keyboardShortcut(.defaultAction)
            }
        }
        .padding(22)
        .frame(width: 500)
    }
}
