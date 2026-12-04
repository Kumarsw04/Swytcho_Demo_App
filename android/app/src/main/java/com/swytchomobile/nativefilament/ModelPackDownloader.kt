
package com.swytchomobile.nativefilament

import android.content.Context
import android.util.Log
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Downloads a SWYTCHO ModelPack from Supabase.
 *
 * Call from a background thread, never the main UI thread.
 * The returned package has been validated by ModelPackReader.
 */
object ModelPackDownloader {

    private const val TAG = "SWYTCHOModelPack"
    private const val MAX_DOWNLOAD_BYTES = 64L * 1024 * 1024

    private const val STORAGE_HOST =
        "xbzwguhajnisyjpdefmi.supabase.co"

    fun download(
        context: Context,
        modelUrl: String
    ): ModelPackReader.ModelPack {

        val url = URL(modelUrl)

        require(url.protocol == "https") {
            "ModelPack downloads require HTTPS"
        }

        require(url.host == STORAGE_HOST) {
            "Untrusted ModelPack storage host"
        }

        require(
            url.path.startsWith(
                "/storage/v1/object/public/swytcho-models/"
            )
        ) {
            "Invalid ModelPack storage path"
        }

        require(url.path.endsWith(".modelpack")) {
            "Expected a .modelpack file"
        }

        val connection = (
            url.openConnection() as HttpURLConnection
        ).apply {
            requestMethod = "GET"
            connectTimeout = 15000
            readTimeout = 30000
            instanceFollowRedirects = false
        }

        val tempFile = File.createTempFile(
            "swytcho_download_",
            ".modelpack",
            context.cacheDir
        )

        try {
            connection.connect()

            require(connection.responseCode == 200) {
                "Supabase HTTP ${connection.responseCode}"
            }

            var downloadedBytes = 0L

            connection.inputStream.use { input ->
                tempFile.outputStream().use { output ->
                    val buffer = ByteArray(8192)

                    while (true) {
                        val count = input.read(buffer)
                        if (count == -1) break

                        downloadedBytes += count

                        require(
                            downloadedBytes <= MAX_DOWNLOAD_BYTES
                        ) {
                            "ModelPack download exceeds size limit"
                        }

                        output.write(buffer, 0, count)
                    }
                }
            }

            Log.i(
                TAG,
                "ModelPack downloaded: $downloadedBytes bytes"
            )

            val pack = ModelPackReader.fromFile(tempFile)

            Log.i(
                TAG,
                "Validated ModelPack: ${pack.modelId}"
            )

            return pack
        } finally {
            connection.disconnect()
            tempFile.delete()
        }
    }
}
