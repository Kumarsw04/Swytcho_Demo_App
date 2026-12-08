package com.swytchomobile.nativefilament

import android.content.Context
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.util.zip.ZipInputStream

/**
 * Reads version-1 SWYTCHO ModelPacks from Android assets or private files.
 * Electrical network metadata is optional, so existing packs remain compatible.
 * This class parses metadata; it does not draw animated wires.
 */
object ModelPackReader {

    data class ModelPack(
        val modelId: String,
        val geometry: ByteArray,
        val nodesJson: String,
        val configJson: String,
        val electricalNetworkJson: String? = null
    )

    private const val MAX_ENTRY_BYTES = 50L * 1024 * 1024
    private const val MAX_TOTAL_BYTES = 100L * 1024 * 1024
    private val allowedEntries = setOf(
        "geometry.glb", "nodes.json", "config.json",
        "manifest.json", "electrical_network.json"
    )

    fun fromAsset(context: Context, assetPath: String): ModelPack =
        context.assets.open(assetPath).use { read(it) }

    fun fromFile(file: File): ModelPack =
        file.inputStream().use { read(it) }

    private fun read(input: InputStream): ModelPack {
        val entries = mutableMapOf<String, ByteArray>()
        var totalBytes = 0L

        ZipInputStream(input).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                val name = entry.name

                require(!entry.isDirectory && name in allowedEntries) {
                    "Unexpected ModelPack entry: $name"
                }
                require(name !in entries) {
                    "Duplicate ModelPack entry: $name"
                }

                val output = ByteArrayOutputStream()
                val buffer = ByteArray(8192)
                var entryBytes = 0L
                while (true) {
                    val count = zip.read(buffer)
                    if (count == -1) break
                    entryBytes += count
                    totalBytes += count
                    require(entryBytes <= MAX_ENTRY_BYTES) {
                        "ModelPack entry exceeds size limit: $name"
                    }
                    require(totalBytes <= MAX_TOTAL_BYTES) {
                        "ModelPack exceeds total size limit"
                    }
                    output.write(buffer, 0, count)
                }
                entries[name] = output.toByteArray()
                zip.closeEntry()
            }
        }

        val manifest = JSONObject(
            requireNotNull(entries["manifest.json"]) {
                "Missing manifest.json"
            }.toString(Charsets.UTF_8)
        )
        require(manifest.getString("format") == "swytcho-modelpack") {
            "Invalid ModelPack format"
        }
        require(manifest.getInt("version") == 1) {
            "Unsupported ModelPack version"
        }
        val modelId = manifest.getString("modelId")
        require(modelId.isNotBlank()) { "Empty ModelPack modelId" }

        val geometry = requireNotNull(entries["geometry.glb"]) {
            "Missing geometry.glb"
        }
        val nodesBytes = requireNotNull(entries["nodes.json"]) {
            "Missing nodes.json"
        }
        val configBytes = requireNotNull(entries["config.json"]) {
            "Missing config.json"
        }

        require(geometry.size >= 12) { "GLB header is too short" }
        require(String(geometry, 0, 4, Charsets.US_ASCII) == "glTF") {
            "Invalid GLB magic"
        }
        val header = ByteBuffer.wrap(geometry).order(ByteOrder.LITTLE_ENDIAN)
        require(header.getInt(4) == 2) { "Unsupported glTF binary version" }
        require(header.getInt(8).toLong() == geometry.size.toLong()) {
            "GLB declared length does not match its actual length"
        }

        require(sha256(geometry).equals(
            manifest.getString("geometrySha256"), ignoreCase = true
        )) { "Geometry SHA-256 verification failed" }

        // Older ModelPacks may not have file-level checksums for JSON entries.
        verifyOptionalFileHash(manifest, "nodes.json", nodesBytes)
        verifyOptionalFileHash(manifest, "config.json", configBytes)

        val nodesJson = nodesBytes.toString(Charsets.UTF_8)
        val configJson = configBytes.toString(Charsets.UTF_8)
        JSONObject(nodesJson)
        JSONObject(configJson)

        val electricalNetworkJson = entries["electrical_network.json"]?.let { bytes ->
            require(manifest.optString("electricalNetwork", "electrical_network.json") ==
                    "electrical_network.json") {
                "Electrical network manifest path mismatch"
            }
            val networkHash = manifest.optJSONObject("filesSha256")
                ?.optString("electrical_network.json").orEmpty()
            require(networkHash.isNotBlank() &&
                    sha256(bytes).equals(networkHash, ignoreCase = true)) {
                "Electrical network SHA-256 verification failed"
            }

            val text = bytes.toString(Charsets.UTF_8)
            val network = JSONObject(text)
            require(network.getInt("schemaVersion") == 1) {
                "Unsupported electrical network schema"
            }
            require(network.getString("modelId") == modelId) {
                "Electrical network modelId mismatch"
            }
            validateNetworkReferences(network)
            text
        }

        return ModelPack(
            modelId = modelId,
            geometry = geometry,
            nodesJson = nodesJson,
            configJson = configJson,
            electricalNetworkJson = electricalNetworkJson
        )
    }

    private fun sha256(data: ByteArray): String = MessageDigest
        .getInstance("SHA-256")
        .digest(data)
        .joinToString("") { "%02x".format(it.toInt() and 0xff) }

    private fun verifyOptionalFileHash(
        manifest: JSONObject,
        filename: String,
        bytes: ByteArray
    ) {
        val expected = manifest.optJSONObject("filesSha256")
            ?.optString(filename).orEmpty()
        if (expected.isNotBlank()) {
            require(sha256(bytes).equals(expected, ignoreCase = true)) {
                "SHA-256 verification failed for $filename"
            }
        }
    }

    private fun validateNetworkReferences(network: JSONObject) {
        val anchorArray = network.getJSONArray("anchors")
        val nodeArray = network.getJSONArray("nodes")
        val connections = network.getJSONArray("connections")
        val anchors = mutableSetOf<String>()
        val nodeIds = mutableSetOf<String>()

        for (i in 0 until anchorArray.length()) {
            val anchor = anchorArray.getJSONObject(i)
            val id = anchor.getString("id")
            require(id.isNotBlank() && anchors.add(id)) {
                "Duplicate or empty electrical anchor: $id"
            }
            require(anchor.getString("gltfNodeName").isNotBlank()) {
                "Missing GLB node name for anchor $id"
            }
            val pos = anchor.getJSONArray("position")
            require(pos.length() == 3) { "Anchor $id needs XYZ coordinates" }
            for (axis in 0 until 3) {
                require(pos.getDouble(axis).isFinite()) {
                    "Invalid coordinate for anchor $id"
                }
            }
        }
        for (i in 0 until nodeArray.length()) {
            val node = nodeArray.getJSONObject(i)
            val id = node.getString("id")
            require(id.isNotBlank() && nodeIds.add(id)) {
                "Duplicate or empty electrical node: $id"
            }
            require(node.getString("anchor") in anchors) {
                "Electrical node $id references an unknown anchor"
            }
        }
        for (i in 0 until connections.length()) {
            val edge = connections.getJSONObject(i)
            val id = edge.getString("id")
            require(edge.getString("from") in nodeIds &&
                    edge.getString("to") in nodeIds) {
                "Connection $id references an unknown electrical node"
            }
            val path = edge.getJSONArray("anchorPath")
            require(path.length() >= 2) {
                "Connection $id must have at least two path anchors"
            }
            for (j in 0 until path.length()) {
                require(path.getString(j) in anchors) {
                    "Connection $id references unknown anchor ${path.getString(j)}"
                }
            }
        }
    }
}
