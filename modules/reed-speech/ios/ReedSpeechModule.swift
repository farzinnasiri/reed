import ExpoModulesCore
import AVFoundation
import Speech

public final class ReedSpeechModule: Module {
  private let requests = SpeechRequests()

  public func definition() -> ModuleDefinition {
    let requests = self.requests
    Name("ReedSpeech")

    // Promise closures on one serial queue register a request before its cancel can run.
    AsyncFunction("transcribe") { (id: String, uri: String, promise: Promise) in
      requests.start(id: id, uri: uri, promise: promise)
    }.runOnQueue(requests.queue)

    AsyncFunction("cancel") { (id: String) in
      requests.cancel(id: id)
    }.runOnQueue(requests.queue)

    OnDestroy { requests.destroy() }
  }
}

// All mutable state is confined to queue, including completion and teardown.
private final class SpeechRequests: @unchecked Sendable {
  let queue = DispatchQueue(label: "reed.speech.requests")
  private var tasks: [String: Task<Void, Never>] = [:]
  private var closed = false

  func start(id: String, uri: String, promise: Promise) {
    guard !closed, tasks[id] == nil else {
      promise.reject("ERR_LOCAL_SPEECH_BUSY", "On-device transcription is busy.")
      return
    }
    tasks[id] = Task {
      defer { queue.async { self.tasks[id] = nil } }
      do {
        try Task.checkCancellation()
        guard #available(iOS 26.0, *) else { throw LocalSpeechError.unavailable }
        let text = try await transcribeFile(uri: uri)
        try Task.checkCancellation()
        promise.resolve(text)
      } catch is CancellationError {
        promise.reject("ERR_LOCAL_SPEECH_CANCELED", "On-device transcription was canceled.")
      } catch LocalSpeechError.emptyTranscript {
        promise.reject("ERR_LOCAL_SPEECH_EMPTY", "No speech was detected.")
      } catch LocalSpeechError.unavailable {
        promise.reject("ERR_LOCAL_SPEECH_UNAVAILABLE", "On-device transcription is unavailable.")
      } catch {
        // Platform errors can contain file paths or speech. Only a stable error crosses the bridge.
        promise.reject("ERR_LOCAL_SPEECH_FAILED", "On-device transcription failed.")
      }
    }
  }

  func cancel(id: String) {
    tasks[id]?.cancel()
  }

  func destroy() {
    queue.async {
      self.closed = true
      self.tasks.values.forEach { $0.cancel() }
      self.tasks.removeAll()
    }
  }
}

private enum LocalSpeechError: Error {
  case unavailable, invalidFile, emptyTranscript
}

@available(iOS 26.0, *)
private func transcribeFile(uri: String) async throws -> String {
  guard SpeechTranscriber.isAvailable else { throw LocalSpeechError.unavailable }
  guard let url = URL(string: uri), url.isFileURL else { throw LocalSpeechError.invalidFile }
  let preferred = Locale(identifier: Locale.preferredLanguages.first ?? Locale.current.identifier)
  guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: preferred) else {
    throw LocalSpeechError.unavailable
  }
  try Task.checkCancellation()
  let transcriber = SpeechTranscriber(locale: locale, preset: .transcription)

  // The system shares these language models between apps; audio stays on this device.
  // Only saved user recordings reach this path; there is no eager model download on app launch.
  if let installation = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
    try await withTaskCancellationHandler {
      try await installation.downloadAndInstall()
    } onCancel: {
      installation.progress.cancel()
    }
  }
  try Task.checkCancellation()
  let analyzer = SpeechAnalyzer(modules: [transcriber])
  return try await withTaskCancellationHandler {
    do {
      let file = try AVAudioFile(forReading: url)
      // File analysis performs format conversion and closes the result stream after the final audio.
      try await analyzer.start(inputAudioFile: file, finishAfterFile: true)
      var text = ""
      for try await result in transcriber.results {
        try Task.checkCancellation()
        if result.isFinal { text += String(result.text.characters) }
      }
      try Task.checkCancellation()
      let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !trimmed.isEmpty else { throw LocalSpeechError.emptyTranscript }
      return trimmed
    } catch {
      await analyzer.cancelAndFinishNow()
      throw error
    }
  } onCancel: {
    Task { await analyzer.cancelAndFinishNow() }
  }
}
