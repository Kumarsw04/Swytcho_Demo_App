package com.swytchomobile.nativefilament

import org.json.JSONArray
import org.json.JSONObject

/** The V2 ModelPack contract, not tied to a building name or floor count. */
internal data class UniversalFloor(
    val ordinal: Int,
    val id: String,
    val label: String,
    val groupName: String,
    val minY: Double?,
    val maxY: Double?,
    val geometryReady: Boolean
)

internal data class UniversalEquipment(
    val nodeName: String,
    val assetKey: String,
    val category: String,
    val label: String,
    val floorOrdinal: Int? = null,
    val slotId: String? = null
)

internal data class UniversalHouseMetadata(
    val modelId: String,
    val floors: List<UniversalFloor>,
    val equipment: List<UniversalEquipment>,
    val roofGroupName: String?,
    // Optional per-model absolute front heading. Legacy packs use the existing preset.
    val cameraFrontYawDegrees: Double? = null,
    val runtimePlacement: Boolean = false
) {
    companion object {
        private val names = mapOf(
            "solar" to "Solar Panels",
            "ev" to "EV Charging Station",
            "dg" to "DG Generator",
            "pump" to "Water Pump"
        )

        private val structural = setOf("floor", "floor_group", "roof", "building", "room", "wall", "walls",
            "slab", "partition", "facade", "structure", "structural", "geometry",
            "wire", "cable", "connection", "anchor", "none", "unmapped")

        fun parse(config: JSONObject, nodes: JSONObject): UniversalHouseMetadata {
            require(config.optInt("schemaVersion", 0) == 2) { "Expected config schemaVersion 2" }
            require(nodes.optInt("schemaVersion", 0) == 2) { "Expected nodes schemaVersion 2" }
            val sourceFloors = config.optJSONArray("selectableFloors") ?: JSONArray()
            val floors = mutableListOf<UniversalFloor>()
            for (i in 0 until sourceFloors.length()) {
                val item = sourceFloors.getJSONObject(i)
                val id = item.getString("id")
                val groupName = item.getString("groupNodeName")
                require(id.isNotBlank() && groupName.isNotBlank()) { "Invalid floor" }
                require(floors.none { it.id == id || it.groupName == groupName }) { "Duplicate floor ID/group" }
                floors.add(UniversalFloor(
                    ordinal = i,
                    id = id,
                    label = item.optString("label", "Level ${i + 1}"),
                    groupName = groupName,
                    minY = optionalNumber(item, "minY"),
                    maxY = optionalNumber(item, "maxY"),
                    geometryReady = item.optBoolean("floorGeometryReady", true)
                ))
            }
            val sourceNodes = nodes.getJSONArray("nodes")
            val equipment = mutableListOf<UniversalEquipment>()
            var roofExists = false
            for (i in 0 until sourceNodes.length()) {
                val node = sourceNodes.getJSONObject(i)
                val nodeName = node.optString("nodeName", "")
                if (nodeName == "swytcho_floor_roof") roofExists = true
                if (!node.optBoolean("selectable", false)) continue
                val category = node.optString("category", "").lowercase(java.util.Locale.ROOT)
                val key = if (node.isNull("assetKey")) "" else node.optString("assetKey").trim()
                val slot = if (node.isNull("slotId")) null else node.optString("slotId").trim().takeIf { it.isNotEmpty() }
                if (nodeName.isBlank() || category.isBlank() || category in structural ||
                    floors.any { it.groupName == nodeName }) continue
                if (slot != null && slot != key) continue
                if (key.isBlank() && category !in names) continue
                val label = node.optString("displayName").trim().ifBlank { names[category] ?: category }
                equipment.add(UniversalEquipment(
                    nodeName = nodeName,
                    assetKey = key.ifBlank { "equipment:$category:$i" },
                    category = category,
                    label = label,
                    floorOrdinal = floors.firstOrNull { it.id == node.optString("floorId") }?.ordinal,
                    slotId = slot
                ))
            }
            val explicitRoof = config.optString("roofGroup", "").takeIf { it.isNotBlank() }
            val roof = explicitRoof ?: if (roofExists) "swytcho_floor_roof" else null
            val camera = config.optJSONObject("camera")
            val frontYaw = camera?.let { optionalNumber(it, "frontYawDegrees") }
                ?.takeIf { it in -360.0..360.0 }
            return UniversalHouseMetadata(config.optString("modelId", ""), floors, equipment, roof, frontYaw, config.optBoolean("runtimePlacement", false))
        }

        private fun optionalNumber(obj: JSONObject, key: String): Double? {
            if (!obj.has(key) || obj.isNull(key)) return null
            val value = obj.optDouble(key, Double.NaN)
            return value.takeIf { it.isFinite() }
        }
    }
}
