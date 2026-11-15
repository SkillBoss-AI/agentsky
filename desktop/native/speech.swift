import AVFoundation
import CoreAudio
import Foundation
import Speech

func micState() -> String {
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: return "granted"
    case .denied: return "denied"
    case .restricted: return "restricted"
    case .notDetermined: return "not-determined"
    @unknown default: return "unknown"
    }
}

func speechState() -> String {
    switch SFSpeechRecognizer.authorizationStatus() {
    case .authorized: return "granted"
    case .denied: return "denied"
    case .restricted: return "restricted"
    case .notDetermined: return "not-determined"
    @unknown default: return "unknown"
    }
}

/// Names the person says to their agents that a general recogniser would spell wrong,
/// and the person's own words from Settings (`--vocabulary`, one per line).
var contextualWords: [String] {
    [Brand.productName, "Claude", "Claude Code", "Codex", "Cursor", "Hermes", "GitHub", "PR", "API", "MCP", "Tycoon", "SkillBoss"]
        + option("vocabulary", "").split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
}

/// The system's default microphone.
func defaultInputID() -> AudioDeviceID? {
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDefaultInputDevice, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var id = AudioDeviceID(0)
    var size = UInt32(MemoryLayout<AudioDeviceID>.size)
    return AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &id) == noErr ? id : nil
}

/// A device's string property (its UID or its name).
func audioString(_ id: AudioDeviceID, _ selector: AudioObjectPropertySelector) -> String? {
    var address = AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var value: Unmanaged<CFString>?
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    let status = withUnsafeMutablePointer(to: &value) { AudioObjectGetPropertyData(id, &address, 0, nil, &size, $0) }
    guard status == noErr, let value else { return nil }
    return value.takeRetainedValue() as String
}

struct InputDevice {
    let id: AudioDeviceID
    let uid: String
    let name: String
}

/// The Mac's microphones: every audio device with at least one input channel.
func inputDevices() -> [InputDevice] {
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDevices, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size) == noErr else { return [] }
    var ids = [AudioDeviceID](repeating: 0, count: Int(size) / MemoryLayout<AudioDeviceID>.size)
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &ids) == noErr else { return [] }
    return ids.compactMap { id in
        var streams = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyStreamConfiguration, mScope: kAudioDevicePropertyScopeInput, mElement: kAudioObjectPropertyElementMain)
        var bytes: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(id, &streams, 0, nil, &bytes) == noErr, bytes > 0 else { return nil }
        let list = UnsafeMutableRawPointer.allocate(byteCount: Int(bytes), alignment: MemoryLayout<AudioBufferList>.alignment)
        defer { list.deallocate() }
        guard AudioObjectGetPropertyData(id, &streams, 0, nil, &bytes, list) == noErr else { return nil }
        let buffers = UnsafeMutableAudioBufferListPointer(list.assumingMemoryBound(to: AudioBufferList.self))
        guard buffers.reduce(0, { $0 + Int($1.mNumberChannels) }) > 0 else { return nil }
        guard let uid = audioString(id, kAudioDevicePropertyDeviceUID), let name = audioString(id, kAudioObjectPropertyName) else { return nil }
        return InputDevice(id: id, uid: uid, name: name)
    }
}

func runInputs() {
    let fallback = defaultInputID()
    emit(["type": "inputs", "devices": inputDevices().map { ["uid": $0.uid, "name": $0.name, "isDefault": $0.id == fallback] }])
}

/// Points the engine's input at the microphone the person chose (`--device <uid>`).
/// A chosen microphone that is no longer connected leaves the Mac's default in
/// place and says so once, quietly; the take goes on.
func chooseInput(_ engine: AVAudioEngine) {
    let uid = option("device", "")
    guard !uid.isEmpty else { return }
    guard let device = inputDevices().first(where: { $0.uid == uid }), var id = Optional(device.id),
          let unit = engine.inputNode.audioUnit else {
        emit(["type": "notice", "code": "device_missing", "message": "The microphone chosen in Settings isn't connected, so this take used the Mac's default."])
        return
    }
    let status = AudioUnitSetProperty(unit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 0, &id, UInt32(MemoryLayout<AudioDeviceID>.size))
    if status != noErr {
        emit(["type": "notice", "code": "device_missing", "message": "Couldn't use \(device.name), so this take used the Mac's default microphone."])
    }
}

/// The input's loudness as the level meter shows it, 0 to 1.
func loudness(_ buffer: AVAudioPCMBuffer) -> Float? {
    guard let data = buffer.floatChannelData?[0] else { return nil }
    let frames = Int(buffer.frameLength)
    guard frames > 0 else { return nil }
    var sum: Float = 0
    for i in 0..<frames { sum += data[i] * data[i] }
    let rms = sqrt(sum / Float(frames))
    let db = 20 * log10(max(rms, 0.000_01))
    return max(0, min(1, (db + 55) / 45))
}

/// One take: the microphone stays open until `stopListening`, and the recogniser
/// is restarted under it whenever a request ends by itself (Apple's server ends
/// one after about a minute, and either side ends one after a long pause), so a
/// take is not cut short. What each request heard is kept, and every `partial`
/// carries the whole take so far.
final class Dictation {
    private let engine = AVAudioEngine()
    private let requestLock = NSLock()
    private var _request: SFSpeechAudioBufferRecognitionRequest?
    /// The open request, swapped on the main queue between segments while the audio thread appends to it.
    private var request: SFSpeechAudioBufferRecognitionRequest? {
        get { requestLock.lock(); defer { requestLock.unlock() }; return _request }
        set { requestLock.lock(); _request = newValue; requestLock.unlock() }
    }
    private var task: SFSpeechRecognitionTask?
    private let recognizer: SFSpeechRecognizer
    private var committed = ""
    private var current = ""
    private var listening = false
    private var finished = false
    private var segment = 0
    private var lastLevelAt = Date.distantPast
    private var segmentStartedAt = Date()
    private var lastHeardAt = Date()
    private let loudLock = NSLock()
    private var _lastLoudAt = Date()
    /// When the input was last louder than the room, written on the audio thread.
    private var lastLoudAt: Date {
        get { loudLock.lock(); defer { loudLock.unlock() }; return _lastLoudAt }
        set { loudLock.lock(); _lastLoudAt = newValue; loudLock.unlock() }
    }
    private var floor: Float = 0.2
    private var rotation: Timer?

    /// `onDeviceOnly` refuses to recognise at all rather than sending the audio
    /// to Apple's servers. Dictation is the person's own voice and their own
    /// choice, so it keeps the default; a call has someone else on it, and
    /// "Notes stay on this Mac" has to be true for every language, not only the
    /// ones that happen to have a local model.
    private let onDeviceOnly: Bool

    init(locale: String, onDeviceOnly: Bool = false) {
        guard let r = SFSpeechRecognizer(locale: Locale(identifier: locale)) else {
            fail("no_recognizer", "This Mac can't dictate in \(locale).")
        }
        if onDeviceOnly, r.supportsOnDeviceRecognition == false {
            fail("no_on_device_model",
                 "This Mac has no on-device speech model for \(locale), and a call is not sent to a server.")
        }
        self.onDeviceOnly = onDeviceOnly
        recognizer = r
    }

    private var text: String { join(committed, current) }

    /// A sentence the recogniser closed on a pause, ended with a full stop when it has none.
    private func sealed(_ sentence: String) -> String {
        guard let last = sentence.last, !"。！？.!?…，,;；:：".contains(last) else { return sentence }
        let cjk = last.unicodeScalars.contains { (0x3000...0x9FFF).contains($0.value) }
        return sentence + (cjk ? "。" : ".")
    }

    private func join(_ a: String, _ b: String) -> String {
        if a.isEmpty { return b }
        if b.isEmpty { return a }
        // Chinese and Japanese run on without a space; other scripts get one.
        let cjk: (Character) -> Bool = { ch in ch.unicodeScalars.contains { (0x3000...0x9FFF).contains($0.value) || (0xFF00...0xFFEF).contains($0.value) } }
        if let last = a.last, let first = b.first, cjk(last) || cjk(first) { return a + b }
        return a + " " + b
    }

    /// Plays a recording into the take at its own pace instead of the microphone, so the
    /// whole take (segments, restarts, rotation) can be checked without a speaker.
    /// `channel` picks one side of a two-channel call recording: the microphone
    /// is 0 and the other end is 1. Transcribing the mixed file instead would
    /// throw away who said what, which the channels already record exactly.
    func start(file path: String, channel: Int = -1) {
        guard let audio = try? AVAudioFile(forReading: URL(fileURLWithPath: path)) else {
            fail("no_input", "Could not read \(path).")
        }
        listening = true
        emit(["type": "listening", "onDevice": recognizer.supportsOnDeviceRecognition])
        begin()
        rotation = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.rotateIfDue() }
        let chunk = AVAudioFrameCount(audio.processingFormat.sampleRate / 10)
        Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] timer in
            guard let self, self.listening else { timer.invalidate(); return }
            guard let buffer = AVAudioPCMBuffer(pcmFormat: audio.processingFormat, frameCapacity: chunk),
                  (try? audio.read(into: buffer, frameCount: chunk)) != nil, buffer.frameLength > 0 else {
                timer.invalidate()
                self.stopListening()
                return
            }
            let appended = channel >= 0 ? Dictation.oneChannel(of: buffer, channel: channel) : buffer
            self.request?.append(appended)
            self.report(level: appended)
        }
    }

    /// Copies one channel out of an interleaved-or-not buffer into a mono one.
    static func oneChannel(of buffer: AVAudioPCMBuffer, channel: Int) -> AVAudioPCMBuffer {
        let channels = Int(buffer.format.channelCount)
        guard channels > 1, channel < channels,
              let source = buffer.floatChannelData,
              let mono = AVAudioFormat(commonFormat: .pcmFormatFloat32,
                                       sampleRate: buffer.format.sampleRate,
                                       channels: 1, interleaved: false),
              let out = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: buffer.frameLength),
              let target = out.floatChannelData else { return buffer }
        out.frameLength = buffer.frameLength
        let pick = source[channel]
        for index in 0..<Int(buffer.frameLength) { target[0][index] = pick[index] }
        return out
    }

    func start() {
        guard recognizer.isAvailable else {
            fail("recognizer_unavailable", "Dictation isn't available right now. Check the connection, or download this language in Dictation settings.")
        }
        chooseInput(engine)
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0 else {
            fail("no_input", "No microphone found.")
        }
        // The first request is open before the first buffer arrives, so the first words are kept.
        begin()
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            guard let self else { return }
            self.request?.append(buffer)
            self.report(level: buffer)
        }
        engine.prepare()
        do {
            try engine.start()
        } catch {
            fail("engine_failed", error.localizedDescription)
        }
        listening = true
        emit(["type": "listening", "onDevice": recognizer.supportsOnDeviceRecognition])
        rotation = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.rotateIfDue() }
    }

    /// A request stops hearing after about a minute, on the device as on Apple's server,
    /// sometimes without saying so. Before that, at the next pause (or at 58 seconds
    /// regardless) the take keeps what it heard and moves on to a fresh request.
    private func rotateIfDue() {
        guard listening, !finished else { return }
        let age = Date().timeIntervalSince(segmentStartedAt)
        // Quiet means nothing new was transcribed and the microphone has been at room level for a moment.
        let quiet = min(Date().timeIntervalSince(lastHeardAt), Date().timeIntervalSince(lastLoudAt))
        guard age > 58 || (age > 45 && quiet > 0.6) else { return }
        committed = join(committed, sealed(current))
        current = ""
        request?.endAudio()
        task?.cancel()
        begin()
    }

    /// The input's loudness, 0 to 1, about fifteen times a second, for the level meter.
    private func report(level buffer: AVAudioPCMBuffer) {
        guard let level = loudness(buffer) else { return }
        // The room's own level drifts down to the quietest it has been; speech is well above it.
        floor = min(level, floor * 0.995 + level * 0.005)
        if level > max(0.3, floor + 0.15) { lastLoudAt = Date() }
        let now = Date()
        guard now.timeIntervalSince(lastLevelAt) >= 0.066 else { return }
        lastLevelAt = now
        emit(["type": "level", "level": Double((level * 100).rounded() / 100)])
    }

    /// Starts a recognition request on the open microphone.
    private func begin() {
        segment += 1
        segmentStartedAt = Date()
        let mine = segment
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        req.taskHint = .dictation
        req.contextualStrings = contextualWords
        if #available(macOS 13.0, *) { req.addsPunctuation = true }
        if onDeviceOnly || recognizer.supportsOnDeviceRecognition { req.requiresOnDeviceRecognition = true }
        request = req
        task = recognizer.recognitionTask(with: req) { [weak self] result, error in
            DispatchQueue.main.async { self?.handle(segment: mine, result: result, error: error) }
        }
    }

    private func handle(segment mine: Int, result: SFSpeechRecognitionResult?, error: Error?) {
        guard mine == segment, !finished else { return }
        if let result {
            let heard = result.bestTranscription.formattedString
            // After a pause the recogniser can start the request's text over with the next
            // sentence instead of ending the request: keep the sentence it dropped.
            if restarted(from: current, to: heard) {
                committed = join(committed, sealed(current))
                current = ""
            }
            if !(heard.isEmpty && !current.isEmpty), heard != current {
                current = heard
                lastHeardAt = Date()
                emit(["type": "partial", "text": text])
            }
            if result.isFinal { segmentEnded() }
        }
        if let error {
            let ns = error as NSError
            if ProcessInfo.processInfo.environment["AGENTSKY_HELPER_DEBUG"] != nil { emit(["type": "debug", "domain": ns.domain, "code": ns.code, "message": ns.localizedDescription, "segment": mine]) }
            // 216: cancelled; 1110: no speech heard; 203/301: the request ran out (server limit). None is a failure of the take.
            if [216, 1110, 203, 301].contains(ns.code) || ns.domain == "kLSRErrorDomain" {
                segmentEnded()
            } else if current.isEmpty && committed.isEmpty {
                emit(["type": "error", "code": "recognition", "message": "Dictation stopped: \(error.localizedDescription)"])
                finish()
            } else {
                segmentEnded()
            }
        }
    }

    /// Whether `heard` is a new sentence rather than a revision of `before`. A revision
    /// rewrites a few words; it never loses half the text, while a restart begins again
    /// from the first word of the next sentence.
    private func restarted(from before: String, to heard: String) -> Bool {
        guard !heard.isEmpty, before.count >= 2, heard.count * 2 < before.count else { return false }
        return heard.first != before.first || before.count - heard.count >= 6
    }

    /// A request ended: keep what it heard and, while the person is still talking, start the next one.
    private func segmentEnded() {
        committed = join(committed, listening ? sealed(current) : current)
        current = ""
        request?.endAudio()
        if listening { begin() } else { finish() }
    }

    func stopListening() {
        guard listening else { return }
        listening = false
        rotation?.invalidate()
        if engine.isRunning {
            engine.inputNode.removeTap(onBus: 0)
            engine.stop()
        }
        request?.endAudio()
        // The recogniser settles the last words within a moment; never wait longer than this.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in self?.finish() }
    }

    func cancel() {
        listening = false
        finished = true
        task?.cancel()
        emit(["type": "final", "text": "", "cancelled": true])
        exit(0)
    }

    func finish() {
        guard !finished else { return }
        finished = true
        task?.cancel()
        emit(["type": "final", "text": text])
        exit(0)
    }
}

/// The microphone alone, for an engine that runs outside the helper (a local
/// model in the app): 16 kHz mono 16-bit audio as base64 `audio` lines about ten
/// times a second, with the same `listening`, `level` and `notice` lines as a
/// take, and `ended` once the microphone is closed after `stop`.
final class Capture {
    private let engine = AVAudioEngine()
    private let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true)!
    private var converter: AVAudioConverter?
    private let pendingLock = NSLock()
    private var pending = Data()
    private var lastLevelAt = Date.distantPast
    private var listening = false
    private var flusher: Timer?

    private func convert(_ buffer: AVAudioPCMBuffer) {
        if converter == nil || converter?.inputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: target)
        }
        guard let converter else { return }
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * 16_000 / buffer.format.sampleRate) + 32
        guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
        var given = false
        var error: NSError?
        converter.convert(to: out, error: &error) { _, status in
            if given { status.pointee = .noDataNow; return nil }
            given = true
            status.pointee = .haveData
            return buffer
        }
        guard error == nil, out.frameLength > 0, let samples = out.int16ChannelData?[0] else { return }
        pendingLock.lock()
        pending.append(Data(bytes: samples, count: Int(out.frameLength) * 2))
        pendingLock.unlock()
    }

    private func take(_ buffer: AVAudioPCMBuffer) {
        convert(buffer)
        guard let level = loudness(buffer), Date().timeIntervalSince(lastLevelAt) >= 0.066 else { return }
        lastLevelAt = Date()
        emit(["type": "level", "level": Double((level * 100).rounded() / 100)])
    }

    /// Sends what was heard since the last flush.
    private func flush() {
        pendingLock.lock()
        let chunk = pending
        pending = Data()
        pendingLock.unlock()
        if !chunk.isEmpty { emit(["type": "audio", "pcm": chunk.base64EncodedString()]) }
    }

    private func opened() {
        listening = true
        emit(["type": "listening", "onDevice": true, "sampleRate": 16_000])
        flusher = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.flush() }
    }

    func start() {
        chooseInput(engine)
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0 else { fail("no_input", "No microphone found.") }
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in self?.take(buffer) }
        engine.prepare()
        do { try engine.start() } catch { fail("engine_failed", error.localizedDescription) }
        opened()
    }

    /// A recording in place of the microphone, at its own pace (or as fast as it reads with `--fast`).
    func start(file path: String, fast: Bool) {
        guard let audio = try? AVAudioFile(forReading: URL(fileURLWithPath: path)) else { fail("no_input", "Could not read \(path).") }
        opened()
        let chunk = AVAudioFrameCount(audio.processingFormat.sampleRate / 10)
        Timer.scheduledTimer(withTimeInterval: fast ? 0.002 : 0.1, repeats: true) { [weak self] timer in
            guard let self, self.listening else { timer.invalidate(); return }
            guard let buffer = AVAudioPCMBuffer(pcmFormat: audio.processingFormat, frameCapacity: chunk),
                  (try? audio.read(into: buffer, frameCount: chunk)) != nil, buffer.frameLength > 0 else {
                timer.invalidate()
                self.stop()
                return
            }
            self.take(buffer)
            if fast { self.flush() }
        }
    }

    func stop() {
        guard listening else { return }
        listening = false
        flusher?.invalidate()
        if engine.isRunning {
            engine.inputNode.removeTap(onBus: 0)
            engine.stop()
        }
        flush()
        emit(["type": "ended"])
        exit(0)
    }
}

private var activeCapture: Capture?

/// A capture needs the microphone only; a local model does not use Speech Recognition.
func runCapture() {
    let file = option("file", "")
    let begin = {
        guard !file.isEmpty || micState() == "granted" else { fail("mic_denied", "Microphone access is off for \(Brand.productName).") }
        let capture = Capture()
        activeCapture = capture
        if file.isEmpty { capture.start() } else { capture.start(file: file, fast: args.contains("--fast")) }
        let source = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        source.setEventHandler { capture.stop() }
        source.resume()
        terminationSource = source
        signal(SIGTERM, SIG_IGN)
        DispatchQueue.global().async {
            while let line = readLine(strippingNewline: true) {
                if line == "stop" || line == "cancel" { DispatchQueue.main.async { capture.stop() }; return }
            }
            DispatchQueue.main.async { capture.stop() }
        }
    }
    if file.isEmpty && micState() == "not-determined" {
        AVCaptureDevice.requestAccess(for: .audio) { _ in DispatchQueue.main.async(execute: begin) }
    } else {
        begin()
    }
    RunLoop.main.run()
}

private var activeDictation: Dictation?
private var terminationSource: DispatchSourceSignal?

func requestAuthorizations(microphone: Bool = true, _ completion: @escaping () -> Void) {
    let requestMicrophone = {
        if microphone && micState() == "not-determined" {
            AVCaptureDevice.requestAccess(for: .audio) { _ in
                DispatchQueue.main.async(execute: completion)
            }
        } else {
            completion()
        }
    }
    if speechState() == "not-determined" {
        SFSpeechRecognizer.requestAuthorization { _ in
            DispatchQueue.main.async(execute: requestMicrophone)
        }
    } else {
        requestMicrophone()
    }
}

/// Transcribes the microphone, or a recording with `--file`.
///
/// A recording needs no microphone, and it runs to its end: stdin closing is
/// how a microphone take learns its parent is gone, but a file take is often
/// started with no stdin at all, so only an explicit `stop` or `cancel` line,
/// or SIGTERM, ends it early.
func runTranscribe(locale: String, onDeviceOnly: Bool) {
    let file = option("file", "")
    let fromFile = !file.isEmpty
    requestAuthorizations(microphone: !fromFile) {
        guard speechState() == "granted" else {
            fail("speech_denied", "Speech Recognition is off for \(Brand.productName).")
        }
        guard fromFile || micState() == "granted" else {
            fail("mic_denied", "Microphone access is off for \(Brand.productName).")
        }

        let dictation = Dictation(locale: locale, onDeviceOnly: onDeviceOnly)
        activeDictation = dictation
        let channel = Int(option("channel", "-1")) ?? -1
        if fromFile { dictation.start(file: file, channel: channel) } else { dictation.start() }

        let source = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        source.setEventHandler { dictation.stopListening() }
        source.resume()
        terminationSource = source
        signal(SIGTERM, SIG_IGN)

        DispatchQueue.global().async {
            while let line = readLine(strippingNewline: true) {
                if line == "stop" { DispatchQueue.main.async { dictation.stopListening() }; return }
                if line == "cancel" { DispatchQueue.main.async { dictation.cancel() }; return }
            }
            if !fromFile { DispatchQueue.main.async { dictation.stopListening() } }
        }
    }
    RunLoop.main.run()
}

func permissionsReport(locale: String) -> [String: Any] {
    return ["type": "permissions",
            "microphone": micState(),
            "speech": speechState(),
            "onDeviceAvailable": SFSpeechRecognizer(locale: Locale(identifier: locale))?.supportsOnDeviceRecognition ?? false]
}

func runAuthorize(locale: String) {
    requestAuthorizations {
        emit(permissionsReport(locale: locale))
        exit(0)
    }
    RunLoop.main.run()
}
