package com.swytchomobile.nativefilament

import org.json.JSONObject

/**
 * A route point supplied by electrical_network.json.
 *
 * IMPORTANT: These are the raw coordinates supplied by the pack, not
 * Filament world-space coordinates. The cable renderer must resolve their
 * coordinate convention and the GLB root transform before drawing them.
 */
internal data class ElectricalRoutePoint(
    val anchorId: String,
    val gltfNodeName: String,
    val x: Float,
    val y: Float,
    val z: Float
)

internal data class ElectricalCableRoute(
    val connectionId: String,
    val fromNodeId: String,
    val toNodeId: String,
    val points: List<ElectricalRoutePoint>
)

internal data class ElectricalCableRouteMap(
    val modelId: String,
    val anchors: Map<String, ElectricalRoutePoint>,
    val routes: Map<String, ElectricalCableRoute>
) {
    val segmentCount: Int
        get() = routes.values.sumOf { (it.points.size - 1).coerceAtLeast(0) }
}

/**
 * Builds reusable route data once per ModelPack, never once per animation frame.
 *
 * The ModelPackReader has already checked the network's checksum and basic
 * references. These additional checks ensure that every route has unique IDs
 * and starts/ends at the anchors referenced by its electrical nodes.
 *
 * No Filament objects are allocated here.
 */
internal object ElectricalCableRouteParser {

    fun parse(json: String, expectedModelId: String): ElectricalCableRouteMap {
        val root = JSONObject(json)
        require(root.getInt("schemaVersion") == 1) {
            "Unsupported electrical-network schemaVersion"
        }
        val modelId = root.getString("modelId").trim()
        require(modelId.isNotEmpty() && modelId == expectedModelId) {
            "Electrical route modelId mismatch: expected=$expectedModelId received=$modelId"
        }

        val anchors = linkedMapOf<String, ElectricalRoutePoint>()
        val anchorArray = root.getJSONArray("anchors")
        for (index in 0 until anchorArray.length()) {
            val anchor = anchorArray.getJSONObject(index)
            val id = anchor.getString("id").trim()
            val gltfNodeName = anchor.getString("gltfNodeName").trim()
            require(id.isNotEmpty() && gltfNodeName.isNotEmpty()) {
                "Electrical anchor $index is missing id or gltfNodeName"
            }
            require(id !in anchors) { "Duplicate electrical anchor: $id" }
            val coordinates = anchor.getJSONArray("position")
            require(coordinates.length() == 3) { "Anchor $id must have XYZ coordinates" }
            val xyz = FloatArray(3) { axis ->
                val raw = coordinates.get(axis)
                require(raw is Number) { "Anchor $id coordinate $axis must be numeric" }
                val value = raw.toFloat()
                require(value.isFinite()) { "Anchor $id coordinate $axis must be finite" }
                value
            }
            anchors[id] = ElectricalRoutePoint(id, gltfNodeName, xyz[0], xyz[1], xyz[2])
        }

        val nodeAnchors = linkedMapOf<String, String>()
        val nodeArray = root.getJSONArray("nodes")
        for (index in 0 until nodeArray.length()) {
            val node = nodeArray.getJSONObject(index)
            val nodeId = node.getString("id").trim()
            val anchorId = node.getString("anchor").trim()
            require(nodeId.isNotEmpty() && nodeId !in nodeAnchors) {
                "Empty or duplicate electrical node ID: $nodeId"
            }
            require(anchorId in anchors) {
                "Electrical node $nodeId references unknown anchor $anchorId"
            }
            nodeAnchors[nodeId] = anchorId
        }

        val routes = linkedMapOf<String, ElectricalCableRoute>()
        val connectionArray = root.getJSONArray("connections")
        for (index in 0 until connectionArray.length()) {
            val connection = connectionArray.getJSONObject(index)
            val id = connection.getString("id").trim()
            val from = connection.getString("from").trim()
            val to = connection.getString("to").trim()
            require(id.isNotEmpty() && id !in routes) {
                "Empty or duplicate connection ID: $id"
            }
            require(from in nodeAnchors && to in nodeAnchors) {
                "Connection $id references an unknown electrical node"
            }

            val path = connection.getJSONArray("anchorPath")
            require(path.length() >= 2) { "Connection $id needs two or more anchors" }
            val points = ArrayList<ElectricalRoutePoint>(path.length())
            for (pointIndex in 0 until path.length()) {
                val anchorId = path.getString(pointIndex)
                points.add(anchors[anchorId]
                    ?: throw IllegalArgumentException(
                        "Connection $id references unknown anchor $anchorId"
                    ))
            }
            require(points.first().anchorId == nodeAnchors[from] &&
                points.last().anchorId == nodeAnchors[to]) {
                "Connection $id endpoints do not match its electrical nodes"
            }
            routes[id] = ElectricalCableRoute(id, from, to, points)
        }
        return ElectricalCableRouteMap(modelId, anchors, routes)
    }
}
