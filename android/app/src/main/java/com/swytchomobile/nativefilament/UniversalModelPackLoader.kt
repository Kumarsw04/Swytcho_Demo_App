package com.swytchomobile.nativefilament

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.zip.ZipFile

/**
 * ModelPack loader with a single copy of the archive for BOTH geometry and metadata.
 * Uses the existing ModelPackReader for manifest / geometry validation.
 * For public HTTPS storage paths only; do not put private service keys in the URL.
 */
internal object UniversalModelPackLoader {
    data class LoadedPack(
        val pack: ModelPackReader.ModelPack,
        val metadata: UniversalHouseMetadata
    )

    private const val MAX_PACK_BYTES = 80L * 1024L * 1024L
    private const val MAX_JSON_BYTES = 4L * 1024L * 1024L
    private const val CONNECT_TIMEOUT_MS = 12000
    private const val READ_TIMEOUT_MS = 30000

    private const val RUNTIME_PREFIX = "runtime-modelpack:"

    fun load(context: Context, source: String): LoadedPack {
        if (source.startsWith(RUNTIME_PREFIX)) {
            require(source.length <= 64 * 1024) { "Runtime placement request too large" }
            val request = JSONObject(source.removePrefix(RUNTIME_PREFIX))
            val baseUrl = request.getString("baseUrl")
            require(baseUrl.startsWith("https://")) { "Runtime placement requires HTTPS base" }
            val base = loadBase(context, baseUrl).pack
            require(base.electricalNetworkJson == null) { "Runtime example expects a geometry-only base" }
            val result = RuntimePlacementComposer.compose(
                base.modelId, base.geometry, base.nodesJson, base.configJson, request
            ) { filename ->
                val asset = ModelPackReader.fromAsset(context, "v20-appliances/$filename")
                require(asset.modelId == "appliance_" + filename.removeSuffix(".modelpack")) {
                    "Appliance identity mismatch"
                }
                asset.geometry
            }
            val pack = ModelPackReader.ModelPack(
                result.modelId, result.geometry, result.nodesJson, result.configJson, result.networkJson
            )
            val metadata = UniversalHouseMetadata.parse(JSONObject(pack.configJson), JSONObject(pack.nodesJson))
            // Validate every generated anchor/connection before replacing the visible scene.
            val routes = ElectricalCableRouteParser.parse(result.networkJson, result.modelId)
            android.util.Log.i("SWYTCHONativeHouse", "RUNTIME_PLACEMENT: model=${pack.modelId} appliances=${metadata.equipment.size} simulatedBranches=${routes.routes.size}")
            return LoadedPack(pack, metadata)
        }
        return loadBase(context, source)
    }

    private fun loadBase(context: Context, source: String): LoadedPack {
        val file = resolve(context, source)
        val metadata = ZipFile(file).use { zip ->
            val config = JSONObject(readEntry(zip, "config.json"))
            val nodes = JSONObject(readEntry(zip, "nodes.json"))
            UniversalHouseMetadata.parse(config, nodes)
        }
        // Keep ModelPackReader as the authority for manifest and GLB validation.
        val pack = ModelPackReader.fromFile(file)
        require((pack.electricalNetworkJson?.length ?: 0) <= MAX_JSON_BYTES) { "Electrical metadata too large" }
        require(metadata.modelId.isBlank() || metadata.modelId == pack.modelId) {
            "ModelPack modelId does not match its config.json"
        }
        return LoadedPack(pack, metadata)
    }

    private fun readEntry(zip: ZipFile, name: String): String {
        val entry = zip.getEntry(name) ?: error("ModelPack missing $name")
        require(entry.size in 1..MAX_JSON_BYTES) { "Invalid $name size" }
        zip.getInputStream(entry).use { input ->
            val bytes = ByteArray(entry.size.toInt())
            java.io.DataInputStream(input).readFully(bytes)
            require(input.read() == -1) { "$name exceeds declared metadata size" }
            return bytes.toString(Charsets.UTF_8)
        }
    }

    private fun resolve(context: Context, source: String): File {
        if (source.startsWith("https://")) return cachedHttpsFile(context, source)
        if (source.startsWith("asset:")) {
            val relative = source.removePrefix("asset:")
            require(relative.isNotBlank() && !relative.startsWith('/') &&
                relative.split('/').none { it == ".." || it.isBlank() }) {
                "Invalid bundled asset path"
            }
            val target = File(context.cacheDir, "universal-asset-${sha256(relative)}.modelpack")
            if (!target.isFile || target.length() == 0L) {
                context.assets.open(relative).use { input ->
                    FileOutputStream(target).use { output ->
                        input.copyTo(output)
                    }
                }
            }
            return target
        }
        val file = File(source).canonicalFile
        val roots = listOf(context.filesDir.canonicalFile, context.cacheDir.canonicalFile)
        require(roots.any { file.path.startsWith(it.path + File.separator) }) {
            "ModelPack source must be in app-private storage"
        }
        require(file.isFile && file.length() in 1..MAX_PACK_BYTES) { "Invalid local ModelPack" }
        return file
    }

    private fun cachedHttpsFile(context: Context, source: String): File {
        val target = File(context.cacheDir, "universal-${sha256(source)}.modelpack")
        // The model's public URL should be versioned when its bytes change.
        if (target.isFile && target.length() in 1..MAX_PACK_BYTES) return target
        val temporary = File(target.path + ".${Thread.currentThread().id}.part")
        try {
            val connection = URL(source).openConnection() as HttpURLConnection
            connection.connectTimeout = CONNECT_TIMEOUT_MS
            connection.readTimeout = READ_TIMEOUT_MS
            connection.instanceFollowRedirects = false
            connection.setRequestProperty("Accept", "application/octet-stream")
            try {
                require(connection.responseCode == 200) { "ModelPack HTTP ${connection.responseCode}" }
                val declared = connection.contentLengthLong
                require(declared < 0 || declared in 1..MAX_PACK_BYTES) { "ModelPack too large" }
                connection.inputStream.use { input ->
                    FileOutputStream(temporary).use { output ->
                        val buffer = ByteArray(32768)
                        var total = 0L
                        while (true) {
                            val n = input.read(buffer)
                            if (n < 0) break
                            total += n
                            require(total <= MAX_PACK_BYTES) { "ModelPack exceeds size limit" }
                            output.write(buffer, 0, n)
                        }
                        require(total > 0) { "Empty ModelPack" }
                    }
                }
            } finally {
                connection.disconnect()
            }
            // Atomic rename is only used AFTER the stream is fully downloaded.
            if (!temporary.renameTo(target)) {
                temporary.copyTo(target, overwrite = true)
                temporary.delete()
            }
            return target
        } catch (e: Exception) {
            temporary.delete()
            throw e
        }
    }

    private fun sha256(input: String): String {
        return MessageDigest.getInstance("SHA-256")
            .digest(input.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
    }
}
