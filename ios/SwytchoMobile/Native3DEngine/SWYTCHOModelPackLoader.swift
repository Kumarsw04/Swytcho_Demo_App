
import Foundation
import CryptoKit
import ZIPFoundation

// A loaded ModelPack, independent of building type or floor count.
struct SWYTCHOModelPack {
    let modelID: String
    let directoryURL: URL
    let geometryURL: URL
    let nodesURL: URL
    let configurationURL: URL
    let electricalNetworkURL: URL?
}

// Version 1 of the universal SWYTCHO package manifest.
private struct SWYTCHOModelPackManifest: Decodable {
    let format: String
    let version: Int
    let modelId: String
    let geometry: String
    let nodeMap: String
    let configuration: String
    let geometrySha256: String?
    let filesSha256: [String: String]?
    let electricalNetwork: String?
}

enum SWYTCHOModelPackError: Error {
    case invalidSource
    case downloadFailed
    case invalidManifest
    case invalidFilePath
    case missingFile(String)
    case checksumMismatch(String)
    case invalidGeometry
}

enum SWYTCHOModelPackLoader {

    static func load(from modelPath: String) async throws -> SWYTCHOModelPack {
        let fileManager = FileManager.default

        guard let source = URL(string: modelPath),
              source.scheme == "https" || source.isFileURL else {
            throw SWYTCHOModelPackError.invalidSource
        }

        let cacheRoot = fileManager.urls(
            for: .cachesDirectory,
            in: .userDomainMask
        )[0].appendingPathComponent(
            "swytcho-modelpacks",
            isDirectory: true
        )

        try fileManager.createDirectory(
            at: cacheRoot,
            withIntermediateDirectories: true
        )

        // The full URL, including its version query parameter,
        // determines the cache key.
        let cacheKey = sha256(Data(modelPath.utf8))
        let destination = cacheRoot.appendingPathComponent(
            cacheKey,
            isDirectory: true
        )

        // Revalidate existing packages before reusing them.
        if fileManager.fileExists(atPath: destination.path) {
            do {
                return try validatePackage(at: destination)
            } catch {
                try fileManager.removeItem(at: destination)
            }
        }

        let staging = cacheRoot.appendingPathComponent(
            UUID().uuidString,
            isDirectory: true
        )

        try fileManager.createDirectory(
            at: staging,
            withIntermediateDirectories: true
        )

        defer {
            try? fileManager.removeItem(at: staging)
        }

        let archiveURL = staging.appendingPathComponent("download.modelpack")

        if source.isFileURL {
            try fileManager.copyItem(at: source, to: archiveURL)
        } else {
            let (downloaded, response) = try await URLSession.shared.download(
                from: source
            )

            guard let http = response as? HTTPURLResponse,
                  (200...299).contains(http.statusCode) else {
                throw SWYTCHOModelPackError.downloadFailed
            }

            try fileManager.copyItem(at: downloaded, to: archiveURL)
        }

        let archiveSize = try archiveURL.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard archiveSize > 0 && archiveSize <= 80 * 1024 * 1024 else {
            throw SWYTCHOModelPackError.invalidManifest
        }
        let allowed: Set<String> = ["manifest.json", "geometry.glb", "nodes.json", "config.json", "electrical_network.json"]
        var seen = Set<String>()
        let archive = try Archive(url: archiveURL, accessMode: .read)
        for entry in archive {
            let cap: UInt64 = entry.path == "geometry.glb" ? 50 * 1024 * 1024 : 4 * 1024 * 1024
            guard entry.type == .file, allowed.contains(entry.path),
                  seen.insert(entry.path).inserted, entry.uncompressedSize > 0,
                  UInt64(entry.uncompressedSize) <= cap else {
                throw SWYTCHOModelPackError.invalidManifest
            }
        }
        let extracted = staging.appendingPathComponent(
            "contents",
            isDirectory: true
        )

        try fileManager.createDirectory(
            at: extracted,
            withIntermediateDirectories: true
        )

        try fileManager.unzipItem(at: archiveURL, to: extracted)

        // Reject invalid packages before placing them in cache.
        _ = try validatePackage(at: extracted)

        try fileManager.moveItem(at: extracted, to: destination)

        return try validatePackage(at: destination)
    }

    private static func validatePackage(
        at directory: URL
    ) throws -> SWYTCHOModelPack {

        let manifestURL = directory.appendingPathComponent("manifest.json")

        guard FileManager.default.fileExists(atPath: manifestURL.path) else {
            throw SWYTCHOModelPackError.missingFile("manifest.json")
        }

        let manifest = try JSONDecoder().decode(
            SWYTCHOModelPackManifest.self,
            from: Data(contentsOf: manifestURL)
        )

        guard manifest.format == "swytcho-modelpack",
              manifest.version == 1,
              !manifest.modelId.isEmpty,
              manifest.geometry == "geometry.glb", manifest.geometrySha256 != nil,
              manifest.nodeMap == "nodes.json", manifest.configuration == "config.json",
              manifest.electricalNetwork == nil || (manifest.electricalNetwork == "electrical_network.json" &&
                  manifest.filesSha256?["electrical_network.json"] != nil) else {
            throw SWYTCHOModelPackError.invalidManifest
        }

        func resolve(_ path: String) throws -> URL {
            let parts = path.split(
                separator: "/",
                omittingEmptySubsequences: false
            )

            guard !path.isEmpty,
                  !path.hasPrefix("/"),
                  !path.contains("\\"),
                  parts.allSatisfy({
                      !$0.isEmpty && $0 != "." && $0 != ".."
                  }) else {
                throw SWYTCHOModelPackError.invalidFilePath
            }

            let url = directory.appendingPathComponent(path)

            guard FileManager.default.fileExists(atPath: url.path) else {
                throw SWYTCHOModelPackError.missingFile(path)
            }

            return url
        }

        let geometry = try resolve(manifest.geometry)
        let nodes = try resolve(manifest.nodeMap)
        let configuration = try resolve(manifest.configuration)

        // Verify all declared file checksums.
        for (path, expectedHash) in manifest.filesSha256 ?? [:] {
            let file = try resolve(path)
            let actualHash = sha256(
                try Data(contentsOf: file, options: .mappedIfSafe)
            )

            guard actualHash.lowercased() == expectedHash.lowercased() else {
                throw SWYTCHOModelPackError.checksumMismatch(path)
            }
        }

        if let expectedHash = manifest.geometrySha256 {
            let actualHash = sha256(
                try Data(contentsOf: geometry, options: .mappedIfSafe)
            )

            guard actualHash.lowercased() == expectedHash.lowercased() else {
                throw SWYTCHOModelPackError.checksumMismatch(
                    manifest.geometry
                )
            }
        }

        // Validate metadata without hardcoding floors or equipment.
        _ = try JSONSerialization.jsonObject(
            with: Data(contentsOf: nodes)
        )

        _ = try JSONSerialization.jsonObject(
            with: Data(contentsOf: configuration)
        )

        // Confirm that geometry is a binary glTF file.
        let geometryHandle = try FileHandle(forReadingFrom: geometry)
        defer { try? geometryHandle.close() }

        guard try geometryHandle.read(upToCount: 4)
                == Data("glTF".utf8) else {
            throw SWYTCHOModelPackError.invalidGeometry
        }

        let electricalURL: URL?
        if let networkPath = manifest.electricalNetwork {
            electricalURL = try resolve(networkPath)
        } else {
            electricalURL = nil
        }

        return SWYTCHOModelPack(
            modelID: manifest.modelId,
            directoryURL: directory,
            geometryURL: geometry,
            nodesURL: nodes,
            configurationURL: configuration,
            electricalNetworkURL: electricalURL
        )
    }

    private static func sha256(_ data: Data) -> String {
        SHA256.hash(data: data)
            .map { String(format: "%02x", $0) }
            .joined()
    }
}

@objc(SWYTCHOModelPackBridge)
final class SWYTCHOModelPackBridge: NSObject {

    @objc(loadModelPackWithPath:completion:)
    static func loadModelPack(
        withPath path: String,
        completion: @escaping (NSDictionary?, NSError?) -> Void
    ) {
        Task.detached(priority: .userInitiated) {
            do {
                let pack = try await SWYTCHOModelPackLoader.load(
                    from: path
                )

                let result: NSDictionary = [
                    "modelId": pack.modelID,
                    "geometryPath": pack.geometryURL.path,
                    "nodesPath": pack.nodesURL.path,
                    "configurationPath": pack.configurationURL.path,
                    "electricalNetworkPath":
                        pack.electricalNetworkURL?.path ?? ""
                ]

                DispatchQueue.main.async {
                    completion(result, nil)
                }

            } catch {
                DispatchQueue.main.async {
                    completion(nil, error as NSError)
                }
            }
        }
    }
}

