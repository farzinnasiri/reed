package expo.modules.reedspeech

import android.annotation.TargetApi
import android.content.Context
import android.content.Intent
import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.IOException
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale

private const val UNAVAILABLE = "ERR_LOCAL_SPEECH_UNAVAILABLE"
private const val EMPTY = "ERR_LOCAL_SPEECH_EMPTY"
private const val MODEL_DOWNLOADING = "ERR_LOCAL_SPEECH_MODEL_DOWNLOADING"
private const val BUSY = "ERR_LOCAL_SPEECH_BUSY"
private const val FAILED = "ERR_LOCAL_SPEECH_FAILED"
private const val CANCELED = "ERR_LOCAL_SPEECH_CANCELED"

// Platform errors can contain file paths or speech. Only these stable messages cross the bridge.
private val MESSAGES = mapOf(
  UNAVAILABLE to "On-device transcription is unavailable.",
  EMPTY to "No speech was detected.",
  MODEL_DOWNLOADING to "The on-device speech model is downloading.",
  BUSY to "On-device transcription is busy.",
  FAILED to "On-device transcription failed.",
  CANCELED to "On-device transcription was canceled.",
)

// RecognizerIntent.EXTRA_AUDIO_SOURCE reads raw PCM; these are also its documented defaults.
private const val PCM_RATE = 16_000
private const val CODEC_TIMEOUT_US = 10_000L

/**
 * Transcribes saved Reed clips with Android's on-device recognizer (Android 13+). The audio never
 * leaves the phone: the clip is decoded to 16 kHz mono PCM and streamed through a pipe.
 */
class ReedSpeechModule : Module() {
  private val requests = SpeechRequests()

  override fun definition() = ModuleDefinition {
    Name("ReedSpeech")

    AsyncFunction("transcribe") { id: String, uri: String, promise: Promise ->
      requests.start(appContext.reactContext?.applicationContext, id, uri, promise)
    }

    AsyncFunction("cancel") { id: String ->
      requests.cancel(id)
    }

    OnDestroy { requests.destroy() }
  }
}

// SpeechRecognizer must be used from the main thread, so all request state is confined to it.
private class SpeechRequests {
  private val main = Handler(Looper.getMainLooper())
  private val jobs = HashMap<String, SpeechJob>()
  private var closed = false

  fun start(context: Context?, id: String, uri: String, promise: Promise) {
    main.post {
      if (closed || jobs.containsKey(id)) {
        promise.reject(BUSY, MESSAGES[BUSY], null)
      } else if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
        // Reading a saved file (EXTRA_AUDIO_SOURCE) and segmented sessions need Android 13.
        promise.reject(UNAVAILABLE, MESSAGES[UNAVAILABLE], null)
      } else {
        val job = SpeechJob(context, uri, promise) { jobs.remove(id) }
        jobs[id] = job
        job.begin()
      }
    }
  }

  fun cancel(id: String) {
    main.post { jobs[id]?.fail(CANCELED) }
  }

  fun destroy() {
    main.post {
      closed = true
      jobs.values.toList().forEach { it.fail(CANCELED) }
    }
  }
}

@TargetApi(Build.VERSION_CODES.TIRAMISU)
private class SpeechJob(
  private val context: Context,
  private val uri: String,
  private val promise: Promise,
  private val onSettled: () -> Unit,
) : RecognitionListener {
  private val main = Handler(Looper.getMainLooper())
  private var recognizer: SpeechRecognizer? = null
  // The read end of the pipe. The caller of the recognizer is responsible for closing it.
  private var audio: ParcelFileDescriptor? = null
  private var writer: PcmWriter? = null
  private val segments = mutableListOf<String>()
  private var audioDelivered = false
  private var settled = false

  fun begin() {
    try {
      val path = Uri.parse(uri).takeIf { it.scheme == "file" }?.path
      if (path == null) return fail(FAILED)
      if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) return fail(UNAVAILABLE)
      val pipe = ParcelFileDescriptor.createPipe()
      audio = pipe[0]
      val recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
      this.recognizer = recognizer
      recognizer.setRecognitionListener(this)
      writer = PcmWriter(path, pipe[1]) { decoded -> main.post { onAudioFinished(decoded) } }.also { it.start() }
      recognizer.startListening(recognitionIntent(pipe[0]))
    } catch (_: UnsupportedOperationException) {
      fail(UNAVAILABLE)
    } catch (_: Exception) {
      fail(FAILED)
    }
  }

  fun fail(code: String) = settle { promise.reject(code, MESSAGES[code], null) }

  private fun complete() {
    val text = segments.joinToString(" ").trim()
    if (text.isEmpty()) fail(EMPTY) else settle { promise.resolve(text) }
  }

  private inline fun settle(report: () -> Unit) {
    if (settled) return
    settled = true
    release()
    onSettled()
    report()
  }

  private fun release() {
    writer?.stopWriting()
    writer = null
    recognizer?.let {
      runCatching { it.cancel() }
      runCatching { it.destroy() }
    }
    recognizer = null
    // Closing the read end also unblocks a writer still waiting on the pipe.
    runCatching { audio?.close() }
    audio = null
  }

  private fun onAudioFinished(decoded: Boolean) {
    if (settled) return
    if (decoded) audioDelivered = true else fail(FAILED)
  }

  private fun languageIntent() = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
    putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag())
  }

  private fun recognitionIntent(source: ParcelFileDescriptor) = languageIntent().apply {
    putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
    putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
    putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, source)
    putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
    putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
    putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, PCM_RATE)
    // A plain session stops at the first pause. This one returns segments and ends only when the
    // audio source is closed, which the writer does after the last decoded sample.
    putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_AUDIO_SOURCE)
  }

  private fun appendBest(results: Bundle) {
    results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim()
      ?.takeIf { it.isNotEmpty() }?.let(segments::add)
  }

  override fun onSegmentResults(segmentResults: Bundle) = appendBest(segmentResults)

  override fun onEndOfSegmentedSession() = complete()

  override fun onResults(results: Bundle?) {
    // Only a recognizer without segmented sessions reports here, and it may have stopped at the
    // first pause. Accept it only when the whole clip was delivered; never return a silent cut.
    results?.let(::appendBest)
    if (audioDelivered) complete() else fail(UNAVAILABLE)
  }

  override fun onError(error: Int) {
    when (error) {
      SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
        if (segments.isNotEmpty()) complete() else fail(EMPTY)
      SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> {
        // Supported but not installed yet: ask the system to fetch it. The saved clip can be retried.
        runCatching { recognizer?.triggerModelDownload(languageIntent()) }
        fail(MODEL_DOWNLOADING)
      }
      SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED -> fail(UNAVAILABLE)
      SpeechRecognizer.ERROR_RECOGNIZER_BUSY, SpeechRecognizer.ERROR_TOO_MANY_REQUESTS -> fail(BUSY)
      else -> fail(FAILED)
    }
  }

  override fun onReadyForSpeech(params: Bundle?) {}
  override fun onBeginningOfSpeech() {}
  override fun onRmsChanged(rmsdB: Float) {}
  override fun onBufferReceived(buffer: ByteArray?) {}
  override fun onEndOfSpeech() {}
  override fun onPartialResults(partialResults: Bundle?) {}
  override fun onEvent(eventType: Int, params: Bundle?) {}
}

/** Decodes the saved clip and writes 16 kHz mono 16-bit PCM into the pipe, then closes it. */
private class PcmWriter(
  private val path: String,
  private val sink: ParcelFileDescriptor,
  private val onFinished: (decoded: Boolean) -> Unit,
) : Thread("ReedSpeechPcm") {
  @Volatile private var stopped = false

  fun stopWriting() {
    stopped = true
  }

  override fun run() {
    val decoded = try {
      ParcelFileDescriptor.AutoCloseOutputStream(sink).use { decode(it) }
      !stopped
    } catch (_: Exception) {
      false
    }
    onFinished(decoded)
  }

  private fun decode(out: OutputStream) {
    val extractor = MediaExtractor()
    var codec: MediaCodec? = null
    try {
      extractor.setDataSource(path)
      val track = (0 until extractor.trackCount).firstOrNull {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
      } ?: throw IOException("No audio track")
      extractor.selectTrack(track)
      val format = extractor.getTrackFormat(track)
      val decoder = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
      codec = decoder
      decoder.configure(format, null, null, 0)
      decoder.start()
      var pcm = PcmFormat.of(format)
      val resampler = Resampler()
      val info = MediaCodec.BufferInfo()
      var inputDone = false
      while (!stopped) {
        if (!inputDone) {
          val input = decoder.dequeueInputBuffer(CODEC_TIMEOUT_US)
          if (input >= 0) {
            val size = extractor.readSampleData(decoder.getInputBuffer(input)!!, 0)
            if (size < 0) {
              decoder.queueInputBuffer(input, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
              inputDone = true
            } else {
              decoder.queueInputBuffer(input, 0, size, extractor.sampleTime, 0)
              extractor.advance()
            }
          }
        }
        val output = decoder.dequeueOutputBuffer(info, CODEC_TIMEOUT_US)
        if (output == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
          pcm = PcmFormat.of(decoder.outputFormat)
        } else if (output >= 0) {
          val buffer = decoder.getOutputBuffer(output)
          if (buffer != null && info.size > 0) {
            buffer.position(info.offset)
            buffer.limit(info.offset + info.size)
            out.write(resampler.convert(buffer.slice().order(ByteOrder.nativeOrder()), pcm))
          }
          decoder.releaseOutputBuffer(output, false)
          if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) return
        }
      }
    } finally {
      codec?.let {
        runCatching { it.stop() }
        runCatching { it.release() }
      }
      extractor.release()
    }
  }
}

private data class PcmFormat(val sampleRate: Int, val channels: Int, val float: Boolean) {
  companion object {
    fun of(format: MediaFormat) = PcmFormat(
      sampleRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE),
      channels = maxOf(1, format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)),
      float = format.containsKey(MediaFormat.KEY_PCM_ENCODING) &&
        format.getInteger(MediaFormat.KEY_PCM_ENCODING) == AudioFormat.ENCODING_PCM_FLOAT,
    )
  }
}

/**
 * Streaming downmix and linear resample to 16 kHz. Reed records at 16 kHz on Android, so this is
 * normally a pass-through; linear interpolation is enough for the occasional other rate.
 */
private class Resampler {
  // Next output position in source samples; index 0 is `previous` once primed.
  private var position = 0.0
  private var previous = 0f
  private var primed = false

  fun convert(buffer: ByteBuffer, format: PcmFormat): ByteArray {
    val mono = downmix(buffer, format)
    if (mono.isEmpty()) return ByteArray(0)
    val step = format.sampleRate.toDouble() / PCM_RATE
    val offset = if (primed) 1 else 0
    val last = mono.size - 1 + offset
    fun at(index: Int) = if (index < offset) previous else mono[index - offset]
    val out = ByteBuffer.allocate(((last + 1) / step + 2).toInt() * 2).order(ByteOrder.LITTLE_ENDIAN)
    while (position < last) {
      val index = position.toInt()
      val fraction = (position - index).toFloat()
      val sample = at(index) + (at(index + 1) - at(index)) * fraction
      out.putShort((sample.coerceIn(-1f, 1f) * Short.MAX_VALUE).toInt().toShort())
      position += step
    }
    previous = at(last)
    primed = true
    position -= last
    return out.array().copyOf(out.position())
  }

  private fun downmix(buffer: ByteBuffer, format: PcmFormat): FloatArray {
    val channels = format.channels
    return if (format.float) {
      val samples = buffer.asFloatBuffer()
      FloatArray(samples.remaining() / channels) { frame ->
        var sum = 0f
        for (channel in 0 until channels) sum += samples.get(frame * channels + channel)
        sum / channels
      }
    } else {
      val samples = buffer.asShortBuffer()
      FloatArray(samples.remaining() / channels) { frame ->
        var sum = 0f
        for (channel in 0 until channels) sum += samples.get(frame * channels + channel) / 32768f
        sum / channels
      }
    }
  }
}
