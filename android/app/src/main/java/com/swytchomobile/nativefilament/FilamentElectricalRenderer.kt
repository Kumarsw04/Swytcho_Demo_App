package com.swytchomobile.nativefilament

import android.util.Log
import com.google.android.filament.utils.ModelViewer

/**
 * Visualizes electrical flow using pre-authored GLB phase meshes.
 *
 * Supported ModelPack naming contract (for each connectionId):
 *   swytcho_wire__<connectionId>__base
 *   swytcho_wire__<connectionId>__phase_0 ... __phase_3
 *
 * The ModelPack supplies all geometry. This controller only changes scene membership;
 * it does not build meshes, alter glTF materials, or create native resources.
 *
 * Important: phase meshes must depict different visible locations along the wire.
 * Four identical overlapping meshes cannot produce apparent movement.
 *
 * Call bind() after loading each GLB, updateFlow() on state changes, and tick()
 * after ModelViewer.render() so gltfio has populated newly ready renderables.
 */
internal class FilamentElectricalRenderer {
    companion object {
        private const val TAG = "SWYTCHONativeHouse"
        private const val PHASE_COUNT = 4
        private const val MAX_PHASE_STEPS_PER_SECOND = 24f
    }

    private data class Track(
        val id: String,
        val phases: List<IntArray>,
        var energized: Boolean = false,
        var pulseSpeed: Float = 0f,
        var phaseProgress: Float = 0f,
        var shownPhase: Int = -2
    )

    private var viewer: ModelViewer? = null
    private var modelId: String? = null
    private val tracks = linkedMapOf<String, Track>()
    fun drawableIds(): List<String> = tracks.keys.toList()
    private var lastFrameNanos = 0L
    private var dirty = false
    private var lastHiddenEntities: Set<Int>? = null
    private var loggedFirstFrame = false

    /** Drops references only. The owning ModelViewer unloads/destroys GLB entities. */
    fun release() {
        tracks.clear()
        viewer = null
        modelId = null
        lastFrameNanos = 0L
        dirty = false
        lastHiddenEntities = null
        loggedFirstFrame = false
    }

    /** Discard any elapsed-time gap across Android pause/resume. */
    fun pause() {
        lastFrameNanos = 0L
    }

    fun bind(currentViewer: ModelViewer, loadedModelId: String, routes: ElectricalCableRouteMap?) {
        release()
        val asset = currentViewer.asset ?: return
        // Hide incomplete and unmapped phase meshes as well as valid tracks.
        // The base wire remains visible when no meter has a complete route.
        val renderables = currentViewer.engine.renderableManager
        for (entity in asset.renderableEntities) {
            val name = asset.getName(entity) ?: continue
            if (!name.startsWith("swytcho_wire__") || !name.contains("__phase_")) continue
            val ri = renderables.getInstance(entity)
            if (ri != 0) renderables.setLayerMask(ri, 0xff, 0)
        }
        if (routes == null || routes.modelId != loadedModelId) {
            Log.i(TAG, "WIRE_ANIM: no compatible electrical routes for $loadedModelId")
            return
        }
        viewer = currentViewer
        modelId = loadedModelId
        var phaseEntityCount = 0
        val missing = mutableListOf<String>()

        for (id in routes.routes.keys) {
            // Only mesh entities, not named parent nodes / transform-only nodes.
            val phases = (0 until PHASE_COUNT).map { phase ->
                asset.getEntitiesByName("swytcho_wire__${id}__phase_$phase")
                    .filter { entity -> renderables.getInstance(entity) != 0 }
                    .toIntArray()
            }
            if (phases.any { it.isEmpty() }) {
                missing.add(id)
                continue
            }
            tracks[id] = Track(id = id, phases = phases)
            phaseEntityCount += phases.sumOf { it.size }
        }
        dirty = true
        Log.i(
            TAG,
            "WIRE_ANIM: bound model=$loadedModelId " +
                "connections=${tracks.size}/${routes.routes.size} " +
                "phaseEntities=$phaseEntityCount missing=${missing.size}"
        )
        if (missing.isNotEmpty()) {
            Log.w(TAG, "WIRE_ANIM: No complete four-phase mesh group for: ${missing.take(10).joinToString()}")
        }
    }

    /**
     * State updates are triggered by React Native prop changes, never on animation frames.
     * pulseSpeed controls the phase-cycle cadence for this pre-authored-mesh test;
     * true distance-accurate motion will need a cable shader or translated geometry.
     * colorHex is intentionally not applied yet; GLB phase meshes retain authored colors.
     */
    fun updateFlow(flow: ElectricalFlowState?) {
        val accepted = flow?.takeIf { it.modelId == modelId }
        var active = 0
        var changedTracks = 0
        for (track in tracks.values) {
            val state = accepted?.cables?.get(track.id)
            val on = state?.energized == true
            val speed = if (on) (state?.pulseSpeed ?: 0f).coerceIn(0f, 6f) else 0f

            if (track.energized != on || track.pulseSpeed != speed) {
                // Only restart a pulse when a previously-off connection becomes live.
                // Keep its phase when unrelated switches or routes change.
                if (!track.energized && on) track.phaseProgress = 0f
                track.energized = on
                track.pulseSpeed = speed
                changedTracks++
            }
            if (on) active++
        }
        if (changedTracks > 0) {
            dirty = true
            Log.i(TAG, "WIRE_ANIM: model=$modelId active=$active/${tracks.size}")
        }
    }

    /**
     * Runs on the existing Choreographer / Filament UI render thread, after viewer.render().
     * Only changes scene membership when a phase changes or the state is dirty.
     * The hiddenEntities set prevents resurrecting renderables hidden by floor cutaway.
     */
    fun tick(frameTimeNanos: Long, hiddenEntities: Set<Int> = emptySet()) {
        val currentViewer = viewer ?: return
        if (currentViewer.asset == null || tracks.isEmpty()) return
        // ModelViewer asynchronously adds renderables as their GLB resources become ready.
        // Do not add an unready mesh ourselves.
        if (currentViewer.progress < 0.999f) {
            lastFrameNanos = 0L
            return
        }
        val dt = if (lastFrameNanos == 0L) 0f else
            ((frameTimeNanos - lastFrameNanos) / 1_000_000_000.0).toFloat().coerceIn(0f, 0.05f)
        lastFrameNanos = frameTimeNanos
        val hiddenChanged = hiddenEntities !== lastHiddenEntities
        lastHiddenEntities = hiddenEntities
        val scene = currentViewer.scene
        var animated = 0

        for (track in tracks.values) {
            val targetPhase = if (!track.energized) {
                -1
            } else {
                // Four authored phase meshes are four animation samples.
                // Cap the cadence so state changes and slow devices remain usable.
                val stepsPerSecond = (track.pulseSpeed * PHASE_COUNT)
                    .coerceIn(0f, MAX_PHASE_STEPS_PER_SECOND)
                track.phaseProgress = (track.phaseProgress + dt * stepsPerSecond) % PHASE_COUNT
                animated++
                track.phaseProgress.toInt().coerceIn(0, PHASE_COUNT - 1)
            }
            if (!dirty && !hiddenChanged && targetPhase == track.shownPhase) continue

            for (phase in 0 until PHASE_COUNT) {
                val wanted = targetPhase == phase
                for (entity in track.phases[phase]) {
                    val shouldShow = wanted && entity !in hiddenEntities
                    val rm = currentViewer.engine.renderableManager
                    val ri = rm.getInstance(entity)
                    if (ri != 0) rm.setLayerMask(ri, 0xff, if (shouldShow) 1 else 0)
                    val isShown = scene.hasEntity(entity)
                    if (shouldShow && !isShown) scene.addEntity(entity)
                    else if (!shouldShow && isShown) scene.removeEntity(entity)
                }
            }
            track.shownPhase = targetPhase
        }
        dirty = false
        if (!loggedFirstFrame) {
            loggedFirstFrame = true
            Log.i(TAG, "WIRE_ANIM: first ready frame model=$modelId energized=$animated")
        }
    }
}
