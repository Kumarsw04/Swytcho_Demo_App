
package com.swytchomobile.nativefilament

import org.json.JSONObject

/**
 * Rendering instructions for one electrical connection.
 */
internal data class CableRenderState(
    val connectionId: String,
    val energized: Boolean,
    val colorHex: String,
    val pulseSpeed: Float
)

/**
 * Electrical rendering state for a single ModelPack.
 */
internal data class ElectricalFlowState(
    val modelId: String,
    val cables: Map<String, CableRenderState>,
    val installed: Map<String, String> = emptyMap(),
    val litFloors: Set<String> = emptySet()
)

/**
 * Parses the shared TypeScript electrical-flow payload.
 *
 * This class does not create Filament resources.
 * It only validates and converts incoming JSON.
 */
internal object FlowStateParser {

    private val colorPattern =
        Regex("^#[0-9a-fA-F]{6}$")

    fun parse(json: String): ElectricalFlowState {
        val root = JSONObject(json)

        require(root.optInt("schemaVersion", -1) == 1) {
            "Unsupported electrical schema version"
        }

        val modelId = root.optString("modelId").trim()

        require(modelId.isNotEmpty()) {
            "Missing modelId"
        }

        val cableArray = root.optJSONArray("cables")
            ?: throw IllegalArgumentException(
                "Missing cables array"
            )

        val cables =
            LinkedHashMap<String, CableRenderState>()

        for (index in 0 until cableArray.length()) {
            val item = cableArray.optJSONObject(index)
                ?: throw IllegalArgumentException(
                    "Invalid cable at index $index"
                )

            val connectionId =
                item.optString("connectionId").trim()

            require(connectionId.isNotEmpty()) {
                "Missing connectionId at index $index"
            }

            val energized = item.opt("energized")
                as? Boolean
                ?: throw IllegalArgumentException(
                    "Invalid energized value for $connectionId"
                )

            val colorHex =
                item.optString("colorHex").trim()

            require(colorPattern.matches(colorHex)) {
                "Invalid color for $connectionId"
            }

            val pulseSpeed =
                (item.opt("pulseSpeed") as? Number)
                    ?.toFloat()
                    ?: throw IllegalArgumentException(
                        "Invalid pulseSpeed for $connectionId"
                    )

            require(
                pulseSpeed.isFinite() && pulseSpeed >= 0f
            ) {
                "Invalid pulseSpeed for $connectionId"
            }

            require(!cables.containsKey(connectionId)) {
                "Duplicate connectionId: $connectionId"
            }

            cables[connectionId] = CableRenderState(
                connectionId = connectionId,
                energized = energized,
                colorHex = colorHex,
                pulseSpeed = pulseSpeed
            )
        }

        val installed = mutableMapOf<String, String>()
        val instances = mutableSetOf<String>()
        root.optJSONArray("inventoryBindings")?.let { bindings ->
            for (index in 0 until bindings.length()) {
                val entry = bindings.getJSONObject(index)
                val slot = entry.getString("slotId")
                val instance = entry.getString("instanceId")
                require(slot.isNotBlank() && instance.isNotBlank() &&
                    slot !in installed && instances.add(instance)) { "Invalid inventory binding" }
                installed[slot] = instance
            }
        }
        return ElectricalFlowState(
            modelId = modelId,
            installed = installed,
            litFloors = mutableSetOf<String>().apply {
                root.optJSONArray("litFloorIds")?.let { ids ->
                    for (i in 0 until ids.length()) add(ids.getString(i))
                }
            },
            cables = cables
        )
    }
}
