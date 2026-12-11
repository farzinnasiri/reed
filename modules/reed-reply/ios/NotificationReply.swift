import Foundation

/// A reply typed into one of Reed's notifications, with the key that came in that notification
/// (convex/notificationReplies.ts).
struct NotificationReply: Sendable {
  let id: String
  let profileId: String
  let text: String
  let key: String
  let url: URL

  /// Expo puts a push's data under `body`.
  init?(userInfo: [AnyHashable: Any], text: String) {
    let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty,
      let data = userInfo["body"] as? [String: Any],
      let id = data["replyId"] as? String,
      let profileId = data["profileId"] as? String,
      let key = data["replyKey"] as? String,
      let url = (data["replyUrl"] as? String).flatMap(URL.init(string:))
    else { return nil }
    self.id = id
    self.profileId = profileId
    self.text = text
    self.key = key
    self.url = url
  }

  /// Puts it in the chat. Sending the same one again changes nothing.
  func send() async -> Bool {
    var request = URLRequest(url: url, timeoutInterval: 20)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try? JSONEncoder().encode(["key": key, "text": text])
    let answer = try? await URLSession.shared.data(for: request)
    return (answer?.1 as? HTTPURLResponse)?.statusCode == 204
  }
}

/// Replies kept on the phone until they are in the chat.
enum UnsentReplies {
  private static let storageKey = "reed.unsentReplies"
  private static let lock = NSLock()

  static var all: [[String: String]] {
    lock.lock()
    defer { lock.unlock() }
    return read()
  }

  static func add(_ reply: NotificationReply) {
    lock.lock()
    defer { lock.unlock() }
    write(read().filter { $0["id"] != reply.id } + [["id": reply.id, "profileId": reply.profileId, "text": reply.text]])
  }

  static func remove(id: String) {
    lock.lock()
    defer { lock.unlock() }
    write(read().filter { $0["id"] != id })
  }

  private static func read() -> [[String: String]] {
    UserDefaults.standard.array(forKey: storageKey) as? [[String: String]] ?? []
  }

  private static func write(_ replies: [[String: String]]) {
    UserDefaults.standard.set(replies, forKey: storageKey)
  }
}
