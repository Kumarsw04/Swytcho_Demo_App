
package com.swytchomobile.nativefilament

import android.content.Context
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.util.zip.ZipInputStream

/**
 * Generic SWYTCHO ModelPack reader.
 *
 * Reads .modelpack ZIP archives from Android assets
 * or app-private local storage.
 */
object ModelPackReader {

    data class ModelPack(
        val modelId: String,
        val geometry: ByteArray,
        val nodesJson: String,
        val configJson: String
    )

    private const val MAX_ENTRY_BYTES = 50 * 1024 * 1024
    private const val MAX_TOTAL_BYTES = 100 * 1024 * 1024

    fun fromAsset(
        context: Context,
        assetPath: String
    ): ModelPack =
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

                require(!entry.isDirectory) {
                    "Unexpected directory in ModelPack: $name"
                }

                require(
                    name in setOf(
                        "geometry.glb",
                        "nodes.json",
                        "config.json",
                        "manifest.json"
                    )
                ) {
                    "Unexpected ModelPack entry: $name"
                }

                require(!entries.containsKey(name)) {
                    "Duplicate ModelPack entry: $name"
                }

                val buffer = ByteArray(8192)
                val output = java.io.ByteArrayOutputStream()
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

        val manifestBytes = requireNotNull(entries["manifest.json"]) {
            "Missing manifest.json"
        }
        val manifest = JSONObject(
            String(manifestBytes, Charsets.UTF_8)
        )

        require(manifest.getString("format") == "swytcho-modelpack") {
            "Invalid ModelPack format"
        }
        require(manifest.getInt("version") == 1) {
            "Unsupported ModelPack version"
        }

        val geometry = requireNotNull(entries["geometry.glb"]) {
            "Missing geometry.glb"
        }
        val nodes = requireNotNull(entries["nodes.json"]) {
            "Missing nodes.json"
        }
        val config = requireNotNull(entries["config.json"]) {
            "Missing config.json"
        }

        require(geometry.size >= 12) {
            "Geometry is too small to be a GLB"
        }
        require(String(geometry, 0, 4, Charsets.US_ASCII) == "glTF") {
            "Invalid GLB geometry"
        }

        val actualHash = MessageDigest
            .getInstance("SHA-256")
            .digest(geometry)
            .joinToString("") { "%02x".format(it) }

        require(
            actualHash.equals(
                manifest.getString("geometrySha256"),
                ignoreCase = true
            )
        ) {
            "Geometry SHA-256 verification failed"
        }

        val nodesJson = String(nodes, Charsets.UTF_8)
        val configJson = String(config, Charsets.UTF_8)

        // Verify JSON can be parsed before giving it to the renderer.
        JSONObject(nodesJson)
        JSONObject(configJson)

        return ModelPack(
            modelId = manifest.getString("modelId"),
            geometry = geometry,
            nodesJson = nodesJson,
            configJson = configJson
        )
    }
}
