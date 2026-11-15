import Foundation
import AVFoundation
public class SFSpeechAudioBufferRecognitionRequest {
    public var shouldReportPartialResults = false
    public var requiresOnDeviceRecognition = false
    public var appends = 0
    public var ends = 0
    public init() {}
    public func append(_ buffer: AVAudioPCMBuffer) { appends += 1 }
    public func endAudio() { ends += 1 }
}
public class SFSpeechRecognitionTask {
    public var cancels = 0
    public var finishes = 0
    public init() {}
    public func cancel() { cancels += 1 }
    public func finish() { finishes += 1 }
}
public struct SFTranscription { public let formattedString: String }
public struct SFSpeechRecognitionResult {
    public let bestTranscription: SFTranscription
    public let isFinal: Bool
    public init(_ text: String, final: Bool = false) {
        bestTranscription = SFTranscription(formattedString: text)
        isFinal = final
    }
}
public enum SFSpeechRecognizerAuthorizationStatus { case authorized }
public class SFSpeechRecognizer {
    public static var requests: [SFSpeechAudioBufferRecognitionRequest] = []
    public static var tasks: [SFSpeechRecognitionTask] = []
    public static var handlers: [(SFSpeechRecognitionResult?, Error?) -> Void] = []
    public var isAvailable = true
    public var supportsOnDeviceRecognition = true
    public init?(locale: Locale) {}
    public static func authorizationStatus() -> SFSpeechRecognizerAuthorizationStatus { .authorized }
    public func recognitionTask(with request: SFSpeechAudioBufferRecognitionRequest,
                                resultHandler: @escaping (SFSpeechRecognitionResult?, Error?) -> Void) -> SFSpeechRecognitionTask {
        precondition(Thread.isMainThread)
        let task = SFSpeechRecognitionTask()
        Self.requests.append(request)
        Self.tasks.append(task)
        Self.handlers.append(resultHandler)
        return task
    }
}
