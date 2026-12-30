import Accelerate
import AVFoundation
import ExpoModulesCore
import Speech
import UIKit

public final class PlanItSpeechModule: Module {
    private var current: Dictation?
    private var assistantHold: AssistantTabHold?

    public func definition() -> ModuleDefinition {
        Name("PlanItSpeech")
        Events("onPartial", "onAssistantHold", "onLevel")

        AsyncFunction("setAssistantTab") { (index: Int?) in
            MainActor.assumeIsolated {
                self.assistantHold?.detach()
                self.assistantHold = index.map { index in
                    AssistantTabHold(index: index) { [weak self] in
                        self?.sendEvent("onAssistantHold", [:])
                    }
                }
            }
        }.runOnQueue(.main)

        AsyncFunction("dictateWithContext") { (locale: String, hints: [String], promise: Promise) in
            self.current?.cancel()
            let dictation = Dictation(promise: promise, hints: hints, onLevel: { [weak self] level in
                self?.sendEvent("onLevel", ["level": level])
            }) { [weak self] text, finished in
                self?.sendEvent("onPartial", ["text": text, "finished": finished] as [String: Any])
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
            let hold = self.assistantHold
            DispatchQueue.main.async {
                hold?.detach()
                dictation?.cancel()
            }
        }
    }
}

// The native tab controller has no long-press event. Only accept touches on the
// assistant item, even when the system moves the separate create control.
@MainActor
private final class AssistantTabHold: NSObject, UIGestureRecognizerDelegate {
    private let index: Int
    private let onHold: () -> Void
    private let gesture = UILongPressGestureRecognizer()

    init(index: Int, onHold: @escaping () -> Void) {
        self.index = index
        self.onHold = onHold
        super.init()
        gesture.minimumPressDuration = 0.35
        gesture.delegate = self
        gesture.addTarget(self, action: #selector(held))
        Utilities.keyWindow()?.addGestureRecognizer(gesture)
    }

    func detach() {
        gesture.view?.removeGestureRecognizer(gesture)
    }

    @objc private func held() {
        if gesture.state == .began { onHold() }
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        var view = touch.view
        while let current = view, !(current is UITabBar) { view = current.superview }
        guard let bar = view as? UITabBar, let items = bar.items,
              items.indices.contains(index), items[index].isEnabled else { return false }
        let frame = items[index].accessibilityFrame
        if !frame.isEmpty {
            return frame.contains(UIAccessibility.convertToScreenCoordinates(
                CGRect(origin: touch.location(in: bar), size: .zero), in: bar).origin)
        }

        // Some layouts expose the hit regions only through the grouped controls.
        var ancestor = touch.view
        while let button = ancestor, button !== bar {
            if button is UIControl, let parent = button.superview {
                let buttons = parent.subviews.compactMap { $0 as? UIControl }
                    .filter { !$0.isHidden && $0.isEnabled && !$0.bounds.isEmpty }
                    .sorted { $0.frame.midX < $1.frame.midX }
                if buttons.count == items.count || buttons.count == items.count - 1,
                   buttons.indices.contains(index) {
                    let rtl = bar.effectiveUserInterfaceLayoutDirection == .rightToLeft
                    return buttons[rtl ? buttons.count - index - 1 : index] === button
                }
            }
            ancestor = button.superview
        }
        return false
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
    private let onLevel: ((Double) -> Void)?
    private let onPartial: ((String, Bool) -> Void)?

    init(promise: Promise, hints: [String] = [], onLevel: ((Double) -> Void)? = nil,
         onPartial: ((String, Bool) -> Void)? = nil) {
        self.hints = hints
        self.onLevel = onLevel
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
            let onLevel = self.onLevel
            var measured = 0.0
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
                request.append(buffer)
                guard let onLevel else { return }
                measured += Double(buffer.frameLength) / format.sampleRate
                guard measured >= 0.07 else { return }
                measured = 0
                let level = Dictation.level(of: buffer)
                DispatchQueue.main.async { onLevel(level) }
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
                        self.onPartial?(self.latest, self.engine == nil)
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
            onPartial?("", false)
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
        onPartial?(latest, true)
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

    // Maps speech loudness, roughly -50 dB to -10 dB, to 0...1 for the composer waveform.
    private static func level(of buffer: AVAudioPCMBuffer) -> Double {
        guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
        var rms: Float = 0
        vDSP_rmsqv(samples, 1, &rms, vDSP_Length(buffer.frameLength))
        let decibels = 20 * log10(max(rms, 0.000_01))
        return Double(min(1, max(0, (decibels + 50) / 40)))
    }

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
