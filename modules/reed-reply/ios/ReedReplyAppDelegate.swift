import ExpoModulesCore
import ExpoNotifications
import UIKit
import UserNotifications

// iOS wakes Reed for a few seconds to take a reply, and does not start JavaScript if the app was
// closed. So the reply is sent from here.

public final class ReedReplyAppDelegate: ExpoAppDelegateSubscriber {
  public func subscriberDidRegister() {
    NotificationCenterManager.shared.addDelegate(ReplySender())
  }
}

private final class ReplySender: NotificationDelegate {
  func didReceive(_ response: UNNotificationResponse, completionHandler: @escaping () -> Void) -> Bool {
    guard let response = response as? UNTextInputNotificationResponse,
      response.actionIdentifier == "reply",
      let reply = NotificationReply(userInfo: response.notification.request.content.userInfo, text: response.userText)
    else { return false }

    // Kept first: if iOS stops us half way, the app sends it when it opens.
    UnsentReplies.add(reply)
    Task { await send(reply) }
    return true
  }
}

@MainActor
private func send(_ reply: NotificationReply) async {
  // iOS counts the notification as dealt with already; this asks for the time to finish.
  let time = BackgroundTime()
  if await reply.send() {
    UnsentReplies.remove(id: reply.id)
  } else {
    let content = UNMutableNotificationContent()
    content.title = "Not sent yet"
    content.body = "Your reply goes to Reed when you open the app."
    content.userInfo = ["screen": "reed"]
    try? await UNUserNotificationCenter.current().add(
      UNNotificationRequest(identifier: "reply-\(reply.id)", content: content, trigger: nil)
    )
  }
  time.end()
}

@MainActor
private final class BackgroundTime {
  private var id = UIBackgroundTaskIdentifier.invalid

  init() {
    id = UIApplication.shared.beginBackgroundTask(withName: "reed.reply") { [weak self] in self?.end() }
  }

  func end() {
    guard id != .invalid else { return }
    UIApplication.shared.endBackgroundTask(id)
    id = .invalid
  }
}
