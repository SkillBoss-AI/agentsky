import Foundation
import Speech

func drain() { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
func timer(_ transcript: LiveTranscript) -> Timer {
    Mirror(reflecting: transcript).children.first { $0.label == "rotation" }!.value as! Timer
}
var events: [[String: Any]] = []
let transcript = LiveTranscript(side: "far", label: "fixture", locale: "en-US", sampleRate: 16000) {
    precondition(Thread.isMainThread)
    events.append($0)
}
transcript.start()
transcript.start()
assert(SFSpeechRecognizer.tasks.count == 1)
let rotation = timer(transcript)
let first = SFSpeechRecognizer.handlers[0]
first(SFSpeechRecognitionResult("first segment"), nil)
drain()
transcript.append(samples: [0.1, 0.2])
assert(SFSpeechRecognizer.requests[0].appends == 1)
rotation.fire()
assert(SFSpeechRecognizer.tasks.count == 2)
assert(SFSpeechRecognizer.requests[0].ends == 1)
assert(SFSpeechRecognizer.tasks[0].cancels == 0)
assert(SFSpeechRecognizer.tasks[0].finishes == 1)
let second = SFSpeechRecognizer.handlers[1]
second(SFSpeechRecognitionResult("second segment"), nil)
drain()
first(SFSpeechRecognitionResult("first segment with its tail", final: true), nil)
drain()
first(SFSpeechRecognitionResult("stale text", final: true), NSError(domain: "stale", code: 1))
drain()
assert(!events.contains { ($0["text"] as? String)?.contains("stale") == true })
assert(!events.contains { $0["type"] as? String == "transcript-unavailable" })
assert(events.last?["text"] as? String == "first segment with its tail second segment")
let error = NSError(domain: "fixture.speech", code: 1101, userInfo: [NSLocalizedDescriptionKey: "private error text"])
DispatchQueue.global().async { second(nil, error) }
drain()
for _ in 0..<100 { second(nil, error); transcript.append(samples: [0.1]); rotation.fire() }
drain()
assert(SFSpeechRecognizer.tasks.count == 2)
assert(SFSpeechRecognizer.requests[1].appends == 0)
assert(SFSpeechRecognizer.requests[1].ends == 1)
assert(SFSpeechRecognizer.tasks[1].cancels == 1)
let failures = events.filter { $0["type"] as? String == "transcript-unavailable" }
assert(failures.count == 1)
assert(failures[0]["domain"] as? String == "fixture.speech")
assert(failures[0]["errorCode"] as? Int == 1101)
assert(failures[0]["message"] == nil)
transcript.start()
assert(SFSpeechRecognizer.tasks.count == 2)
assert(transcript.finish() == "first segment with its tail second segment")
transcript.cancel()
assert(SFSpeechRecognizer.tasks[1].cancels == 1)
second(SFSpeechRecognitionResult("too late", final: true), nil)
drain()
assert(!events.contains { ($0["text"] as? String)?.contains("too late") == true })

let final = LiveTranscript(side: "near", label: "fixture", locale: "en-US", sampleRate: 16000) { events.append($0) }
final.start()
let finalRotation = timer(final)
let third = SFSpeechRecognizer.handlers[2]
third(SFSpeechRecognitionResult("completed", final: true), nil)
drain()
final.append(samples: [0.1])
third(nil, error)
drain()
assert(SFSpeechRecognizer.requests[2].appends == 0)
assert(SFSpeechRecognizer.requests[2].ends == 1)
assert(SFSpeechRecognizer.tasks[2].cancels == 0)
assert(events.filter { $0["type"] as? String == "transcript-unavailable" }.count == 1)
finalRotation.fire()
assert(SFSpeechRecognizer.tasks.count == 4)
final.cancel()
finalRotation.fire()
assert(SFSpeechRecognizer.tasks.count == 4)
assert(SFSpeechRecognizer.tasks[3].cancels == 1)

let timeout = LiveTranscript(side: "far", label: "fixture", locale: "en-US", sampleRate: 16000) { _ in }
timeout.start()
let timeoutRotation = timer(timeout)
timeoutRotation.fire()
let deadline = Mirror(reflecting: timeout).children.first { $0.label == "drainTimeout" }!.value as! Timer
deadline.fire()
assert(SFSpeechRecognizer.tasks[4].finishes == 1)
assert(SFSpeechRecognizer.tasks[4].cancels == 1)
SFSpeechRecognizer.handlers[4](SFSpeechRecognitionResult("stale tail", final: true), nil)
drain()
timeout.cancel()
assert(SFSpeechRecognizer.tasks[4].cancels == 1)

let bounded = LiveTranscript(side: "far", label: "fixture", locale: "en-US", sampleRate: 16000) { _ in }
bounded.start()
let boundedRotation = timer(bounded)
boundedRotation.fire()
boundedRotation.fire()
assert(SFSpeechRecognizer.tasks[6].finishes == 1)
assert(SFSpeechRecognizer.tasks[6].cancels == 1)
assert(SFSpeechRecognizer.tasks[7].finishes == 1)
assert(SFSpeechRecognizer.tasks[7].cancels == 0)
bounded.cancel()
assert(SFSpeechRecognizer.tasks[7].cancels == 1)
assert(SFSpeechRecognizer.tasks[8].cancels == 1)
print("ok: rotation, terminal error storm, stale callbacks, final, cancellation; no audio access")
