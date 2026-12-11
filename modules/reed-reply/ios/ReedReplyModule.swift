import ExpoModulesCore

public final class ReedReplyModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ReedReply")

    Function("unsent") { UnsentReplies.all }

    Function("sent") { (id: String) in
      UnsentReplies.remove(id: id)
    }
  }
}
