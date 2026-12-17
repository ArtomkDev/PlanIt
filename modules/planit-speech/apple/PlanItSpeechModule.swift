import AVFoundation
import ExpoModulesCore
import Speech

public final class PlanItSpeechModule: Module {
    private var current: Dictation?

    public func definition() -> ModuleDefinition {
        Name("PlanItSpeech")
        Events("onPartial")

        AsyncFunction("dictateWithContext") { (locale: String, hints: [String], promise: Promise) in
            self.current?.cancel()
            let dictation = Dictation(promise: promise, hints: hints) { [weak self] text in
                self?.sendEvent("onPartial", ["text": text])
            }
            self.current = dictation
            dictation.start(locale: locale)
        }.runOnQueue(.main)

        AsyncFunction("stop") {
            self.current?.stopListening()
        }.runOnQueue(.main)

        AsyncFunction("dictate") { (locale: String, promise: Promise) in
            self.current?.cancel()
            let dictation = Dictation(promise: promise)
            self.current = dictation
            dictation.start(locale: locale)
        }.runOnQueue(.main)

        AsyncFunction("cancel") {
            self.current?.cancel()
        }.runOnQueue(.main)

        OnAppEntersBackground {
            DispatchQueue.main.async { self.current?.cancel() }
        }
        OnDestroy {
            let dictation = self.current
            DispatchQueue.main.async { dictation?.cancel() }
        }
    }
}

private final class Dictation {
    private var promise: Promise?
    private var engine: AVAudioEngine?
    private var recognizer: SFSpeechRecognizer?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var silence: Timer?
    private var deadline: Timer?
    private var latest = ""

    private let hints: [String]
    private let onPartial: ((String) -> Void)?

    init(promise: Promise, hints: [String] = [], onPartial: ((String) -> Void)? = nil) {
        self.hints = hints
        self.onPartial = onPartial
        self.promise = promise
    }

    func start(locale: String) {
        SFSpeechRecognizer.requestAuthorization { [weak self] status in
            DispatchQueue.main.async {
                guard let self, self.promise != nil else { return }
                guard status == .authorized else { return self.finish(nil) }
                AVAudioSession.sharedInstance().requestRecordPermission { [weak self] allowed in
                    DispatchQueue.main.async {
                        guard let self, self.promise != nil else { return }
                        guard allowed else { return self.finish(nil) }
                        self.listen(locale: locale)
                    }
                }
            }
        }
    }

    private func listen(locale: String) {
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: locale)),
              recognizer.isAvailable else { return finish(nil) }
        self.recognizer = recognizer
        let audio = AVAudioSession.sharedInstance()
        do {
            try audio.setCategory(.record, mode: .measurement)
            try audio.setActive(true)
            let engine = AVAudioEngine()
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard format.channelCount > 0, format.sampleRate > 0 else {
                try? audio.setActive(false, options: .notifyOthersOnDeactivation)
                return finish(nil)
            }
            let request = SFSpeechAudioBufferRecognitionRequest()
            request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
            if request.requiresOnDeviceRecognition {
                request.contextualStrings = hints
            }
            request.shouldReportPartialResults = true
            self.request = request
            self.engine = engine
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
                request.append(buffer)
            }
            task = recognizer.recognitionTask(with: request) { [weak self] result, error in
                DispatchQueue.main.async {
                    guard let self, self.promise != nil else { return }
                    if let result {
                        self.latest = result.bestTranscription.formattedString
                        if result.isFinal {
                            let alternatives = result.transcriptions.dropFirst().prefix(2).map { $0.formattedString }
                            return self.finish(self.latest, alternatives: alternatives)
                        }
                        self.onPartial?(self.latest)
                        guard self.engine != nil else { return }
                        self.silence?.invalidate()
                        self.silence = Timer.scheduledTimer(withTimeInterval: 3.5, repeats: false) { [weak self] _ in
                            self?.stopListening()
                        }
                    }
                    if error != nil {
                        self.finish(self.onPartial != nil && !self.latest.isEmpty ? self.latest : nil, partial: true)
                    }
                }
            }
            try engine.start()
            deadline = Timer.scheduledTimer(withTimeInterval: 55, repeats: false) { [weak self] _ in
                self?.stopListening()
            }
        } catch {
            finish(nil)
        }
    }

    func stopListening() {
        guard promise != nil else { return }
        guard engine != nil else {
            if task == nil { cancel() }
            return
        }
        stopAudio()
        deadline?.invalidate()
        deadline = Timer.scheduledTimer(withTimeInterval: 4, repeats: false) { [weak self] _ in
            guard let self else { return }
            self.finish(self.latest.isEmpty ? nil : self.latest, partial: true)
        }
    }

    private func stopAudio() {
        silence?.invalidate()
        guard let engine else { return }
        self.engine = nil
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        request?.endAudio()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    func cancel() { finish("") }

    private func finish(_ text: String?, alternatives: [String] = [], partial: Bool = false) {
        guard let promise else { return }
        self.promise = nil
        deadline?.invalidate()
        stopAudio()
        task?.cancel()
        task = nil
        request = nil
        recognizer = nil
        latest = ""
        guard let text else {
            promise.reject("ERR_DICTATION", "Dictation unavailable")
            return
        }
        if onPartial != nil {
            promise.resolve(["results": [text] + alternatives, "partial": partial] as [String: Any])
        } else {
            promise.resolve(text)
        }
    }
}
