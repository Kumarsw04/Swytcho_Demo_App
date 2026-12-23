package com.swytchomobile.nativefilament

import org.json.JSONObject
import org.json.JSONArray
import android.annotation.SuppressLint
import android.util.Log
import android.os.Handler
import android.os.Looper
import android.view.Choreographer
import android.view.MotionEvent
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.view.ViewConfiguration
import android.widget.FrameLayout
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.Event
import com.facebook.react.uimanager.ThemedReactContext
import com.google.android.filament.EntityManager
import com.google.android.filament.LightManager
import com.google.android.filament.MaterialInstance
import com.google.android.filament.Colors
import com.google.android.filament.Skybox
import com.google.android.filament.utils.ModelViewer
import com.google.android.filament.utils.Utils
import java.nio.ByteBuffer
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.max
import kotlin.math.min


/**
 * Embedded Filament viewer. Uses the same camera and lighting as the working
 * NativeHouseTestActivity, but renders inside a React Native view.
 *
 * ModelViewer owns its engine and destroys it automatically when the associated
 * SurfaceView detaches. We create a fresh SurfaceView/ModelViewer on reattach.
 */
class NativeHouseView(
    private val reactContext: ThemedReactContext
) : FrameLayout(reactContext), Choreographer.FrameCallback, LifecycleEventListener {

    companion object {
        private const val TAG = "SWYTCHONativeHouse"
        private const val MODEL_CENTER_Z = -4.0
        private const val BASE_DISTANCE = 5.0
        private const val OVERVIEW_YAW_LIMIT = 45f
        private const val OVERVIEW_PITCH_LIMIT = 25f
        private const val OVERVIEW_PERIOD_SECONDS = 24.0
        private const val OVERVIEW_IDLE_NANOS = 2_000_000_000L
        init { Utils.init() }
    }

    private val cameraController = HouseCameraController().apply { setMode(HouseCameraMode.FRONT) }
    // Keep the existing controller's original preset, not the last user's pose.
    private val frontYaw = cameraController.pose.yawDegrees.toFloat()
    private val frontElevation = cameraController.pose.elevationDegrees.toFloat().coerceIn(0f, 89f)
    private val frontZoom = cameraController.pose.zoom.toFloat()
    private data class OverviewPose(val yaw: Float, val elevation: Float, val zoom: Float)
    private data class RenderedCamera(val yaw: Float, val elevation: Float, val distance: Double, val focusY: Double)
    private val frontPose = OverviewPose(frontYaw, frontElevation, frontZoom)
    private var overview = frontPose
    private var renderedCamera: RenderedCamera? = null
    private var overviewResetFrom: OverviewPose? = null
    private var overviewResetElapsed = 0.0
    private var overviewFrameNanos = 0L
    private var overviewResumeAfter = 0L
    private var overviewPhase = 0.0
    private var lastCameraResetKey = 0
    private var touchActive = false
    private var pickEpoch = 0L
    private var closingCameraFrom: RenderedCamera? = null
    private var closingStartProgress = 0f
    private val choreographer = Choreographer.getInstance()
    // Do not remove child views while ViewGroup is dispatching detachment:
    // ModelViewer already destroys its Filament Engine on SurfaceView detach.
    private val cleanupHandler = Handler(Looper.getMainLooper())
    private var pendingDetachedCleanup: Runnable? = null
    private var surfaceView: SurfaceView? = null
    private var modelViewer: ModelViewer? = null
    private var sunEntity = 0
    private var skybox: Skybox? = null
    private var modelPath: String? = null
    // Latest electrical-flow state received from the shared TypeScript engine.
    private var pendingFlowStatePayload: String? = null
    private var activeElectricalModelId: String? = null
    private var activeElectricalFlow: ElectricalFlowState? = null
    // Parsed cable paths for the currently loaded ModelPack (not Filament entities).
    private var activeCableRoutes: ElectricalCableRouteMap? = null
    // Animates pre-authored cable phase meshes without rebuilding GLB geometry.
    private val electricalRenderer = FilamentElectricalRenderer()
    private var modelRequestVersion = 0L
    private var queuedModel: UniversalModelPackLoader.LoadedPack? = null
    private var queuedModelVersion = -1L
    private var loadingSource: String? = null
    private var loadingVersion = -1L


    /** Called by React Native when the active test user changes. */
    fun setModelPath(value: String?) {
        val next = value?.trim()?.takeIf { it.isNotEmpty() }
        if (modelPath == next) return
        modelPath = next
        modelRequestVersion++
        queuedModel = null
        queuedModelVersion = -1L
        Log.i(TAG, "ModelPack selection changed: ${describeSource(next)} (request=$modelRequestVersion)")
        // If the SurfaceView is already attached, start the new download.
        // The actual glTF replacement happens on the main render thread.
        requestSelectedModel()
    }

    /**
     * Receives electrical updates through the React Native Codegen view prop.
     * Electrical calculations remain in shared TypeScript.
     */
    fun setFlowStateJson(value: String?) {
        if (disposed || pendingFlowStatePayload == value) return

        pendingFlowStatePayload = value
        refreshElectricalFlow()
    }

    /**
     * Validates the electrical payload and accepts it only for the loaded ModelPack.
     * Do not blank visible cables before applying every valid update.
     */
    // Layer state survives asynchronous gltfio scene additions and floor restoration.
    // Apply only when bindings change, independently of appliance ON/OFF state.
    private val inventoryMeshes = mutableMapOf<Int, String>()
    private var installedSlots: Map<String, String>? = null

    private fun applyInventoryLayers() {
        val viewer = modelViewer ?: return
        if (inventoryMeshes.isEmpty()) return
        val current = activeElectricalFlow?.installed.orEmpty()
        if (installedSlots == current) return
        ++pickEpoch
        clearHighlight()
        val rm = viewer.engine.renderableManager
        for ((entity, slot) in inventoryMeshes) {
            val ri = rm.getInstance(entity)
            if (ri != 0) rm.setLayerMask(ri, 0xff, if (slot in current) 1 else 0)
        }
        installedSlots = current
    }

    private fun refreshElectricalFlow() {
        try {
            parseElectricalUpdate()
        } finally {
            applyInventoryLayers()
            floorLightDirty = true
        }
    }

    private fun parseElectricalUpdate() {
        val json = pendingFlowStatePayload

        if (json.isNullOrBlank()) {
            activeElectricalFlow = null
            electricalRenderer.updateFlow(null)
            Log.i(TAG, "FLOW_BRIDGE: No electrical payload")
            return
        }

        try {
            val state = FlowStateParser.parse(json)
            val loadedModelId = activeElectricalModelId

            if (loadedModelId == null ||
                state.modelId != loadedModelId
            ) {
                activeElectricalFlow = null
                electricalRenderer.updateFlow(null)
                Log.i(
                    TAG,
                    "FLOW_BRIDGE: Waiting for model=${state.modelId}, " +
                        "loaded=${loadedModelId ?: "none"}"
                )
                return
            }

            activeElectricalFlow = state
            electricalRenderer.updateFlow(state)
            activeCableRoutes?.let { routeMap ->
                val missingRoutes = state.cables.keys - routeMap.routes.keys
                if (missingRoutes.isNotEmpty()) {
                    Log.w(
                        TAG,
                        "FLOW_ROUTES: ${missingRoutes.size} flow IDs have no cable path: " +
                            missingRoutes.take(8).joinToString(", ")
                    )
                }
            }

            val energized = state.cables.values.count {
                it.energized
            }

            Log.i(
                TAG,
                "FLOW_BRIDGE: Validated model=${state.modelId} " +
                    "energized=$energized/${state.cables.size}"
            )

        } catch (error: Exception) {
            activeElectricalFlow = null
            electricalRenderer.updateFlow(null)
            Log.e(
                TAG,
                "FLOW_BRIDGE: Invalid electrical payload",
                error
            )
        }
    }



    private fun describeSource(source: String?): String =
        if (source?.startsWith("runtime-modelpack:") == true) "runtime placement request"
        else if (source?.startsWith("https://") == true) "HTTPS" else "local"

    private fun requestSelectedModel() {
        val source = modelPath ?: return
        val viewer = modelViewer ?: return
        if (disposed || !isAttachedToWindow) return
        val version = modelRequestVersion
        if (loadingVersion == version && loadingSource == source) return
        loadingVersion = version
        loadingSource = source
        Log.i(TAG, "Downloading selected ModelPack (request=$version): ${describeSource(source)}")
        Thread {
            try {
                val pack = UniversalModelPackLoader.load(context, source)
                post {
                    if (disposed || !isAttachedToWindow ||
                        modelViewer !== viewer || version != modelRequestVersion) return@post
                    queuedModel = pack
                    queuedModelVersion = version
                    Log.i(TAG, "ModelPack ready for replacement: ${pack.pack.modelId}")
                    startRendering()
                }
            } catch (error: Exception) {
                Log.e(TAG, "ModelPack download/validation failed: ${error.javaClass.simpleName}")
                post {
                    if (!disposed && modelViewer === viewer && version == modelRequestVersion) {
                        emitModelPackLoaded("", """{"loadError":"ModelPack download or validation failed"}""")
                    }
                }
            }
        }.start()
    }

    /**
     * Replace only the glTF scene, never the ModelViewer / Filament engine.
     * Keep the previous building visible while downloading its replacement.
     * Wait for the current glTFio asynchronous resource load to complete
     * before asking ModelViewer to unload it.
     */
    private fun applyQueuedModelIfReady() {
        val viewer = modelViewer ?: return
        val bundle = queuedModel ?: return
        val pack = bundle.pack
        if (queuedModelVersion != modelRequestVersion || disposed) {
            queuedModel = null
            return
        }
        if (viewer.asset != null && viewer.progress < 0.999f) return
        queuedModel = null
        try {
            // Clear the old electrical identity before unloading the old asset.
            activeElectricalModelId = null
            activeElectricalFlow = null
            activeCableRoutes = null
            electricalRenderer.release()
            // These instances reference the CURRENT asset. Restore and
            // release them while its renderable entities still exist.
            clearCurrentModelState()
            val buffer = ByteBuffer.allocateDirect(pack.geometry.size)
            buffer.put(pack.geometry)
            buffer.flip()
            // loadModelGlb performs destroyModel internally.
            viewer.loadModelGlb(buffer)
            checkNotNull(viewer.asset) {
                "Filament did not create an asset for ${pack.modelId}"
            }
            viewer.transformToUnitCube()
            cacheModelNames()
            bindUniversalMetadata(bundle.metadata)
            // Parse pack-specific electrical paths once. Do not create cable meshes
            // until the anchors' coordinate space has been confirmed.
            activeCableRoutes = pack.electricalNetworkJson?.let { networkJson ->
                try {
                    ElectricalCableRouteParser.parse(networkJson, pack.modelId)
                } catch (error: Exception) {
                    Log.e(TAG, "FLOW_ROUTES: Invalid cable routes for ${pack.modelId}", error)
                    null
                }
            }
            activeCableRoutes?.let { routeMap ->
                val missingNodeNames = routeMap.anchors.values
                    .map { it.gltfNodeName }
                    .distinct()
                    .filter { viewer.asset?.getFirstEntityByName(it) == 0 }
                Log.i(
                    TAG,
                    "FLOW_ROUTES: model=${pack.modelId} " +
                        "connections=${routeMap.routes.size} " +
                        "segments=${routeMap.segmentCount} " +
                        "unmatchedGLBAnchorNodes=${missingNodeNames.size}"
                )
                if (missingNodeNames.isNotEmpty()) {
                    Log.w(
                        TAG,
                        "FLOW_ROUTES: Unmatched GLB anchor names: " +
                            missingNodeNames.take(8).joinToString(", ")
                    )
                }
            }
            // Bind pre-authored phase meshes to the validated network connection IDs.
            electricalRenderer.bind(viewer, pack.modelId, activeCableRoutes)
            // Associate electrical state with the newly loaded ModelPack.
            activeElectricalModelId = pack.modelId
            refreshElectricalFlow()
            // The old G+3 demos are not generic ModelPack capabilities.
            // Do not install demo-specific effects on uploaded user houses.
            applyCamera()
            // Codegen may have supplied selectedFloor before GLB geometry was ready.
            pendingSelectedFloor?.let { requested ->
                pendingSelectedFloor = null
                setSelectedFloor(requested)
            }
            Log.i(TAG, "ModelPack loaded into Filament: ${pack.modelId}")
            emitModelPackLoaded(
                pack.modelId,
                buildingEnvelope(pack)
            )
        } catch (error: Exception) {
            emitModelPackLoaded("", """{"loadError":"Unable to load GLB geometry"}""")
            Log.e(TAG, "ModelPack scene replacement failed: ${pack.modelId}", error)
        }
    }

    // ModelPack bytes and V2 metadata are read together by UniversalModelPackLoader.
    private var selectedFloor = -1
    private var pendingSelectedFloor: Int? = null
    private val renderableNames = mutableMapOf<Int, String>()

    // Preserve the original material binding for every selected primitive.
    // Never edit glTFio's potentially shared original material instances.
    private data class MaterialSwap(
        val entity: Int,
        val primitive: Int,
        val original: MaterialInstance,
        val highlight: MaterialInstance
    )

    private val materialSwaps = mutableListOf<MaterialSwap>()
    private val powerMaterials = mutableMapOf<String, List<MaterialSwap>>()
    private var floorLightDirty = false

    // Resolve against the Filament hierarchy, never a per-building registry.
    private fun buildingEnvelope(pack: ModelPackReader.ModelPack): String {
        val floors = JSONArray()
        for (level in activeFloors) {
            if (level.meshEntities.isEmpty()) continue
            floors.put(JSONObject().put("id",level.meta.id).put("label",level.meta.label)
                .put("ordinal",level.meta.ordinal))
        }
        val found = universalPicks.values.map { it.assetKey }.toSet()
        val items = JSONArray()
        val rows = JSONObject(pack.nodesJson).getJSONArray("nodes")
        for (i in 0 until rows.length()) {
            val n = rows.optJSONObject(i) ?: continue
            if (!n.optBoolean("selectable") || n.optString("assetKey") !in found ||
                n.optString("category") in setOf("floor", "floor_group") || !n.isNull("slotId")) continue
            val item = JSONObject()
            for (field in listOf("nodeName","assetKey","category","floorId","role","meterId","electricalNodeId"))
                if (!n.isNull(field)) item.put(field,n.optString(field))
            items.put(item)
        }
        val info = JSONObject().put("floors",floors).put("equipment",items)
            .put("drawable", JSONArray(electricalRenderer.drawableIds()))
        return JSONObject(pack.electricalNetworkJson ?: "{}").put("buildingView",info).toString()
    }

    // Some host projects use a Filament Java binding without the two-argument
    // duplicate API. Resolve once per viewer. A fresh instance gives a solid
    // tint on those builds. The original instance is always restored on OFF.
    private val duplicateMaterial by lazy(LazyThreadSafetyMode.NONE) {
        try {
            MaterialInstance::class.java.getMethod(
                "duplicate", MaterialInstance::class.java, String::class.java
            )
        } catch (_: NoSuchMethodException) { null }
    }

    private fun floorTint(src: MaterialInstance): MaterialInstance {
        val clone = try {
            duplicateMaterial?.invoke(null, src, "Floor active") as? MaterialInstance
        } catch (_: ReflectiveOperationException) { null }
        return clone ?: src.material.createInstance()
    }

    // Only replace materials on floor geometry, never on equipment or animated
    // wires. Preserve the original texture bindings and restore them on OFF.
    private fun updateFloorLights(wanted: Set<String>) {
        val viewer = modelViewer ?: return
        val rm = viewer.engine.renderableManager
        for (key in powerMaterials.keys.toList()) {
            if (key in wanted) continue
            for (swap in powerMaterials.remove(key).orEmpty()) {
                val ri = rm.getInstance(swap.entity)
                if (ri != 0) rm.setMaterialInstanceAt(ri, swap.primitive, swap.original)
                viewer.engine.destroyMaterialInstance(swap.highlight)
            }
        }
        for (level in activeFloors) {
            val key = level.meta.id
            if (key !in wanted || key in powerMaterials) continue
            val changed = mutableListOf<MaterialSwap>()
            powerMaterials[key] = changed
            for (entity in level.meshEntities) {
                if (universalPicks[entity]?.category != "floor" || entity in roofRenderableEntities ||
                    renderableNames[entity]?.startsWith("swytcho_wire__") == true) continue
                val ri = rm.getInstance(entity)
                if (ri == 0) continue
                for (i in 0 until rm.getPrimitiveCount(ri)) {
                    val src = rm.getMaterialInstanceAt(ri,i) ?: continue
                    val mat = src.material
                    if (!mat.hasParameter("emissiveFactor") && !mat.hasParameter("baseColorFactor")) continue
                    val copy = floorTint(src)
                    if (mat.hasParameter("baseColorFactor"))
                        copy.setParameter("baseColorFactor", Colors.RgbaType.LINEAR, 0.42f, 1f, 0.68f, 1f)
                    if (mat.hasParameter("emissiveFactor"))
                        copy.setParameter("emissiveFactor", Colors.RgbType.LINEAR, 0.05f, 0.48f, 0.22f)
                    rm.setMaterialInstanceAt(ri,i,copy)
                    changed.add(MaterialSwap(entity,i,src,copy))
                }
            }
        }
    }

    private data class PickedObject(
        val label: String,
        val category: String,
        val floor: Int? = null
    )

    /** Stable logical key for a named GLB object; NOT a backend meter/device ID. */
    private fun assetKeyFor(name: String, picked: PickedObject): String {
        val lower = name.lowercase(java.util.Locale.ROOT)
        return when (picked.category) {
            "floor" -> picked.floor?.let { "floor:$it" } ?: ""
            "solar" -> "solar:roof"
            "dg" -> "dg:generator"
            "pump" -> "pump:water"
            "ev" -> {
                // GLB has two separate chargers, *_0 and *_1.
                val match = Regex("^ev_charger_(?:screen_)?(\\d+)").find(lower)
                match?.groupValues?.get(1)?.let { "ev:$it" } ?: ""
            }
            "lift" -> "lift:shared"
            "tank" -> "tank:roof"
            "roof" -> "roof:main"
            else -> "" // Unmapped geometry stays visible, never gains fake telemetry.
        }
    }

    // UNIVERSAL FLOOR / EQUIPMENT CONTROLLER
    // All selection identities are sourced from the currently loaded ModelPack.
    // The GLB hierarchy is resolved by actual Filament entity names + transform parents.
    // Never assume one specific building, floor count, or renderable name prefix.
    private data class ActiveFloor(
        val meta: UniversalFloor,
        val groupEntity: Int,
        val originalTransform: FloatArray,
        val meshEntities: MutableList<Int> = mutableListOf()
    )
    private data class AssetPick(
        val label: String,
        val category: String,
        val assetKey: String,
        val floorOrdinal: Int? = null,
        val equipmentFloorOrdinal: Int? = null
    )
    private data class LiftGroup(
        val entity: Int,
        val original: FloatArray,
        val offset: Float
    )
    private val activeFloors = mutableListOf<ActiveFloor>()
    private val universalPicks = mutableMapOf<Int, AssetPick>()
    private val risingGroups = mutableListOf<LiftGroup>()
    private val hiddenRenderables = linkedSetOf<Int>()
    private val roofRenderableEntities = linkedSetOf<Int>()
    private val roofGroupIds = linkedSetOf<Int>()
    private val equipmentRoots = mutableMapOf<Int, UniversalEquipment>()
    private var universalMetadata: UniversalHouseMetadata? = null
    private var cutawayFloor = -1
    private var cutawayTarget = 0f
    private var cutawayProgress = 0f
    private var previousCutawayFrame = 0L
    private var aboveHidden = false
    private var cutawayFocusY = 0.0
    private var liftFloorSpan = 1f
    private var inspectYaw = 0f
    private var inspectElevation = 83f
    private var inspectZoom = 1f

    private fun bindUniversalMetadata(meta: UniversalHouseMetadata) {
        universalMetadata = meta
        activeFloors.clear()
        universalPicks.clear()
        risingGroups.clear()
        hiddenRenderables.clear()
        roofRenderableEntities.clear()
        roofGroupIds.clear()
        equipmentRoots.clear()
        inventoryMeshes.clear()
        installedSlots = null
        aboveHidden = false
        val viewer = modelViewer ?: return
        val asset = viewer.asset ?: return
        val tm = viewer.engine.transformManager
        for (floor in meta.floors) {
            if (!floor.geometryReady) continue
            val groupEntity = asset.getEntitiesByName(floor.groupName).singleOrNull() ?: continue
            if (groupEntity == 0) {
                Log.w(TAG, "Floor group not found in GLB: ${floor.groupName}")
                continue
            }
            val instance = tm.getInstance(groupEntity)
            if (instance == 0) continue
            activeFloors.add(ActiveFloor(floor, groupEntity,
                tm.getTransform(instance, FloatArray(16)).clone()))
        }
        meta.roofGroupName?.let { name ->
            val root = asset.getFirstEntityByName(name)
            if (root != 0) roofGroupIds.add(root)
        }
        for (equipment in meta.equipment) {
            val roots = asset.getEntitiesByName(equipment.nodeName)
            if (roots.size != 1 && (equipment.slotId != null || equipment.category !in setOf("solar", "ev", "dg", "pump"))) continue
            for (root in roots) if (root != 0) equipmentRoots[root] = equipment
        }
        // Classify actual renderable entities by walking transform-parent ancestry.
        for (meshEntity in asset.renderableEntities) {
            var entity = meshEntity
            var floor: ActiveFloor? = null
            var equipment: UniversalEquipment? = null
            var isRoof = false
            for (depth in 0 until 64) {
                if (entity == 0) break
                if (equipment == null) equipment = equipmentRoots[entity]
                if (floor == null) floor = activeFloors.firstOrNull { it.groupEntity == entity }
                if (entity in roofGroupIds) isRoof = true
                val instance = tm.getInstance(entity)
                entity = if (instance != 0) tm.getParent(instance) else 0
            }
            equipment?.slotId?.let { inventoryMeshes[meshEntity] = it }
            floor?.meshEntities?.add(meshEntity)
            if (isRoof) roofRenderableEntities.add(meshEntity)
            val selection = when {
                equipment != null -> AssetPick(equipment!!.label, equipment!!.category,
                    equipment!!.assetKey, equipmentFloorOrdinal = equipment!!.floorOrdinal ?: floor?.meta?.ordinal)
                floor != null -> AssetPick(floor!!.meta.label, "floor",
                    floor!!.meta.let { "floor:${it.id}" }, floor!!.meta.ordinal)
                else -> null
            }
            if (selection != null) universalPicks[meshEntity] = selection
        }
        Log.i(TAG, "Universal ModelPack: ${meta.modelId}: mapped " +
            "${activeFloors.size}/${meta.floors.size} floors, " +
            "${universalPicks.size} selectable renderables, " +
            "${equipmentRoots.size} equipment roots")
    }

    private fun selectedFloorBandHeight(ordinal: Int): Float {
        val floors = universalMetadata?.floors ?: return 1f
        val floor = floors.firstOrNull { it.ordinal == ordinal } ?: return 1f
        val predecessor = floors.filter { it.ordinal < ordinal }
            .maxByOrNull { it.ordinal }
        val lower = floor.minY ?: predecessor?.maxY
        val upper = floor.maxY
        val height = if (lower != null && upper != null) (upper - lower).toFloat() else 0f
        if (height > 0.0001f) return height

        val upperBounds = floors.sortedBy { it.ordinal }.mapNotNull { it.maxY }
        if (upperBounds.size > 1) {
            val average = (upperBounds.last() - upperBounds.first()) /
                (upperBounds.size - 1)
            if (average > 0.0001) return average.toFloat()
        }
        return 1f
    }

    private fun beginFloorExploration(floor: Int) {
        val viewer = modelViewer ?: return
        val selected = activeFloors.firstOrNull { it.meta.ordinal == floor } ?: return
        if (cutawayFloor != -1) resetCutaway()
        overviewResetFrom = null
        pauseOverviewOrbit()
        cutawayFloor = floor
        cutawayTarget = 1f
        previousCutawayFrame = 0L
        inspectYaw = 0f
        inspectElevation = if (universalMetadata?.runtimePlacement == true) 58f else 83f
        inspectZoom = if (universalMetadata?.runtimePlacement == true) 1.35f else 1f
        liftFloorSpan = selectedFloorBandHeight(floor)
        val tm = viewer.engine.transformManager
        risingGroups.clear()
        hiddenRenderables.clear()
        for (level in activeFloors) {
            if (level.meta.ordinal < floor) {
                hiddenRenderables.addAll(level.meshEntities)
            }
            if (level.meta.ordinal <= floor) continue
            val offset = liftFloorSpan * (0.6f + 0.19f *
                (level.meta.ordinal - floor).toFloat())
            risingGroups.add(LiftGroup(level.groupEntity, level.originalTransform, offset))
            hiddenRenderables.addAll(level.meshEntities)
        }
        // Roof needs its own group even though it isn't a selectable floor.
        for (roof in roofGroupIds) {
            val instance = tm.getInstance(roof)
            if (instance != 0) {
                val original = tm.getTransform(instance, FloatArray(16)).clone()
                risingGroups.add(LiftGroup(roof, original, liftFloorSpan * 1.8f))
            }
        }
        hiddenRenderables.addAll(roofRenderableEntities)
        // Hide rooftop solar only in floor-inspection mode; it remains pickable in overview.
        for ((mesh, item) in universalPicks) {
            if (item.category == "solar") hiddenRenderables.add(mesh)
        }
        val box = viewer.asset?.boundingBox
        if (box != null) {
            val mid = when {
                selected.meta.minY != null && selected.meta.maxY != null ->
                    (selected.meta.minY + selected.meta.maxY) / 2.0
                selected.meta.maxY != null ->
                    selected.meta.maxY - liftFloorSpan / 2.0
                else -> box.center[1].toDouble()
            }
            val extent = 2f * max(box.halfExtent[0], max(box.halfExtent[1], box.halfExtent[2]))
            cutawayFocusY = if (extent > 0.00001f)
                (2.0 * (mid - box.center[1]) / extent).coerceIn(-1.0, 1.0)
                else 0.0
        } else cutawayFocusY = 0.0
        startRendering()
    }

    private fun closeFloorExploration() {
        if (cutawayFloor == -1 || cutawayTarget == 0f) return
        // Even a Back press during opening must start from the rendered pose.
        closingCameraFrom = renderedCamera
        closingStartProgress = cutawayProgress
        cameraController.setMode(HouseCameraMode.FRONT)
        overview = frontPose
        pauseOverviewOrbit()
        cutawayTarget = 0f
        previousCutawayFrame = 0L
        startRendering()
    }

    private fun resetCutaway() {
        val viewer = modelViewer
        if (viewer != null) {
            if (aboveHidden) {
                hiddenRenderables.forEach { viewer.scene.addEntity(it) }
                aboveHidden = false
            }
            val tm = viewer.engine.transformManager
            for (group in risingGroups) {
                val instance = tm.getInstance(group.entity)
                if (instance != 0) tm.setTransform(instance, group.original)
            }
        }
        risingGroups.clear()
        hiddenRenderables.clear()
        closingCameraFrom = null
        closingStartProgress = 0f
        cutawayFloor = -1
        cutawayTarget = 0f
        cutawayProgress = 0f
        previousCutawayFrame = 0L
        inspectYaw = 0f
        inspectElevation = 83f
        inspectZoom = 1f
    }

    private fun smoothStep(t: Float): Float {
        val x = t.coerceIn(0f, 1f)
        return x * x * (3f - 2f * x)
    }

    private fun updateCutaway(frameTimeNanos: Long) {
        if (cutawayFloor < 0) return
        if (cutawayProgress == cutawayTarget && previousCutawayFrame != 0L) return
        val dt = if (previousCutawayFrame == 0L) 0.016f else
            ((frameTimeNanos - previousCutawayFrame) / 1_000_000_000f).coerceIn(0f, 0.05f)
        previousCutawayFrame = frameTimeNanos
        val delta = dt / 0.72f
        cutawayProgress = when {
            cutawayProgress < cutawayTarget -> min(cutawayTarget, cutawayProgress + delta)
            cutawayProgress > cutawayTarget -> max(cutawayTarget, cutawayProgress - delta)
            else -> cutawayProgress
        }
        val eased = smoothStep(cutawayProgress)
        val viewer = modelViewer ?: return
        val tm = viewer.engine.transformManager
        // Move only group transforms, not hundreds of child meshes every frame.
        for (group in risingGroups) {
            val instance = tm.getInstance(group.entity)
            if (instance == 0) continue
            val matrix = group.original.clone()
            // GLBs in the prepared packs are Y-up. Matrix[13] is local Y translation.
            matrix[13] += group.offset * eased
            tm.setTransform(instance, matrix)
        }
        val hide = cutawayTarget == 1f && cutawayProgress >= 0.995f
        if (aboveHidden != hide) {
            if (hide) hiddenRenderables.forEach { viewer.scene.removeEntity(it) }
            else hiddenRenderables.forEach { viewer.scene.addEntity(it) }
            aboveHidden = hide
        }
        applyCutawayCamera(eased)
        if (cutawayTarget == 0f && cutawayProgress <= 0f) {
            resetCutaway()
            applyCamera()
            pauseOverviewOrbit()
        }
    }

    private fun applyCutawayCamera(progress: Float) {
        val closing = closingCameraFrom
        if (cutawayTarget == 0f && closing != null) {
            val t = if (closingStartProgress > 0f)
                smoothStep(1f - cutawayProgress / closingStartProgress) else 1f
            applyRenderedCamera(RenderedCamera(
                closing.yaw + (frontYaw - closing.yaw) * t,
                closing.elevation + (frontElevation - closing.elevation) * t,
                closing.distance + (BASE_DISTANCE / frontZoom.toDouble() - closing.distance) * t,
                closing.focusY * (1.0 - t)
            ))
            return
        }
        applyRenderedCamera(RenderedCamera(
            overview.yaw * (1f - progress) + inspectYaw * progress,
            overview.elevation * (1f - progress) + inspectElevation * progress,
            (BASE_DISTANCE / overview.zoom.toDouble()) * (1.0 - progress) +
                (2.8 / inspectZoom.toDouble()) * progress,
            cutawayFocusY * progress
        ))
    }

    private var pressedX = 0f
    private var pressedY = 0f
    private var pressedAt = 0L
    private var canTap = false
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop

    private var running = false
    private var hostActive = true
    private var disposed = false

    private var lastX = Float.NaN
    private var lastY = Float.NaN
    private var lastPinchDistance = 0f

    init {
        setBackgroundColor(android.graphics.Color.rgb(64, 80, 89))
        reactContext.addLifecycleEventListener(this)
        // Initialized on attachment so Android can create/destroy the Surface safely.
    }

    fun setCameraMode(value: String?) {
        if (cutawayFloor != -1) return // floor inspection owns the camera
        val next = if (value == "top") HouseCameraMode.TOP else HouseCameraMode.FRONT
        if (cameraController.mode != next) {
            cameraController.setMode(next)
            // Back sets front and the reset key in the same React commit. The
            // reset key animates from the camera currently on screen.
            if (next == HouseCameraMode.FRONT) beginOverviewReset()
            else {
                overviewResetFrom = null
                val pose = cameraController.pose
                overview = OverviewPose(pose.yawDegrees.toFloat(),
                    pose.elevationDegrees.toFloat().coerceIn(0f, 89f), pose.zoom.toFloat())
                applyCamera()
            }
            resetTouch()
            pauseOverviewOrbit()
        }
    }

    fun setCameraResetKey(key: Int) {
        if (disposed || lastCameraResetKey == key) return
        lastCameraResetKey = key
        returnToOverview()
    }

    private fun returnToOverview() {
        selectedFloor = -1
        pendingSelectedFloor = null
        ++pickEpoch
        clearHighlight()
        if (cutawayFloor != -1) closeFloorExploration()
        else beginOverviewReset()
    }

    private fun beginOverviewReset() {
        cameraController.setMode(HouseCameraMode.FRONT)
        if (overviewResetFrom == null) {
            overviewResetFrom = overview
            overviewResetElapsed = 0.0
        }
        if (modelViewer?.asset == null) {
            overview = frontPose
            overviewResetFrom = null
        }
        pauseOverviewOrbit()
    }

    /** Existing RN selectedFloor prop uses the ModelPack's floor ordinal. */
    fun setSelectedFloor(floor: Int) {
        if (disposed) return
        // The selectedFloor prop can arrive before any ModelPack finishes loading.
        if (floor >= 0 && activeFloors.isEmpty()) {
            pendingSelectedFloor = floor
            return
        }
        pendingSelectedFloor = null
        val next = if (floor == -1) -1 else
            activeFloors.firstOrNull { it.meta.ordinal == floor }?.meta?.ordinal ?: return
        if (selectedFloor == next &&
            ((next == -1 && cutawayTarget == 0f) ||
            (next >= 0 && cutawayTarget == 1f))) return
        if (next == -1) {
            returnToOverview()
        } else {
            selectedFloor = next
            clearHighlight()
            beginFloorExploration(next)
        }
    }

    /** Restores original glTF material bindings BEFORE disposing temporary instances. */
    private fun clearHighlight() {
        val viewer = modelViewer
        if (viewer == null) {
            materialSwaps.clear()
            return
        }
        val renderables = viewer.engine.renderableManager
        // Restoration comes first; Filament must never render a freed material.
        for (swap in materialSwaps) {
            val instance = renderables.getInstance(swap.entity)
            if (instance != 0) {
                renderables.setMaterialInstanceAt(instance, swap.primitive, swap.original)
            }
        }
        for (swap in materialSwaps) {
            viewer.engine.destroyMaterialInstance(swap.highlight)
        }
        materialSwaps.clear()
    }

    private fun matchesSelection(
        name: String,
        picked: PickedObject,
        exactName: String?
    ): Boolean {
        val lower = name.lowercase(java.util.Locale.ROOT)
        return when (picked.category) {
            "floor" -> picked.floor != null && lower.startsWith("floor_${picked.floor}_")
            "solar" -> lower.startsWith("roof_solar_panel_") || lower.startsWith("roof_solar_frame_")
            "dg" -> lower.startsWith("dg_")
            "ev" -> {
                val index = exactName?.lowercase(java.util.Locale.ROOT)?.let {
                    Regex("^ev_charger_(?:screen_)?(\\d+)").find(it)?.groupValues?.get(1)
                }
                if (index == null) lower.startsWith("ev_charger_") else
                    lower.startsWith("ev_charger_${index}") ||
                        lower.startsWith("ev_charger_screen_${index}")
            }
            "pump" -> lower == "water_pump" || lower.startsWith("pump_")
            "lift" -> lower.startsWith("lift_")
            "tank" -> lower == "roof_water_tank"
            "roof" -> lower.startsWith("roof_") || lower.startsWith("rooftop_")
            else -> name == exactName
        }
    }

    /**
     * Apply static emissive highlighting only to the selected GLB surfaces.
     * Our current GLB uses vertex colors, with no authored glTF materials.
     * These per-primitive instances preserve vertex colors while adding a soft tint.
     * No animation or bloom is needed for selection feedback.
     */
    private fun highlightMeshes(picked: PickedObject, exactName: String?) {
        val viewer = modelViewer ?: return
        clearHighlight()
        val renderables = viewer.engine.renderableManager
        var highlighted = 0
        for ((entity, name) in renderableNames) {
            if (!matchesSelection(name, picked, exactName) ||
                name.contains("__pulse_")) continue
            val instance = renderables.getInstance(entity)
            if (instance == 0) continue
            for (primitive in 0 until renderables.getPrimitiveCount(instance)) {
                val original = renderables.getMaterialInstanceAt(instance, primitive) ?: continue
                val material = original.material
                // Do not assume arbitrary future GLBs use the same shader parameters.
                if (!material.hasParameter("emissiveFactor")) continue

                val glowing = material.createInstance()
                try {
                    // Our clean test GLB has COLOR_0 vertex colors but no textures.
                    // Give the new material instance known-safe PBR parameter defaults.
                    if (material.hasParameter("baseColorFactor")) {
                        glowing.setParameter(
                            "baseColorFactor", Colors.RgbaType.LINEAR,
                            1.0f, 1.0f, 1.0f, 1.0f
                        )
                    }
                    for (param in listOf(
                        "baseColorIndex", "normalIndex", "metallicRoughnessIndex",
                        "aoIndex", "emissiveIndex", "clearCoatIndex",
                        "clearCoatRoughnessIndex", "clearCoatNormalIndex"
                    )) {
                        if (material.hasParameter(param)) glowing.setParameter(param, -1)
                    }
                    if (material.hasParameter("metallicFactor")) {
                        glowing.setParameter("metallicFactor", 0.0f)
                    }
                    if (material.hasParameter("roughnessFactor")) {
                        glowing.setParameter("roughnessFactor", 0.85f)
                    }
                    glowing.setParameter(
                        "emissiveFactor", Colors.RgbType.LINEAR,
                        0.07f, 0.8f, 0.35f
                    )
                    if (material.hasParameter("emissiveStrength")) {
                        glowing.setParameter("emissiveStrength", 1.0f)
                    }
                    renderables.setMaterialInstanceAt(instance, primitive, glowing)
                    materialSwaps.add(MaterialSwap(entity, primitive, original, glowing))
                    highlighted++
                } catch (error: Exception) {
                    viewer.engine.destroyMaterialInstance(glowing)
                    Log.w(TAG, "Could not highlight primitive $primitive of $name", error)
                }
            }
        }
        Log.i(TAG, "Highlighted $highlighted GLB primitives for ${picked.label}")
    }

/**
 * Reports the loaded ModelPack's electrical configuration
 * to the shared TypeScript engine.
 */
private inner class ModelPackLoadedEvent(
    surfaceId: Int,
    viewId: Int,
    private val payload: WritableMap
) : Event<ModelPackLoadedEvent>(surfaceId, viewId) {

    override fun getEventName(): String = "onModelPackLoaded"

    override fun getEventData(): WritableMap = payload
}

    private fun emitModelPackLoaded(
        modelId: String,
        electricalNetworkJson: String?
    ) {
        if (disposed || id <= 0) return

        val payload = Arguments.createMap().apply {
            putString("modelId", modelId)
            putString("electricalNetworkJson", electricalNetworkJson ?: "")
        }

        val event = ModelPackLoadedEvent(
            UIManagerHelper.getSurfaceId(reactContext),
            id,
            payload
        )

        UIManagerHelper.getEventDispatcherForReactTag(
            reactContext,
            id
        )?.dispatchEvent(event)

        Log.i(
            TAG,
            "MODEL_PACK_EVENT: model=$modelId electricalNetwork=${!electricalNetworkJson.isNullOrBlank()}"
        )
    }


    /**
     * React Native receives a floor ID, never a continuous camera-move event.
     * No live energy reading is inferred from the selected geometry.
     */
    private inner class FloorSelectedEvent(
        surfaceId: Int,
        viewId: Int,
        private val payload: WritableMap
    ) : Event<FloorSelectedEvent>(surfaceId, viewId) {
        override fun getEventName(): String = "onFloorSelected"
        override fun getEventData(): WritableMap = payload
    }

    private fun emitFloorSelected(floor: Int) {
        if (id <= 0 || disposed) return
        val dispatcher = UIManagerHelper.getEventDispatcherForReactTag(reactContext, id)
        val event = FloorSelectedEvent(
            UIManagerHelper.getSurfaceId(reactContext),
            id,
            Arguments.createMap().apply { putInt("floor", floor) }
        )
        dispatcher?.dispatchEvent(event)
    }

    /** Report picked GLB identity to React Native, without claiming live telemetry. */
    private inner class ObjectSelectedEvent(
        surfaceId: Int,
        viewId: Int,
        private val payload: WritableMap
    ) : Event<ObjectSelectedEvent>(surfaceId, viewId) {
        override fun getEventName(): String = "onObjectSelected"
        override fun getEventData(): WritableMap = payload
    }

    private fun emitObjectSelected(picked: PickedObject, name: String, isCleared: Boolean = false, assetKeyOverride: String? = null) {
        if (id <= 0 || disposed) return
        val key = if (isCleared) "" else assetKeyOverride ?: assetKeyFor(name, picked)
        val event = ObjectSelectedEvent(
            UIManagerHelper.getSurfaceId(reactContext),
            id,
            Arguments.createMap().apply {
                putString("assetKey", key)
                putString("nodeName", if (isCleared) "" else name)
                putString("category", if (isCleared) "none" else picked.category)
                putInt("floor", if (isCleared) -1 else picked.floor ?: -1)
            }
        )
        UIManagerHelper.getEventDispatcherForReactTag(reactContext, id)?.dispatchEvent(event)
    }

    /** Picking is filtered strictly by the current ModelPack V2 metadata. */
    private fun pickObject(surface: SurfaceView, x: Float, y: Float) {
        val viewer = modelViewer ?: return
        if (viewer.asset == null || queuedModel != null) return
        val requestedVersion = modelRequestVersion
        val requestedPick = ++pickEpoch
        val handler = surface.handler ?: return
        if (surface.width < 1 || surface.height < 1) return
        val px = x.toInt().coerceIn(0, surface.width - 1)
        val py = (surface.height - 1 - y.toInt()).coerceIn(0, surface.height - 1)
        viewer.view.pick(px, py, handler) { hit ->
            if (disposed || modelViewer !== viewer || !isAttachedToWindow ||
                requestedVersion != modelRequestVersion || requestedPick != pickEpoch) return@pick
            // Empty space is the gesture for leaving floor inspection.
            if (hit.renderable == 0 && cutawayFloor != -1) {
                returnToOverview()
                emitFloorSelected(-1)
                return@pick
            }
            if (renderableNames[hit.renderable]?.startsWith("swytcho_wire__") == true) return@pick
            val selection = universalPicks[hit.renderable] ?: return@pick
            val slot = inventoryMeshes[hit.renderable]
            val identity = if (slot == null) selection.assetKey else installedSlots?.get(slot) ?: return@pick
            val name = renderableNames[hit.renderable] ?: selection.label
            if (selection.floorOrdinal != null) {
                if (cutawayFloor != -1) {
                    if (selection.floorOrdinal == cutawayFloor) {
                        returnToOverview()
                        emitFloorSelected(-1)
                    }
                    return@pick
                }
                setSelectedFloor(selection.floorOrdinal)
                emitFloorSelected(selection.floorOrdinal)
                emitObjectSelected(
                    PickedObject(selection.label, "floor", selection.floorOrdinal),
                    name, assetKeyOverride = selection.assetKey)
            } else {
                // All categories explicitly declared by the active ModelPack
                // are selectable; do not hardcode the original demo equipment.
                val picked = PickedObject(selection.label, selection.category, selection.equipmentFloorOrdinal)
                if (cutawayFloor == -1 || hit.renderable !in hiddenRenderables) {
                    clearHighlight()
                    emitObjectSelected(picked, name, assetKeyOverride = identity)
                }
            }
        }
    }

    private fun cacheModelNames() {
        renderableNames.clear()
        val asset = modelViewer?.asset ?: return
        for (entity in asset.renderableEntities) {
            asset.getName(entity)?.let { renderableNames[entity] = it }
        }
        Log.i(TAG, "Cached ${renderableNames.size} GLB renderables")
    }

    override fun onAttachedToWindow() {
        // A ModelViewer becomes invalid after its SurfaceView detaches.
        // If a quick Home-tab return beats the deferred cleanup Runnable,
        // clear the already-detached old children BEFORE ViewGroup reattaches
        // them. Never remove a child that is still attached to the window.
        cancelDetachedChildrenRemoval()
        if (!disposed && modelViewer == null && childCount > 0) {
            val allChildrenDetached = (0 until childCount).all { index ->
                !getChildAt(index).isAttachedToWindow
            }
            if (allChildrenDetached) {
                removeAllViews()
                Log.i(TAG, "Cleared stale detached house views before Home reattach")
            } else {
                Log.w(TAG, "Stale house child still attached; keeping it to avoid double detach")
            }
        }
        super.onAttachedToWindow()
        if (!disposed && modelViewer == null && childCount == 0) {
            Log.i(TAG, "Creating fresh Filament viewer on Home return")
            createViewer() // requestSelectedModel reloads the existing modelPath.
        }
        startRendering()
    }

    private fun clearCurrentModelState() {
        activeCableRoutes = null
        // Restore original materials and transforms before unloading.
        clearHighlight()
        updateFloorLights(emptySet())
        resetCutaway()

        // Reset camera animation on model replacement, retaining the explicit mode.
        previousCutawayFrame = 0L
        ++pickEpoch
        overviewResetFrom = null
        renderedCamera = null
        if (cameraController.mode == HouseCameraMode.FRONT) overview = frontPose
        else {
            val pose = cameraController.pose
            overview = OverviewPose(pose.yawDegrees.toFloat(),
                pose.elevationDegrees.toFloat().coerceIn(0f, 89f), pose.zoom.toFloat())
        }
        pauseOverviewOrbit()

        // Clear model-specific identity and selection state.
        activeFloors.clear()
        universalPicks.clear()
        equipmentRoots.clear()
        roofGroupIds.clear()
        roofRenderableEntities.clear()
        universalMetadata = null
        inventoryMeshes.clear()
        installedSlots = null
        renderableNames.clear()
        selectedFloor = -1

        Log.i(TAG, "Previous ModelPack state cleared")
    }


    private fun createViewer() {
        val surface = SurfaceView(context)
        surface.layoutParams = LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )

        // Registered BEFORE ModelViewer's own detach listener, so we release our
        // light and skybox before its engine is destroyed.
        surface.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) = Unit
            override fun onViewDetachedFromWindow(v: View) {
                stopRendering()
                clearHighlight()
                updateFloorLights(emptySet())
                resetCutaway()
                electricalRenderer.release()
                releaseExtras()
            }
        })
        installTouch(surface)
        addView(surface)
        surfaceView = surface

        try {
            val viewer = ModelViewer(surface, manipulator = null)
            modelViewer = viewer
            setupLighting(viewer)

            // Load whichever ModelPack React Native selected. Prop arrival can
            // occur either before or after this viewer is created.
            requestSelectedModel()


        } catch (error: Exception) {
            Log.e(TAG, "Could not initialize embedded house renderer", error)
            stopRendering()
            clearHighlight()
            resetCutaway()
            releaseExtras()
            // Detaching the SurfaceView also releases ModelViewer's engine.
            removeView(surface)
            modelViewer = null
            surfaceView = null
            renderableNames.clear()
            post {
                if (!disposed && modelViewer == null)
                    emitModelPackLoaded("", """{"loadError":"Unable to initialize renderer"}""")
            }
        }
    }

    private fun setupLighting(viewer: ModelViewer) {
        val engine = viewer.engine
        skybox = Skybox.Builder()
            .color(0.78f, 0.85f, 0.84f, 1.0f)
            .build(engine)
        viewer.scene.skybox = skybox

        sunEntity = EntityManager.get().create()
        LightManager.Builder(LightManager.Type.DIRECTIONAL)
            .color(1.0f, 0.98f, 0.94f)
            .intensity(110_000.0f)
            .direction(-0.5f, -1.0f, 0.8f)
            .castShadows(false)
            .build(engine, sunEntity)
        viewer.scene.addEntity(sunEntity)
    }

    private fun releaseExtras() {
        val viewer = modelViewer ?: return
        if (sunEntity != 0) {
            viewer.scene.removeEntity(sunEntity)
            viewer.engine.destroyEntity(sunEntity)
            EntityManager.get().destroy(sunEntity)
            sunEntity = 0
        }
        skybox?.let {
            viewer.scene.skybox = null
            viewer.engine.destroySkybox(it)
        }
        skybox = null
    }

    private fun applyCamera() {
        applyRenderedCamera(RenderedCamera(overview.yaw, overview.elevation,
            BASE_DISTANCE / overview.zoom.toDouble(), 0.0))
    }

    private fun applyRenderedCamera(pose: RenderedCamera) {
        val viewer = modelViewer ?: return
        renderedCamera = pose
        // Keep all orbit/reset/inspection math in the legacy relative camera space.
        // Apply the current pack's front-heading offset only at the final lookAt.
        // Missing metadata means zero offset; geometry and placement anchors stay unchanged.
        val modelHeadingOffset = universalMetadata?.cameraFrontYawDegrees
            ?.minus(frontYaw.toDouble()) ?: 0.0
        val yaw = Math.toRadians(pose.yaw.toDouble() + modelHeadingOffset)
        val heading = universalMetadata?.cameraFrontYawDegrees
        val pitch = if (heading != null && cameraController.mode == HouseCameraMode.FRONT)
            (pose.elevation - frontElevation * (1f - smoothStep(cutawayProgress))).coerceAtLeast(0f) else pose.elevation
        val elevation = Math.toRadians(pitch.toDouble())
        val horizontal = pose.distance * cos(elevation)
        viewer.camera.lookAt(
            horizontal * sin(yaw),
            pose.focusY + pose.distance * sin(elevation),
            MODEL_CENTER_Z - horizontal * cos(yaw),
            0.0, pose.focusY, MODEL_CENTER_Z,
            0.0, 1.0, 0.0
        )
    }

    private fun pauseOverviewOrbit() {
        overviewFrameNanos = 0L
        overviewResumeAfter = System.nanoTime() + OVERVIEW_IDLE_NANOS
    }

    private fun advanceOverviewCamera(frameTimeNanos: Long) {
        if (cutawayFloor != -1 || activeElectricalModelId == null || modelViewer?.asset == null) return
        val resetFrom = overviewResetFrom
        if (resetFrom != null) {
            if (overviewFrameNanos != 0L) {
                overviewResetElapsed += ((frameTimeNanos - overviewFrameNanos) / 1_000_000_000.0)
                    .coerceIn(0.0, 0.05)
            }
            overviewFrameNanos = frameTimeNanos
            val t = smoothStep((overviewResetElapsed / 0.45).toFloat())
            overview = OverviewPose(
                resetFrom.yaw + (frontYaw - resetFrom.yaw) * t,
                resetFrom.elevation + (frontElevation - resetFrom.elevation) * t,
                resetFrom.zoom + (frontZoom - resetFrom.zoom) * t
            )
            if (t >= 1f) {
                overview = frontPose
                overviewResetFrom = null
                pauseOverviewOrbit()
            }
            applyCamera()
            return
        }
        if (cameraController.mode != HouseCameraMode.FRONT) return
        if (touchActive) {
            pauseOverviewOrbit()
            return
        }
        if (frameTimeNanos < overviewResumeAfter) return
        if (overviewFrameNanos == 0L) {
            overviewPhase = kotlin.math.asin(((overview.yaw - frontYaw) /
                OVERVIEW_YAW_LIMIT).toDouble().coerceIn(-1.0, 1.0))
            overviewFrameNanos = frameTimeNanos
            return
        }
        val dt = ((frameTimeNanos - overviewFrameNanos) / 1_000_000_000.0).coerceIn(0.0, 0.05)
        overviewFrameNanos = frameTimeNanos
        overviewPhase = (overviewPhase + dt * 2.0 * Math.PI / OVERVIEW_PERIOD_SECONDS) % (2.0 * Math.PI)
        overview = overview.copy(yaw = frontYaw + (OVERVIEW_YAW_LIMIT * sin(overviewPhase)).toFloat())
        applyCamera()
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun installTouch(surface: SurfaceView) {
        surface.setOnTouchListener { view, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    touchActive = true
                    pauseOverviewOrbit()
                    view.parent?.requestDisallowInterceptTouchEvent(true)
                    pressedX = event.x
                    pressedY = event.y
                    pressedAt = event.eventTime
                    canTap = overviewResetFrom == null && (cutawayFloor == -1 || cutawayProgress >= 1f && cutawayTarget == 1f)
                    lastX = event.x
                    lastY = event.y
                    lastPinchDistance = 0f
                }
                MotionEvent.ACTION_POINTER_DOWN -> {
                    canTap = false
                    lastX = Float.NaN
                    lastY = Float.NaN
                    lastPinchDistance = pointerDistance(event)
                }
                MotionEvent.ACTION_MOVE -> {
                    pauseOverviewOrbit()
                    if (overviewResetFrom != null) return@setOnTouchListener true
                    if (kotlin.math.abs(event.x - pressedX) > touchSlop ||
                        kotlin.math.abs(event.y - pressedY) > touchSlop) {
                        canTap = false
                    }
                    if (event.pointerCount >= 2) {
                        canTap = false
                        val distance = pointerDistance(event)
                        if (lastPinchDistance > 0f && distance > 0f) {
                            if (cutawayFloor != -1) {
                                if (cutawayProgress >= 1f && cutawayTarget == 1f) {
                                    inspectZoom = (inspectZoom * distance / lastPinchDistance)
                                        .coerceIn(0.75f, if (universalMetadata?.runtimePlacement == true) 3.5f else 1.6f)
                                    applyCutawayCamera(1f)
                                }
                            } else {
                                val scale = distance / lastPinchDistance
                                if (scale.isFinite() && scale > 0f) {
                                    overview = overview.copy(zoom = (overview.zoom * scale)
                                        .coerceIn(frontZoom * 0.65f, frontZoom * 2.5f))
                                    applyCamera()
                                }
                            }
                        }
                        lastPinchDistance = distance
                        lastX = Float.NaN
                        lastY = Float.NaN
                    } else {
                        if (lastX.isFinite() && lastY.isFinite()) {
                            val dx = event.x - lastX
                            val dy = event.y - lastY
                            if (dx != 0f || dy != 0f) {
                                if (cutawayFloor != -1) {
                                    if (cutawayProgress >= 1f && cutawayTarget == 1f) {
                                        inspectYaw = (inspectYaw + dx / view.width * 100f)
                                            .coerceIn(if (universalMetadata?.runtimePlacement == true) -180f else -60f,
                                                if (universalMetadata?.runtimePlacement == true) 180f else 60f)
                                        inspectElevation = (inspectElevation - dy / view.height * 65f)
                                            .coerceIn(if (universalMetadata?.runtimePlacement == true) 30f else 62f, 86f)
                                        applyCutawayCamera(1f)
                                    }
                                } else {
                                    val width = view.width.toFloat().coerceAtLeast(1f)
                                    val height = view.height.toFloat().coerceAtLeast(1f)
                                    val maxElevation = if (cameraController.mode == HouseCameraMode.TOP)
                                        89f else (frontElevation + OVERVIEW_PITCH_LIMIT).coerceAtMost(89f)
                                    overview = overview.copy(
                                        yaw = (overview.yaw + dx / width * 180f)
                                            .coerceIn(frontYaw - OVERVIEW_YAW_LIMIT, frontYaw + OVERVIEW_YAW_LIMIT),
                                        elevation = (overview.elevation - dy / height * 90f)
                                            .coerceIn(frontElevation.coerceAtMost(maxElevation), maxElevation)
                                    )
                                    applyCamera()
                                }
                            }
                        }
                        lastX = event.x
                        lastY = event.y
                    }
                }
                MotionEvent.ACTION_UP -> {
                    touchActive = false
                    pauseOverviewOrbit()
                    view.parent?.requestDisallowInterceptTouchEvent(false)
                    if (canTap && overviewResetFrom == null && event.eventTime - pressedAt < 450) {
                        pickObject(surface, event.x, event.y)
                    }
                    resetTouch()
                    canTap = false
                }
                MotionEvent.ACTION_POINTER_UP -> {
                    canTap = false
                    resetTouch()
                }
                MotionEvent.ACTION_CANCEL -> {
                    touchActive = false
                    pauseOverviewOrbit()
                    view.parent?.requestDisallowInterceptTouchEvent(false)
                    canTap = false
                    resetTouch()
                }
            }
            true
        }
    }

    private fun pointerDistance(event: MotionEvent): Float {
        if (event.pointerCount < 2) return 0f
        val dx = event.getX(1) - event.getX(0)
        val dy = event.getY(1) - event.getY(0)
        return sqrt(dx * dx + dy * dy)
    }

    private fun resetTouch() {
        lastX = Float.NaN
        lastY = Float.NaN
        lastPinchDistance = 0f
    }

    private fun startRendering() {
        if (!running && hostActive && isAttachedToWindow && modelViewer != null) {
            running = true
            choreographer.postFrameCallback(this)
        }
    }

    private fun stopRendering() {
        running = false
        choreographer.removeFrameCallback(this)
        electricalRenderer.pause()
        touchActive = false
        pauseOverviewOrbit()
    }

    override fun doFrame(frameTimeNanos: Long) {
        if (!running) return
        applyQueuedModelIfReady()
        updateCutaway(frameTimeNanos)
        advanceOverviewCamera(frameTimeNanos)
        if (floorLightDirty && (modelViewer?.progress ?: 0f) >= 0.999f) {
            floorLightDirty = false
            updateFloorLights(activeElectricalFlow?.litFloors.orEmpty())
        }
        modelViewer?.render(frameTimeNanos)
        // ModelViewer adds GLB renderables asynchronously while drawing. Sync visibility
        // AFTER rendering so phase meshes can be toggled on the following frame.
        electricalRenderer.tick(
            frameTimeNanos,
            if (aboveHidden) hiddenRenderables else emptySet()
        )
        if (running) choreographer.postFrameCallback(this)
    }

    override fun onHostResume() {
        hostActive = true
        pauseOverviewOrbit()
        startRendering()
    }

    override fun onHostPause() {
        hostActive = false
        stopRendering()
        // Resume floor transitions from a fresh frame delta.
        previousCutawayFrame = 0L
    }

    override fun onHostDestroy() {
        dispose()
    }

    /**
     * ViewGroup detaches its CHILDREN before invoking this parent callback.
     * Therefore ModelViewer's SurfaceView listener has ALREADY destroyed the
     * Filament Engine when this callback runs. Removing the children here would
     * dispatch SurfaceView detachment a second time and crash in flushAndWait.
     */
    override fun onDetachedFromWindow() {
        modelRequestVersion++ // Invalidate downloads from the detached viewer.
        queuedModel = null
        queuedModelVersion = -1L
        loadingVersion = -1L
        loadingSource = null
        stopRendering()
        // Never call removeAllViews() or any Filament Engine method here.
        super.onDetachedFromWindow()
        forgetDetachedViewer()
        // Wait for Android to finish clearing this ViewGroup's attach state.
        // Once detached, removing child references cannot trigger a 2nd
        // SurfaceView / ModelViewer detachment notification.
        scheduleDetachedChildrenRemoval()
    }

    private fun cancelDetachedChildrenRemoval() {
        pendingDetachedCleanup?.let { cleanupHandler.removeCallbacks(it) }
        pendingDetachedCleanup = null
    }

    private fun scheduleDetachedChildrenRemoval() {
        cancelDetachedChildrenRemoval()
        val task = Runnable {
            pendingDetachedCleanup = null
            if (!isAttachedToWindow) {
                // Safe only AFTER the parent has completed detachment.
                removeAllViews()
            }
        }
        pendingDetachedCleanup = task
        cleanupHandler.post(task)
    }

    /** Pure Kotlin-reference cleanup; no Filament Engine calls here. */
    private fun forgetDetachedViewer() {
        powerMaterials.clear()
        floorLightDirty = false
        // The old GLB/engine no longer exists. Preserve only the latest JSON
        // so it can be revalidated when the ModelPack is loaded on reattach.
        activeElectricalModelId = null
        activeElectricalFlow = null
        activeCableRoutes = null
        electricalRenderer.release()
        if (selectedFloor >= 0 && pendingSelectedFloor == null) {
            pendingSelectedFloor = selectedFloor
        }
        selectedFloor = -1
        modelViewer = null
        surfaceView = null
        renderableNames.clear()
        activeFloors.clear()
        universalPicks.clear()
        risingGroups.clear()
        hiddenRenderables.clear()
        equipmentRoots.clear()
        roofGroupIds.clear()
        roofRenderableEntities.clear()
        universalMetadata = null
        inventoryMeshes.clear()
        installedSlots = null
    }

    fun dispose() {
        if (disposed) return
        disposed = true
        modelRequestVersion++ // Invalidate any outstanding Supabase download.
        queuedModel = null
        queuedModelVersion = -1L
        loadingVersion = -1L
        loadingSource = null
        stopRendering()
        cancelDetachedChildrenRemoval()
        // If the SurfaceView is still attached, removing it invokes its
        // ModelViewer detach listener exactly once. If the SurfaceView was
        // already detached, the parent may still be in detach dispatch;
        // defer removal to avoid dispatching the same listener twice.
        if (surfaceView != null && surfaceView?.isAttachedToWindow == false &&
            isAttachedToWindow) {
            scheduleDetachedChildrenRemoval()
        } else {
            removeAllViews()
        }
        forgetDetachedViewer()
        reactContext.removeLifecycleEventListener(this)
    }
}
