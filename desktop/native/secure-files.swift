import Foundation
import CoreFoundation

#if os(macOS)
import Darwin
#else
import Glibc
#endif

struct FileRefusal: Error {
    let message: String
    let remedy: String?
    let code: String

    init(_ message: String, _ remedy: String? = nil, code: String = "refused") {
        self.message = message
        self.remedy = remedy
        self.code = code
    }
}

private let rootDescriptor: Int32 = 3
private let trashDescriptor: Int32 = 4
private let maxReadBytes = 200 * 1024
private let maxResults = 200
private var blockedPaths: [[String]] = []
private var stagingToken: String?

private func comparisonKey(_ value: String) -> String {
    value.precomposedStringWithCanonicalMapping.folding(options: [.caseInsensitive], locale: Locale(identifier: "en_US_POSIX"))
}

private func sameComponents(_ left: [String], _ right: [String]) -> Bool {
    left.count == right.count && zip(left, right).allSatisfy { comparisonKey($0) == comparisonKey($1) }
}

private func startsWithComponents(_ value: [String], _ prefix: [String]) -> Bool {
    value.count >= prefix.count && sameComponents(Array(value.prefix(prefix.count)), prefix)
}

private func systemError(_ action: String) -> Error {
    if errno == ELOOP || errno == ENOTDIR { return FileRefusal("Every parent path must be a real folder; symbolic links are not available through This Mac.") }
    return NSError(domain: NSPOSIXErrorDomain, code: Int(errno), userInfo: [NSLocalizedDescriptionKey: "\(action): \(String(cString: strerror(errno)))"])
}

private func isBlocked(_ parts: [String]) -> Bool {
    parts.contains(where: { comparisonKey($0) == "com.apple.tcc" })
        || blockedPaths.contains(where: { startsWithComponents(parts, $0) })
}

private func containsBlockedDescendant(_ parts: [String]) -> Bool {
    blockedPaths.contains(where: { startsWithComponents($0, parts) })
}

private func isInsideItself(_ source: [String], _ target: [String]) -> Bool {
    target.count > source.count && startsWithComponents(target, source)
}

private func pathComponents(_ value: Any?, allowRoot: Bool = true) throws -> [String] {
    guard let raw = value as? String, !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
        throw FileRefusal("A path is required.")
    }
    if raw.hasPrefix("/") || raw.utf8.contains(0) {
        throw FileRefusal("Use a path relative to the mounted folder.")
    }
    let parts = raw.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
    if parts.isEmpty || parts == ["."] {
        if allowRoot { return [] }
        throw FileRefusal("Choose a path below the mounted folder.")
    }
    if parts.contains(where: { $0 == "." || $0 == ".." }) {
        throw FileRefusal("The path must not contain . or ...")
    }
    if isBlocked(parts) {
        throw FileRefusal("That protected folder is never available through This Mac.")
    }
    return parts
}

private func openedAt(_ directory: Int32, _ name: String, _ flags: Int32, _ mode: mode_t = 0) throws -> Int32 {
    let descriptor = name.withCString { openat(directory, $0, flags, mode) }
    if descriptor < 0 { throw systemError("Could not open \(name)") }
    return descriptor
}

private func makeAt(_ directory: Int32, _ name: String) throws {
    let result = name.withCString { mkdirat(directory, $0, 0o700) }
    if result < 0 && errno != EEXIST { throw systemError("Could not create \(name)") }
}

private func makeNewAt(_ directory: Int32, _ name: String) throws {
    if name.withCString({ mkdirat(directory, $0, 0o700) }) < 0 { throw systemError("Could not create \(name)") }
}

private func renameExclusiveAt(_ sourceDirectory: Int32, _ sourceName: String, _ targetDirectory: Int32, _ targetName: String) -> Int32 {
    sourceName.withCString { sourcePointer in
        targetName.withCString { targetPointer in
#if os(macOS)
            renameatx_np(sourceDirectory, sourcePointer, targetDirectory, targetPointer, UInt32(RENAME_EXCL))
#else
            renameat(sourceDirectory, sourcePointer, targetDirectory, targetPointer)
#endif
        }
    }
}

private func renameReplacingAt(_ sourceDirectory: Int32, _ sourceName: String, _ targetDirectory: Int32, _ targetName: String) -> Int32 {
    sourceName.withCString { sourcePointer in
        targetName.withCString { targetPointer in
            renameat(sourceDirectory, sourcePointer, targetDirectory, targetPointer)
        }
    }
}

private func openDirectory(_ components: [String], create: Bool = false, root: Int32 = rootDescriptor) throws -> Int32 {
    var current = dup(root)
    if current < 0 { throw systemError("Could not retain the mounted folder") }
    do {
        for component in components {
            var next: Int32
            do {
                next = try openedAt(current, component, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
            } catch {
                if create && errno == ENOENT {
                    try makeAt(current, component)
                    next = try openedAt(current, component, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
                } else {
                    throw error
                }
            }
            close(current)
            current = next
        }
        return current
    } catch {
        close(current)
        throw error
    }
}

private func parentAndName(_ components: [String], create: Bool = false, root: Int32 = rootDescriptor) throws -> (Int32, String) {
    guard let name = components.last else { throw FileRefusal("Choose a path below the mounted folder.") }
    return (try openDirectory(Array(components.dropLast()), create: create, root: root), name)
}

private func fileStat(_ descriptor: Int32) throws -> stat {
    var value = stat()
    if fstat(descriptor, &value) < 0 { throw systemError("Could not inspect the file") }
    return value
}

private func statAt(_ directory: Int32, _ name: String) throws -> stat {
    var value = stat()
    let result = name.withCString { fstatat(directory, $0, &value, AT_SYMLINK_NOFOLLOW) }
    if result < 0 { throw systemError("Could not inspect \(name)") }
    return value
}

private func existsAt(_ directory: Int32, _ name: String) throws -> Bool {
    var value = stat()
    if name.withCString({ fstatat(directory, $0, &value, AT_SYMLINK_NOFOLLOW) }) == 0 { return true }
    if errno == ENOENT { return false }
    throw systemError("Could not inspect \(name)")
}

private func kind(_ value: stat) -> String {
    switch value.st_mode & S_IFMT {
    case S_IFDIR: return "dir"
    case S_IFREG: return "file"
    case S_IFLNK: return "symlink"
    default: return "other"
    }
}

private func modifiedSeconds(_ value: stat) -> TimeInterval {
#if os(macOS)
    return TimeInterval(value.st_mtimespec.tv_sec)
#else
    return TimeInterval(value.st_mtim.tv_sec)
#endif
}

private func timestamp(_ value: TimeInterval) -> String {
    ISO8601DateFormatter().string(from: Date(timeIntervalSince1970: value))
}

private func directoryEntries(_ descriptor: Int32) throws -> [(String, stat)] {
    let copy = dup(descriptor)
    guard copy >= 0, let stream = fdopendir(copy) else {
        if copy >= 0 { close(copy) }
        throw systemError("Could not list the folder")
    }
    defer { closedir(stream) }
    var result: [(String, stat)] = []
    while let entry = readdir(stream) {
        let name = withUnsafePointer(to: &entry.pointee.d_name) {
            $0.withMemoryRebound(to: CChar.self, capacity: Int(MAXNAMLEN) + 1) { String(cString: $0) }
        }
        if name == "." || name == ".." { continue }
        result.append((name, try statAt(descriptor, name)))
    }
    return result.sorted { $0.0.localizedStandardCompare($1.0) == .orderedAscending }
}

private func readBytes(_ descriptor: Int32, cap: Int) throws -> (Data, stat) {
    let info = try fileStat(descriptor)
    guard kind(info) == "file" else { throw FileRefusal("Only regular text files can be read through This Mac.") }
    var data = Data(count: min(max(Int(info.st_size), 0), cap))
    let count = data.withUnsafeMutableBytes { buffer in
        pread(descriptor, buffer.baseAddress, buffer.count, 0)
    }
    if count < 0 { throw systemError("Could not read the file") }
    data.count = count
    return (data, info)
}

private func openedPath(_ arguments: [String: Any], key: String = "path", directory: Bool = false) throws -> (Int32, [String]) {
    let components = try pathComponents(arguments[key], allowRoot: directory)
    if directory { return (try openDirectory(components), components) }
    let (parent, name) = try parentAndName(components)
    defer { close(parent) }
    return (try openedAt(parent, name, O_RDONLY | O_NONBLOCK | O_NOFOLLOW), components)
}

private func walk(_ descriptor: Int32, prefix: [String], visit: (Int32, String, stat) throws -> Bool) throws -> Bool {
    for (name, info) in try directoryEntries(descriptor) {
        if kind(info) == "symlink" { continue }
        let childParts = prefix + [name]
        if isBlocked(childParts) { continue }
        let relative = childParts.joined(separator: "/")
        if kind(info) == "dir" {
            let child = try openedAt(descriptor, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
            defer { close(child) }
            if try !walk(child, prefix: prefix + [name], visit: visit) { return false }
        } else if try !visit(descriptor, relative, info) {
            return false
        }
    }
    return true
}

private func boundedLimit(_ arguments: [String: Any]) -> Int {
    min(max((arguments["limit"] as? NSNumber)?.intValue ?? 40, 1), maxResults)
}

private func copyBytes(_ source: Int32, _ target: Int32, maxBytes: Int = Int.max, exactBytes: Int? = nil, progress: (Int) -> Void = { _ in }) throws {
    var buffer = [UInt8](repeating: 0, count: 64 * 1024)
    var total = 0
    while true {
        if let exactBytes, total == exactBytes { return }
        let count = buffer.withUnsafeMutableBytes { bytes in
            read(source, bytes.baseAddress, min(bytes.count, exactBytes.map { $0 - total } ?? bytes.count))
        }
        if count < 0 { throw systemError("Could not read the source") }
        if count == 0 {
            if exactBytes != nil { throw FileRefusal("The source ended before its selected prefix.", code: "file_changed") }
            return
        }
        if count > maxBytes - total { throw FileRefusal("The snapshot exceeds its byte limit.") }
        total += count
        var offset = 0
        while offset < count {
            let written = buffer.withUnsafeBytes { bytes in
                write(target, bytes.baseAddress?.advanced(by: offset), count - offset)
            }
            if written <= 0 { throw systemError("Could not write the copy") }
            offset += written
        }
        progress(count)
    }
}

private func markDownloaded(_ descriptor: Int32) throws {
#if os(macOS)
    let record = String(format: "0081;%08x;\(Brand.productName);", Int(Date().timeIntervalSince1970))
    let result = record.withCString { value in fsetxattr(descriptor, "com.apple.quarantine", value, strlen(value), 0, 0) }
    if result < 0 { throw systemError("Could not mark the file as downloaded") }
#endif
}

private func writeBytes(_ data: Data, _ target: Int32) throws {
    var offset = 0
    while offset < data.count {
        let written = data.withUnsafeBytes { buffer in
            write(target, buffer.baseAddress?.advanced(by: offset), buffer.count - offset)
        }
        if written <= 0 { throw systemError("Could not write the file") }
        offset += written
    }
}

private func removeEntry(_ parent: Int32, _ name: String) throws {
    let info = try statAt(parent, name)
    if kind(info) == "dir" {
        let directory = try openedAt(parent, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
        defer { close(directory) }
        for (child, _) in try directoryEntries(directory) {
            try removeEntry(directory, child)
        }
        if name.withCString({ unlinkat(parent, $0, AT_REMOVEDIR) }) < 0 { throw systemError("Could not remove temporary folder") }
    } else if name.withCString({ unlinkat(parent, $0, 0) }) < 0 {
        throw systemError("Could not remove temporary file")
    }
}

private func removeEntryIfPresent(_ parent: Int32, _ name: String) {
    guard (try? existsAt(parent, name)) == true else { return }
    try? removeEntry(parent, name)
}

private func temporaryName(_ purpose: String) -> String {
    ".agentsky-\(purpose)-\(stagingToken ?? UUID().uuidString).tmp"
}

private func copyEntry(_ sourceParent: Int32, _ sourceName: String, _ targetParent: Int32, _ targetName: String) throws {
    let info = try statAt(sourceParent, sourceName)
    if try existsAt(targetParent, targetName) { throw FileRefusal("The destination already exists. Choose another name.") }
    if kind(info) == "file" {
        let source = try openedAt(sourceParent, sourceName, O_RDONLY | O_NONBLOCK | O_NOFOLLOW)
        defer { close(source) }
        guard kind(try fileStat(source)) == "file" else { throw FileRefusal("Only regular files and folders can be copied through This Mac.") }
        let target = try openedAt(targetParent, targetName, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
        defer { close(target) }
        try copyBytes(source, target)
        if fsync(target) < 0 { throw systemError("Could not finish the copy") }
        return
    }
    if kind(info) != "dir" { throw FileRefusal("Symbolic links and special files cannot be copied through This Mac.") }
    let source = try openedAt(sourceParent, sourceName, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
    defer { close(source) }
    try makeNewAt(targetParent, targetName)
    let target = try openedAt(targetParent, targetName, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
    defer { close(target) }
    for (name, childInfo) in try directoryEntries(source) {
        if kind(childInfo) == "symlink" { throw FileRefusal("Symbolic links cannot be copied through This Mac.") }
        try copyEntry(source, name, target, name)
    }
    if fsync(target) < 0 { throw systemError("Could not finish the copied folder") }
}

private func snapshotTimes(_ info: stat, _ descriptor: Int32) throws {
#if os(macOS)
    var times = [info.st_atimespec, info.st_mtimespec]
#else
    var times = [info.st_atim, info.st_mtim]
#endif
    if futimens(descriptor, &times) < 0 { throw systemError("Could not retain the file times") }
}

private final class SnapshotState {
    var files = 0
    var bytes = 0
    var reportedBytes = 0
    var completed = Set<String>()
    let maxFiles: Int
    let maxBytes: Int
    let regularFilesOnly: Bool
    let byteLimits: [String: Int]
    init(_ maxFiles: Int, _ maxBytes: Int, _ regularFilesOnly: Bool, _ byteLimits: [String: Int]) {
        self.maxFiles = maxFiles; self.maxBytes = maxBytes; self.regularFilesOnly = regularFilesOnly; self.byteLimits = byteLimits
    }
}

/** Copies selected paths between held roots. Source links are copied as links,
 * never followed, and source/destination ancestor walks always use openat. */
private func snapshotEntry(_ components: [String], _ state: SnapshotState, _ progress: ([String: Any]) -> Void) throws {
    let relative = components.joined(separator: "/")
    if state.completed.contains(relative) { return }
    if isBlocked(components) { throw FileRefusal("That protected folder is never available through This Mac.") }
    let (sourceParent, sourceName) = try parentAndName(components)
    defer { close(sourceParent) }
    let info = try statAt(sourceParent, sourceName)
    if state.regularFilesOnly && kind(info) != "file" { throw FileRefusal("Only regular files can be snapshotted.") }
    let (targetParent, targetName) = try parentAndName(components, create: true, root: trashDescriptor)
    defer { close(targetParent) }
    if kind(info) == "dir" {
        let source = try openedAt(sourceParent, sourceName, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
        defer { close(source) }
        if !(try existsAt(targetParent, targetName)) { try makeNewAt(targetParent, targetName) }
        let destination = try openedAt(targetParent, targetName, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
        defer { close(destination) }
        for (name, _) in try directoryEntries(source) { try snapshotEntry(components + [name], state, progress) }
        if fchmod(destination, info.st_mode & 0o777) < 0 { throw systemError("Could not retain the directory mode") }
        try snapshotTimes(info, destination)
        state.completed.insert(relative)
        return
    }
    if state.files >= state.maxFiles { throw FileRefusal("The snapshot has too many files.", code: "folder_too_large") }
    if try existsAt(targetParent, targetName) { throw FileRefusal("The snapshot destination is not empty.") }
    if kind(info) == "symlink" {
        let cap = max(Int(info.st_size) + 1, 4096)
        if cap > 1024 * 1024 { throw FileRefusal("The symbolic link target is too large.") }
        var target = [CChar](repeating: 0, count: cap + 1)
        let count = sourceName.withCString { name in target.withUnsafeMutableBufferPointer { readlinkat(sourceParent, name, $0.baseAddress, cap) } }
        if count < 0 { throw systemError("Could not read the symbolic link") }
        if count >= cap { throw FileRefusal("The symbolic link changed while copying.", code: "file_changed") }
        target[count] = 0
        let copied = targetName.withCString { name in target.withUnsafeBufferPointer { symlinkat($0.baseAddress, targetParent, name) } }
        if copied < 0 { throw systemError("Could not snapshot the symbolic link") }
    } else if kind(info) == "file" {
        let source = try openedAt(sourceParent, sourceName, O_RDONLY | O_NONBLOCK | O_NOFOLLOW)
        defer { close(source) }
        let before = try fileStat(source)
        guard kind(before) == "file" else { throw FileRefusal("Only regular files can be snapshotted.") }
        let prefix = state.byteLimits[relative]
        if let prefix, prefix > before.st_size { throw FileRefusal("The source is shorter than its selected prefix.", code: "file_changed") }
        let expected = prefix ?? Int(before.st_size)
        if expected > state.maxBytes - state.bytes { throw FileRefusal("The snapshot exceeds its byte limit.") }
        let target = try openedAt(targetParent, targetName, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
        defer { close(target) }
        if fchmod(target, before.st_mode & 0o777) < 0 { throw systemError("Could not retain the file mode") }
        var copied = 0
        try copyBytes(source, target, maxBytes: state.maxBytes - state.bytes, exactBytes: prefix) { count in
            copied += count
            state.bytes += count
            if state.bytes - state.reportedBytes >= 8 * 1024 * 1024 {
                state.reportedBytes = state.bytes
                progress(["type": "snapshot-progress", "files": state.files, "bytes": state.bytes])
            }
        }
        let after = try fileStat(source)
        if before.st_size != after.st_size || expected != copied || modifiedSeconds(before) != modifiedSeconds(after) {
            throw FileRefusal("A file changed during the snapshot. Retry after it finishes saving.", code: "file_changed")
        }
        try snapshotTimes(before, target)
        if fsync(target) < 0 { throw systemError("Could not finish the snapshot file") }
    } else { throw FileRefusal("Special files cannot be snapshotted.") }
    state.files += 1
    state.completed.insert(relative)
    if state.files % 100 == 0 { progress(["type": "snapshot-progress", "files": state.files, "bytes": state.bytes]) }
}

private func performFileOperation(_ operation: String, _ arguments: [String: Any], progress: ([String: Any]) -> Void = { _ in }) throws -> Any {
    switch operation {
    case "snapshot_paths":
        guard kind(try fileStat(trashDescriptor)) == "dir",
              let paths = arguments["paths"] as? [String], paths.count <= 200_000 else { throw FileRefusal("The snapshot request is invalid.") }
        if !(try directoryEntries(trashDescriptor)).isEmpty { throw FileRefusal("The snapshot destination must be empty.") }
        let maxFiles = min(max((arguments["max_files"] as? NSNumber)?.intValue ?? 200_000, 1), 200_000)
        let maxBytes = (arguments["max_bytes"] as? NSNumber)?.intValue ?? Int.max
        guard maxBytes >= 0 else { throw FileRefusal("Invalid snapshot byte limit.") }
        let regularOnly = arguments["regular_files_only"] as? Bool ?? false
        var byteLimits: [String: Int] = [:]
        if let supplied = arguments["byte_limits"] {
            guard CommandLine.arguments.contains("--snapshot-prefix-v1"), regularOnly,
                  let limits = supplied as? [String: Any] else { throw FileRefusal("Invalid snapshot prefix limits.") }
            for (name, value) in limits {
                guard paths.contains(name), try pathComponents(name, allowRoot: false).joined(separator: "/") == name,
                      let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
                      number.doubleValue.isFinite, number.doubleValue > 0, number.doubleValue <= 9007199254740991,
                      number.doubleValue.rounded(.down) == number.doubleValue else { throw FileRefusal("Invalid snapshot prefix limit.") }
                byteLimits[name] = number.intValue
            }
        }
        let state = SnapshotState(maxFiles, maxBytes, regularOnly, byteLimits)
        for selected in paths { try snapshotEntry(pathComponents(selected, allowRoot: false), state, progress) }
        if fsync(trashDescriptor) < 0 { throw systemError("Could not finish the snapshot") }
        return ["files": state.files, "bytes": state.bytes]
    case "list_dir":
        let (descriptor, components) = try openedPath(arguments, directory: true)
        defer { close(descriptor) }
        let entries = try directoryEntries(descriptor)
        return ["path": components.joined(separator: "/"), "count": entries.count, "entries": entries.prefix(500).map { name, info in
            ["name": name, "kind": kind(info), "size": kind(info) == "file" ? Int(info.st_size) : NSNull(), "modified": timestamp(modifiedSeconds(info))] as [String: Any]
        }] as [String: Any]
    case "read_file":
        let (descriptor, components) = try openedPath(arguments)
        defer { close(descriptor) }
        let requested = (arguments["max_bytes"] as? NSNumber)?.intValue ?? maxReadBytes
        let cap = min(max(requested, 1), maxReadBytes)
        let (data, info) = try readBytes(descriptor, cap: cap)
        guard let content = String(data: data, encoding: .utf8) else { throw FileRefusal("That file is not UTF-8 text.") }
        return ["path": components.joined(separator: "/"), "bytes": Int(info.st_size), "truncated": Int(info.st_size) > cap, "content": content]
    // Internal bounded binary reads for authorized small-file uploads.
    case "read_binary_file":
        let requested = (arguments["max_bytes"] as? NSNumber)?.intValue ?? 32 * 1024 * 1024
        guard requested > 0 else { throw FileRefusal("A positive binary read limit is required.") }
        let cap = min(requested, 32 * 1024 * 1024)
        let (descriptor, components) = try openedPath(arguments)
        defer { close(descriptor) }
        let before = try fileStat(descriptor)
        guard kind(before) == "file" else { throw FileRefusal("Only regular files can be read through This Mac.") }
        if before.st_size > cap { throw FileRefusal("The file is too large for this bounded binary read.", code: "too_large") }
        let input = FileHandle(fileDescriptor: descriptor, closeOnDealloc: false)
        var data = Data()
        while let chunk = try input.read(upToCount: min(1024 * 1024, cap - data.count + 1)), !chunk.isEmpty {
            if data.count + chunk.count > cap { throw FileRefusal("The file is too large for this bounded binary read.", code: "too_large") }
            data.append(chunk)
        }
        let after = try fileStat(descriptor)
        if before.st_size != after.st_size || data.count != Int(before.st_size) || modifiedSeconds(before) != modifiedSeconds(after) {
            throw FileRefusal("The file changed while it was being read. Retry after it finishes saving.", code: "file_changed")
        }
        return ["path": components.joined(separator: "/"), "bytes": data.count, "base64": data.base64EncodedString(), "truncated": false]
    case "file_info":
        let components = try pathComponents(arguments["path"])
        let descriptor = components.isEmpty ? try openDirectory([]) : try openedPath(arguments).0
        defer { close(descriptor) }
        let info = try fileStat(descriptor)
        return ["path": components.joined(separator: "/"), "kind": kind(info), "bytes": Int(info.st_size), "modified": timestamp(modifiedSeconds(info))]
    case "search_files":
        guard let query = arguments["query"] as? String, !query.isEmpty else { throw FileRefusal("A search query is required.") }
        let limit = boundedLimit(arguments)
        let root = try openDirectory([])
        defer { close(root) }
        var results: [String] = []
        _ = try walk(root, prefix: []) { _, relative, _ in
            if relative.localizedCaseInsensitiveContains(query) { results.append(relative) }
            return results.count < limit
        }
        return ["query": query, "results": results]
    case "search_in_files":
        guard let query = arguments["query"] as? String, !query.isEmpty else { throw FileRefusal("A search query is required.") }
        let limit = boundedLimit(arguments)
        let root = try openDirectory([])
        defer { close(root) }
        var results: [[String: Any]] = []
        _ = try walk(root, prefix: []) { parent, relative, info in
            if kind(info) != "file" || Int(info.st_size) > maxReadBytes { return true }
            let name = relative.split(separator: "/").last.map(String.init)!
            let descriptor = try openedAt(parent, name, O_RDONLY | O_NONBLOCK | O_NOFOLLOW)
            defer { close(descriptor) }
            let (data, _) = try readBytes(descriptor, cap: maxReadBytes)
            guard let content = String(data: data, encoding: .utf8) else { return true }
            for (index, line) in content.split(separator: "\n", omittingEmptySubsequences: false).enumerated() where line.contains(query) {
                results.append(["path": relative, "line": index + 1, "text": String(line.prefix(300)).trimmingCharacters(in: .whitespaces)])
                if results.count >= limit { return false }
            }
            return true
        }
        return ["query": query, "results": results]
    // Internal Office/export writer. Unlike text edits it never overwrites a
    // destination, and every parent is opened relative to the held root fd.
    case "create_binary_file", "replace_binary_file":
        let components = try pathComponents(arguments["path"], allowRoot: false)
        guard let encoded = arguments["base64"] as? String,
              let data = Data(base64Encoded: encoded) else { throw FileRefusal("The binary file is not valid base64.") }
        let (parent, name) = try parentAndName(components)
        defer { close(parent) }
        if try existsAt(parent, name) {
            if operation == "create_binary_file" { throw FileRefusal("The destination already exists. Choose another name.") }
            if kind(try statAt(parent, name)) != "file" { throw FileRefusal("Only a regular file can be replaced.") }
        }
        let stagedName = temporaryName("write")
        let descriptor = try openedAt(parent, stagedName, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
        var descriptorOpen = true
        var stagedExists = true
        defer {
            if descriptorOpen { close(descriptor) }
            if stagedExists { removeEntryIfPresent(parent, stagedName) }
        }
        try writeBytes(data, descriptor)
        try markDownloaded(descriptor)
        if fsync(descriptor) < 0 { throw systemError("Could not finish the binary file") }
        close(descriptor)
        descriptorOpen = false
        let committed = operation == "create_binary_file"
            ? renameExclusiveAt(parent, stagedName, parent, name)
            : renameReplacingAt(parent, stagedName, parent, name)
        if committed < 0 { throw systemError("Could not save the binary file") }
        stagedExists = false
        _ = fsync(parent)
        return ["path": components.joined(separator: "/"), "bytes": data.count]
    case "write_file", "append_file":
        let components = try pathComponents(arguments["path"], allowRoot: false)
        let (parent, name) = try parentAndName(components, create: true)
        defer { close(parent) }
        let existing: stat?
        if try existsAt(parent, name) {
            existing = try statAt(parent, name)
        } else {
            existing = nil
        }
        if let existing, kind(existing) != "file" { throw FileRefusal("Only regular files can be changed through This Mac.") }
        let stagedName = temporaryName("write")
        let descriptor = try openedAt(parent, stagedName, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
        var descriptorOpen = true
        var stagedExists = true
        defer {
            if descriptorOpen { close(descriptor) }
            if stagedExists { removeEntryIfPresent(parent, stagedName) }
        }
        if let existing, fchmod(descriptor, existing.st_mode & 0o777) < 0 { throw systemError("Could not preserve the file permissions") }
        if operation == "append_file", existing != nil {
            let source = try openedAt(parent, name, O_RDONLY | O_NONBLOCK | O_NOFOLLOW)
            defer { close(source) }
            guard kind(try fileStat(source)) == "file" else { throw FileRefusal("Only regular files can be changed through This Mac.") }
            try copyBytes(source, descriptor)
        }
        let content = String(describing: arguments["content"] ?? "")
        let data = Data(content.utf8)
        try writeBytes(data, descriptor)
        if fsync(descriptor) < 0 { throw systemError("Could not finish the file") }
        close(descriptor)
        descriptorOpen = false
        if renameReplacingAt(parent, stagedName, parent, name) < 0 { throw systemError("Could not replace the file") }
        stagedExists = false
        _ = fsync(parent)
        return ["path": components.joined(separator: "/"), operation == "append_file" ? "appended" : "bytes": data.count]
    case "make_dir":
        let components = try pathComponents(arguments["path"], allowRoot: false)
        let descriptor = try openDirectory(components, create: true)
        close(descriptor)
        return ["path": components.joined(separator: "/")]
    case "move_path":
        let source = try pathComponents(arguments["from"], allowRoot: false)
        let target = try pathComponents(arguments["to"], allowRoot: false)
        if containsBlockedDescendant(source) { throw FileRefusal("That protected folder is never available through This Mac.") }
        if isInsideItself(source, target) { throw FileRefusal("A folder cannot be moved inside itself.") }
        let (sourceParent, sourceName) = try parentAndName(source)
        defer { close(sourceParent) }
        if kind(try statAt(sourceParent, sourceName)) == "symlink" { throw FileRefusal("Symbolic links cannot be moved through This Mac.") }
        let (targetParent, targetName) = try parentAndName(target, create: true)
        defer { close(targetParent) }
        if try existsAt(targetParent, targetName) { throw FileRefusal("The destination already exists. Choose another name.") }
        let moved = renameExclusiveAt(sourceParent, sourceName, targetParent, targetName)
        if moved < 0 { throw systemError("Could not move the path") }
        return ["from": source.joined(separator: "/"), "to": target.joined(separator: "/")]
    case "copy_path":
        let source = try pathComponents(arguments["from"], allowRoot: false)
        let target = try pathComponents(arguments["to"], allowRoot: false)
        if containsBlockedDescendant(source) {
            throw FileRefusal("That protected folder is never available through This Mac.")
        }
        if isInsideItself(source, target) { throw FileRefusal("A folder cannot be copied inside itself.") }
        let (sourceParent, sourceName) = try parentAndName(source)
        defer { close(sourceParent) }
        let (targetParent, targetName) = try parentAndName(target, create: true)
        defer { close(targetParent) }
        if try existsAt(targetParent, targetName) { throw FileRefusal("The destination already exists. Choose another name.") }
        let stagedName = temporaryName("copy")
        var stagedExists = true
        defer { if stagedExists { removeEntryIfPresent(targetParent, stagedName) } }
        try copyEntry(sourceParent, sourceName, targetParent, stagedName)
        if renameExclusiveAt(targetParent, stagedName, targetParent, targetName) < 0 { throw systemError("Could not finish the copy") }
        stagedExists = false
        _ = fsync(targetParent)
        return ["from": source.joined(separator: "/"), "to": target.joined(separator: "/")]
    case "trash_path":
        let source = try pathComponents(arguments["path"], allowRoot: false)
        if containsBlockedDescendant(source) { throw FileRefusal("That protected folder is never available through This Mac.") }
        let trashInfo = try fileStat(trashDescriptor)
        guard kind(trashInfo) == "dir" else { throw FileRefusal("The Mac Trash is not available.") }
        let (sourceParent, sourceName) = try parentAndName(source)
        defer { close(sourceParent) }
        if kind(try statAt(sourceParent, sourceName)) == "symlink" { throw FileRefusal("Symbolic links cannot be moved through This Mac.") }
        var targetName = sourceName
        if try existsAt(trashDescriptor, targetName) { targetName = "\(sourceName) \(UUID().uuidString)" }
        let moved = renameExclusiveAt(sourceParent, sourceName, trashDescriptor, targetName)
        if moved < 0 {
            if errno == EXDEV { throw FileRefusal("That item is on a different disk from the Mac Trash and was left in place.") }
            throw systemError("Could not move the item to Trash")
        }
        return ["path": source.joined(separator: "/"), "trashed": true]
    case "cleanup_stage":
        guard let purpose = arguments["purpose"] as? String, ["write", "copy"].contains(purpose),
              let token = arguments["token"] as? String, UUID(uuidString: token) != nil else {
            throw FileRefusal("The staging cleanup request is invalid.")
        }
        let parent = try pathComponents(arguments["parent"], allowRoot: true)
        let directory = try openDirectory(parent)
        defer { close(directory) }
        removeEntryIfPresent(directory, ".agentsky-\(purpose)-\(token).tmp")
        return ["cleaned": true]
    default:
        throw FileRefusal("Unknown file operation.")
    }
}

func runSecureFiles(emitResult: ([String: Any]) -> Void) {
    do {
        let rootInfo = try fileStat(rootDescriptor)
        guard kind(rootInfo) == "dir" else { throw FileRefusal("The mounted folder is no longer open.") }
        if CommandLine.arguments.contains("--snapshot-prefix-v1") {
            emitResult(["type": "files-capabilities", "snapshot_prefix": 1])
            fflush(stdout)
        }
        let input = FileHandle.standardInput.readDataToEndOfFile()
        guard let body = try JSONSerialization.jsonObject(with: input) as? [String: Any],
              let operation = body["operation"] as? String,
              let arguments = body["arguments"] as? [String: Any] else {
            throw FileRefusal("The file request is invalid.")
        }
        blockedPaths = (body["blocked"] as? [String] ?? []).map { $0.split(separator: "/", omittingEmptySubsequences: true).map(String.init) }
        if let token = body["staging_token"] as? String {
            guard UUID(uuidString: token) != nil else { throw FileRefusal("The file request is invalid.") }
            stagingToken = token
        } else {
            stagingToken = nil
        }
        emitResult(["type": "files", "ok": true, "result": try performFileOperation(operation, arguments, progress: emitResult)])
    } catch let refusal as FileRefusal {
        emitResult(["type": "files", "ok": false, "code": refusal.code, "message": refusal.message, "remedy": refusal.remedy ?? NSNull()])
        exit(2)
    } catch {
        emitResult(["type": "files", "ok": false, "code": "failed", "message": error.localizedDescription])
        exit(1)
    }
}


/** Binary transfer protocol: one bounded metadata line, then length-prefixed binary chunks.
 * A zero-length commit frame followed by EOF is mandatory, so a caller crash
 * cannot mistake a truncated stream for a successfully finished download. */
func runSecureFileStream(emitResult: ([String: Any]) -> Void) {
    do {
        guard kind(try fileStat(rootDescriptor)) == "dir" else { throw FileRefusal("The mounted folder is no longer open.") }
        let input = FileHandle.standardInput
        var header = Data()
        var ended = false
        while header.count <= 4 * 1024 * 1024 {
            guard let byte = try input.read(upToCount: 1), !byte.isEmpty else { throw FileRefusal("The binary transfer metadata is incomplete.") }
            if byte[byte.startIndex] == 10 { ended = true; break }
            header.append(byte)
        }
        guard ended,
              let request = try JSONSerialization.jsonObject(with: header) as? [String: Any],
              let token = request["staging_token"] as? String, UUID(uuidString: token) != nil else {
            throw FileRefusal("The binary transfer metadata is invalid.")
        }
        stagingToken = token
        blockedPaths = (request["blocked"] as? [String] ?? []).map { $0.split(separator: "/", omittingEmptySubsequences: true).map(String.init) }
        let components = try pathComponents(request["path"], allowRoot: false)
        let (parent, name) = try parentAndName(components)
        defer { close(parent) }
        let replace = request["replace"] as? Bool == true
        if try existsAt(parent, name) {
            if !replace { throw FileRefusal("The destination already exists. Choose another name.") }
            if kind(try statAt(parent, name)) != "file" { throw FileRefusal("Only a regular file can be replaced.") }
        }
        let stagedName = temporaryName("write")
        let descriptor = try openedAt(parent, stagedName, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
        var open = true
        var staged = true
        defer {
            if open { close(descriptor) }
            if staged { removeEntryIfPresent(parent, stagedName) }
        }
        func readExact(_ count: Int) throws -> Data {
            var data = Data()
            while data.count < count {
                guard let chunk = try input.read(upToCount: count - data.count), !chunk.isEmpty else { throw FileRefusal("The binary transfer stopped before its commit frame.") }
                data.append(chunk)
            }
            return data
        }
        var bytes = 0
        while true {
            let lengthBytes = try readExact(4)
            let length = lengthBytes.reduce(0) { ($0 << 8) | Int($1) }
            if length == 0 {
                if let extra = try input.read(upToCount: 1), !extra.isEmpty { throw FileRefusal("Unexpected data after the transfer commit frame.") }
                break
            }
            if length > 1024 * 1024 { throw FileRefusal("A binary transfer chunk is too large.") }
            let chunk = try readExact(length)
            try writeBytes(chunk, descriptor)
            bytes += chunk.count
        }
        try markDownloaded(descriptor)
        if fsync(descriptor) < 0 { throw systemError("Could not finish the transfer") }
        close(descriptor)
        open = false
        if replace, try existsAt(parent, name), kind(try statAt(parent, name)) != "file" { throw FileRefusal("Only a regular file can be replaced.") }
        let saved = replace ? renameReplacingAt(parent, stagedName, parent, name) : renameExclusiveAt(parent, stagedName, parent, name)
        if saved < 0 { throw systemError("Could not save the downloaded file") }
        staged = false
        _ = fsync(parent)
        emitResult(["type": "files", "ok": true, "result": ["path": components.joined(separator: "/"), "bytes": bytes]])
    } catch let refusal as FileRefusal {
        emitResult(["type": "files", "ok": false, "code": refusal.code, "message": refusal.message])
        exit(2)
    } catch {
        emitResult(["type": "files", "ok": false, "code": "failed", "message": error.localizedDescription])
        exit(1)
    }
}
