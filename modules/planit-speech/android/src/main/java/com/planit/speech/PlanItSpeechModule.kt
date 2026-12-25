package com.planit.speech

import android.Manifest
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import expo.modules.interfaces.permissions.PermissionsStatus
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val UNAVAILABLE = "ERR_DICTATION_UNAVAILABLE"
private const val PERMISSION = "ERR_DICTATION_PERMISSION"
private const val LANGUAGE = "ERR_DICTATION_LANGUAGE"

class PlanItSpeechModule : Module() {
  private var current: Dictation? = null
  private val main = Handler(Looper.getMainLooper())

  override fun definition() = ModuleDefinition {
    Name("PlanItSpeech")
    Events("onPartial", "onLevel")

    AsyncFunction("dictateWithContext") { locale: String, hints: List<String>, promise: Promise ->
      current?.cancel()
      val context = appContext.reactContext
      val permissions = appContext.permissions
      if (context == null || permissions == null || !SpeechRecognizer.isRecognitionAvailable(context)) {
        promise.reject(UNAVAILABLE, "Speech recognition is unavailable", null)
        return@AsyncFunction
      }
      val dictation = Dictation(context, promise, { level -> sendEvent("onLevel", mapOf("level" to level)) }) { text, finished ->
        sendEvent("onPartial", mapOf("text" to text, "finished" to finished))
      }
      current = dictation
      permissions.askForPermissions({ result ->
        main.post {
          if (result[Manifest.permission.RECORD_AUDIO]?.status == PermissionsStatus.GRANTED) {
            dictation.start(locale, hints)
          } else {
            dictation.permissionDenied()
          }
        }
      }, Manifest.permission.RECORD_AUDIO)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stop") {
      current?.stopListening()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("cancel") {
      current?.cancel()
    }.runOnQueue(Queues.MAIN)

    // The permission dialog also pauses the activity, so only a running recognizer stops here.
    OnActivityEntersBackground {
      main.post { current?.interrupt() }
    }
    OnDestroy {
      main.post { current?.cancel() }
    }
  }
}

private class Dictation(
  private val context: Context,
  private var promise: Promise?,
  private val onLevel: (Double) -> Unit,
  private val onPartial: (String, Boolean) -> Unit
) : RecognitionListener {
  private val handler = Handler(Looper.getMainLooper())
  private var recognizer: SpeechRecognizer? = null
  private var latest = ""
  private var measuredAt = 0L
  private val startupTimeout = Runnable { finish(null, code = UNAVAILABLE) }

  fun start(locale: String, hints: List<String>) {
    if (promise == null) return
    val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
      putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale)
      putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
      putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
      putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
      putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 3500L)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && hints.isNotEmpty()) {
        putStringArrayListExtra(RecognizerIntent.EXTRA_BIASING_STRINGS, ArrayList(hints.take(50)))
      }
    }
    try {
      val listener = SpeechRecognizer.createSpeechRecognizer(context)
      recognizer = listener
      listener.setRecognitionListener(this)
      handler.postDelayed(startupTimeout, 10000)
      listener.startListening(intent)
    } catch (_: SecurityException) {
      permissionDenied()
    } catch (_: IllegalStateException) {
      finish(null, code = UNAVAILABLE)
    }
  }

  fun permissionDenied() = finish(null, code = PERMISSION)

  fun stopListening() {
    val recognizer = recognizer ?: return cancel()
    handler.removeCallbacks(startupTimeout)
    recognizer.stopListening()
    onPartial(latest, true)
    handler.postDelayed({ finish(listOf(latest), partial = true) }, 4000)
  }

  fun cancel() = finish(emptyList())

  fun interrupt() {
    if (recognizer != null) cancel()
  }

  override fun onReadyForSpeech(params: Bundle?) {
    handler.removeCallbacks(startupTimeout)
    if (promise != null) onPartial("", false)
  }

  override fun onEndOfSpeech() {
    if (promise != null) onPartial(latest, true)
  }

  override fun onPartialResults(partialResults: Bundle?) {
    if (promise == null) return
    handler.removeCallbacks(startupTimeout)
    val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
    if (text.isNullOrBlank()) return
    latest = text
    onPartial(text, false)
  }

  override fun onResults(results: Bundle?) {
    val texts = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION).orEmpty()
    finish(texts.ifEmpty { listOf(latest) })
  }

  override fun onError(error: Int) {
    when {
      latest.isNotEmpty() -> finish(listOf(latest), partial = true)
      error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> finish(emptyList())
      error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> permissionDenied()
      error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> finish(null, code = UNAVAILABLE)
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
        && (error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED || error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE) ->
        finish(null, code = LANGUAGE)
      else -> finish(null)
    }
  }

  override fun onBeginningOfSpeech() = handler.removeCallbacks(startupTimeout)
  // Recognizers usually report about -2 dB in silence and up to 10 dB for loud speech.
  override fun onRmsChanged(rmsdB: Float) {
    val now = SystemClock.elapsedRealtime()
    if (promise == null || now - measuredAt < 70) return
    measuredAt = now
    onLevel(((rmsdB + 2) / 12).coerceIn(0f, 1f).toDouble())
  }
  override fun onBufferReceived(buffer: ByteArray?) = Unit
  override fun onEvent(eventType: Int, params: Bundle?) = Unit

  private fun finish(results: List<String>?, partial: Boolean = false, code: String = "ERR_DICTATION") {
    val promise = promise ?: return
    this.promise = null
    handler.removeCallbacksAndMessages(null)
    recognizer?.destroy()
    recognizer = null
    latest = ""
    if (results == null) {
      promise.reject(code, "Dictation unavailable", null)
    } else {
      promise.resolve(mapOf("results" to results, "partial" to partial))
    }
  }
}
