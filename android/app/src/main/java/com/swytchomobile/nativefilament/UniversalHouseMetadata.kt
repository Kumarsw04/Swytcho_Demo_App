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
    val label: String
)

internal data class UniversalHouseMetadata(
    val modelId: String,
    val floors: List<UniversalFloor>,
    val equipment: List<UniversalEquipment>,
    val roofGroupName: String?
) {
    companion object {
        private val names = mapOf(
            "solar" to "Solar Panels",
            "ev" to "EV Charging Station",
            "dg" to "DG Generator",
            "pump" to "Water Pump"
        )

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
                val label = names[category] ?: continue // ignore arbitrary façade objects
                if (nodeName.isBlank()) continue
                equipment.add(UniversalEquipment(
                    nodeName = nodeName,
                    assetKey = node.optString("assetKey", "equipment:$category:$i"),
                    category = category,
                    label = label
                ))
            }
            val explicitRoof = config.optString("roofGroup", "").takeIf { it.isNotBlank() }
            val roof = explicitRoof ?: if (roofExists) "swytcho_floor_roof" else null
            return UniversalHouseMetadata(config.optString("modelId", ""), floors, equipment, roof)
        }

        private fun optionalNumber(obj: JSONObject, key: String): Double? {
            if (!obj.has(key) || obj.isNull(key)) return null
            val value = obj.optDouble(key, Double.NaN)
            return value.takeIf { it.isFinite() }
        }
    }
}
