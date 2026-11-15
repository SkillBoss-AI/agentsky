import Foundation
public enum AVAudioCommonFormat { case pcmFormatFloat32 }
public typealias AVAudioFrameCount = UInt32
public class AVAudioFormat {
    public init() {}
    public init?(commonFormat: AVAudioCommonFormat, sampleRate: Double, channels: UInt32, interleaved: Bool) {}
}
public class AVAudioPCMBuffer {
    public var frameLength: AVAudioFrameCount = 0
    public let floatChannelData: UnsafePointer<UnsafeMutablePointer<Float>>?
    private let samples: UnsafeMutablePointer<Float>
    private let channel: UnsafeMutablePointer<UnsafeMutablePointer<Float>>
    public init?(pcmFormat: AVAudioFormat, frameCapacity: AVAudioFrameCount) {
        samples = .allocate(capacity: Int(frameCapacity))
        channel = .allocate(capacity: 1)
        channel.initialize(to: samples)
        floatChannelData = UnsafePointer(channel)
    }
    deinit { samples.deallocate(); channel.deinitialize(count: 1); channel.deallocate() }
}
