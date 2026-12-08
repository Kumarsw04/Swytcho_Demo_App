package com.swytchomobile.nativefilament

import org.json.JSONObject
import java.util.ArrayDeque

/**
 * SWYTCHO Electrical Network v1.
 *
 * Parses electrical_network.json and determines which declared connections are
 * supplied by an AVAILABLE source through CLOSED switches.
 *
 * This is a topology simulator, not a measurement of current, voltage, breaker
 * condition, protection coordination, or the physical direction of AC energy.
 * It creates no Filament geometry; the wire renderer will consume FlowSnapshot.
 */
class ElectricalNetwork private constructor(
    val modelId: String,
    val anchors: Map<String, Anchor>,
    val nodes: Map<String, Node>,
    val connections: List<Connection>,
    val presets: Map<String, Preset>
) {
    data class Point3(val x: Float, val y: Float, val z: Float)

    data class Anchor(
        val id: String,
        val gltfNodeName: String,
        val position: Point3
    )

    data class Node(
        val id: String,
        val kind: String,
        val anchorId: String,
        val floorId: String?
    )

    data class Connection(
        val id: String,
        val from: String,
        val to: String,
        val anchorPath: List<String>,
        val switchId: String?,
        val sourceId: String?
    )

    data class State(
        val availableSources: Set<String>,
        val closedSwitches: Set<String>
    )

    data class Preset(
        val id: String,
        val state: State,
        val expectedEnergizedEdges: Set<String>?
    )

    data class FlowSnapshot(
        val energizedNodeIds: Set<String>,
        val energizedConnectionIds: Set<String>
    ) {
        fun isConnectionEnergized(connectionId: String): Boolean =
            connectionId in energizedConnectionIds
    }

    private val connectionIds: Set<String> = connections.map { it.id }.toSet()
    private val switchIds: Set<String> = connections.mapNotNull { it.switchId }.toSet()
    private val outbound: Map<String, List<Connection>> = connections.groupBy { it.from }

    /**
     * Treat all listed sources as available, and all listed switches as closed.
     * Every other switch is OPEN. Traverse connections in their declared
     * from->to direction, so backup supplies cannot back-feed the grid edge.
     *
     * The returned set means 'reachable/supplied in this DEMO topology'. It
     * must never be labeled as verified flowing current without telemetry.
     */
    fun evaluate(state: State): FlowSnapshot {
        require(state.availableSources.all { source ->
            nodes[source]?.kind in setOf("supply", "alternate_source")
        }) { "Unknown or non-source electrical source in state" }
        require(state.closedSwitches.all { it in switchIds }) {
            "Unknown electrical switch in state"
        }

        val reached = linkedSetOf<String>()
        val activeEdges = linkedSetOf<String>()
        val queue = ArrayDeque<String>()

        for (source in state.availableSources) {
            if (reached.add(source)) queue.addLast(source)
        }

        while (queue.isNotEmpty()) {
            val current = queue.removeFirst()
            for (edge in outbound[current].orEmpty()) {
                if (edge.switchId != null && edge.switchId !in state.closedSwitches) continue
                if (edge.sourceId != null && edge.sourceId !in state.availableSources) continue
                activeEdges.add(edge.id)
                if (reached.add(edge.to)) queue.addLast(edge.to)
            }
        }
        return FlowSnapshot(reached, activeEdges)
    }

    fun evaluatePreset(id: String): FlowSnapshot {
        val preset = requireNotNull(presets[id]) { "Unknown electrical preset: $id" }
        return evaluate(preset.state)
    }

    /** Null means the preset has no expected edge list for verification. */
    fun presetMatchesExpected(id: String): Boolean? {
        val preset = requireNotNull(presets[id]) { "Unknown electrical preset: $id" }
        val expected = preset.expectedEnergizedEdges ?: return null
        return evaluate(preset.state).energizedConnectionIds == expected
    }

    /**
     * Convert declared GLB-scene-world anchor positions to a polyline for the
     * future Filament renderer. Coordinates are authoritative only for the
     * demonstration model and may not represent actual electrical routes.
     */
    fun routePoints(connectionId: String): List<Point3> {
        val edge = requireNotNull(connections.find { it.id == connectionId }) {
            "Unknown electrical connection: $connectionId"
        }
        return edge.anchorPath.map { id -> anchors.getValue(id).position }
    }

    companion object {
        /** expectedModelId should be the modelId returned by ModelPackReader. */
        fun fromJson(json: String, expectedModelId: String? = null): ElectricalNetwork {
            val root = JSONObject(json)
            require(root.getInt("schemaVersion") == 1) {
                "Unsupported electrical network schemaVersion"
            }
            val modelId = root.getString("modelId")
            require(modelId.isNotBlank()) { "Empty electrical modelId" }
            if (expectedModelId != null) {
                require(modelId == expectedModelId) { "Electrical network modelId mismatch" }
            }

            val anchorMap = linkedMapOf<String, Anchor>()
            val rawAnchors = root.getJSONArray("anchors")
            for (i in 0 until rawAnchors.length()) {
                val a = rawAnchors.getJSONObject(i)
                val id = a.getString("id")
                require(id.isNotBlank() && id !in anchorMap) {
                    "Duplicate or empty anchor: $id"
                }
                val gltfNodeName = a.getString("gltfNodeName")
                require(gltfNodeName.isNotBlank()) { "Missing GLB node name for $id" }
                val p = a.getJSONArray("position")
                require(p.length() == 3) { "Anchor $id requires XYZ" }
                val x = p.getDouble(0)
                val y = p.getDouble(1)
                val z = p.getDouble(2)
                require(x.isFinite() && y.isFinite() && z.isFinite()) {
                    "Non-finite position for anchor $id"
                }
                anchorMap[id] = Anchor(
                    id, gltfNodeName, Point3(x.toFloat(), y.toFloat(), z.toFloat())
                )
            }

            val nodeMap = linkedMapOf<String, Node>()
            val rawNodes = root.getJSONArray("nodes")
            for (i in 0 until rawNodes.length()) {
                val n = rawNodes.getJSONObject(i)
                val id = n.getString("id")
                val anchorId = n.getString("anchor")
                require(id.isNotBlank() && id !in nodeMap) {
                    "Duplicate or empty electrical node: $id"
                }
                require(anchorId in anchorMap) { "Missing anchor $anchorId for node $id" }
                nodeMap[id] = Node(
                    id = id,
                    kind = n.getString("kind"),
                    anchorId = anchorId,
                    floorId = n.optString("floorId").ifBlank { null }
                )
            }

            val parsedEdges = mutableListOf<Connection>()
            val seenEdgeIds = mutableSetOf<String>()
            val rawEdges = root.getJSONArray("connections")
            for (i in 0 until rawEdges.length()) {
                val e = rawEdges.getJSONObject(i)
                val id = e.getString("id")
                val from = e.getString("from")
                val to = e.getString("to")
                require(id.isNotBlank() && seenEdgeIds.add(id)) {
                    "Duplicate or empty connection: $id"
                }
                require(from in nodeMap && to in nodeMap) {
                    "Unknown node in connection $id"
                }
                val pathArray = e.getJSONArray("anchorPath")
                val path = (0 until pathArray.length()).map { j -> pathArray.getString(j) }
                require(path.size >= 2 && path.all { it in anchorMap }) {
                    "Unknown or insufficient path anchors for connection $id"
                }
                require(path.first() == nodeMap.getValue(from).anchorId &&
                        path.last() == nodeMap.getValue(to).anchorId) {
                    "Connection $id anchorPath endpoints do not match from/to nodes"
                }
                val sourceId = e.optString("sourceId").ifBlank { null }
                if (sourceId != null) {
                    require(nodeMap[sourceId]?.kind in setOf("supply", "alternate_source")) {
                        "Invalid sourceId on connection $id"
                    }
                }
                parsedEdges += Connection(
                    id, from, to, path,
                    e.optString("switchId").ifBlank { null },
                    sourceId
                )
            }

            val presetMap = linkedMapOf<String, Preset>()
            if (root.has("simulationPresets")) {
                val rawPresets = root.getJSONArray("simulationPresets")
                for (i in 0 until rawPresets.length()) {
                    val p = rawPresets.getJSONObject(i)
                    val id = p.getString("id")
                    require(id.isNotBlank() && id !in presetMap) {
                        "Duplicate or empty preset: $id"
                    }
                    val expected = if (p.has("expectedEnergizedEdges")) {
                        readStringSet(p, "expectedEnergizedEdges")
                    } else null
                    val state = State(
                        availableSources = readStringSet(p, "availableSources"),
                        closedSwitches = readStringSet(p, "closedSwitches")
                    )
                    require(state.availableSources.all {
                        nodeMap[it]?.kind in setOf("supply", "alternate_source")
                    }) { "Preset $id references an unknown source" }
                    val knownSwitches = parsedEdges.mapNotNull { it.switchId }.toSet()
                    require(state.closedSwitches.all { it in knownSwitches }) {
                        "Preset $id references an unknown switch"
                    }
                    require(expected == null || expected.all { it in seenEdgeIds }) {
                        "Preset $id references an unknown expected connection"
                    }
                    presetMap[id] = Preset(id, state, expected)
                }
            }

            return ElectricalNetwork(
                modelId = modelId,
                anchors = anchorMap,
                nodes = nodeMap,
                connections = parsedEdges,
                presets = presetMap
            )
        }

        private fun readStringSet(json: JSONObject, key: String): Set<String> {
            val array = json.getJSONArray(key)
            return (0 until array.length()).map { array.getString(it) }.toSet()
        }
    }
}
