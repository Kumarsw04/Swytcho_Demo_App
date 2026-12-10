package com.swytchomobile.nativefilament

import android.annotation.SuppressLint
import android.util.Log
import android.os.Handler
import android.os.Looper
import android.graphics.Color
import android.view.Gravity
import android.widget.TextView
import android.view.Choreographer
import android.view.MotionEvent
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.view.ViewConfiguration
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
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
        init { Utils.init() }
    }

    private val cameraController = HouseCameraController()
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
    private var modelRequestVersion = 0L
    private var loadedModelId: String? = null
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
        Log.i(TAG, "ModelPack selection changed: $next (request=$modelRequestVersion)")
        // If the SurfaceView is already attached, start the new download.
        // The actual glTF replacement happens on the main render thread.
        requestSelectedModel()
    }

    /** Receives flow state through the React Native Codegen view prop. */

    fun setFlowStateJson(value: String?) {
        if (disposed || pendingFlowStatePayload == value) return

        pendingFlowStatePayload = value

        if (value.isNullOrBlank()) {
            Log.i(TAG, "FLOW_BRIDGE: No electrical payload")
            return
        }

        try {
            val payload = org.json.JSONObject(value)
            val modelId = payload.optString("modelId")
            val cables = payload.optJSONArray("cables")
            val total = cables?.length() ?: 0

            val energized = (0 until total).count { index ->
                cables?.optJSONObject(index)
                    ?.optBoolean("energized", false) == true
            }

            Log.i(
                TAG,
                "FLOW_BRIDGE: model=$modelId energized=$energized/$total"
            )
        } catch (error: Exception) {
            Log.e(TAG, "FLOW_BRIDGE: Invalid electrical payload", error)
        }
    }


    private fun requestSelectedModel() {
        val source = modelPath ?: return
        val viewer = modelViewer ?: return
        if (disposed || !isAttachedToWindow) return
        val version = modelRequestVersion
        if (loadingVersion == version && loadingSource == source) return
        loadingVersion = version
        loadingSource = source
        Log.i(TAG, "Downloading selected ModelPack (request=$version): $source")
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
                Log.e(TAG, "ModelPack download/validation failed: $source", error)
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
            // These instances reference the CURRENT asset. Restore and
            // release them while its renderable entities still exist.
            clearCurrentModelState()
            val buffer = ByteBuffer.allocateDirect(pack.geometry.size)
            buffer.put(pack.geometry)
            buffer.flip()
            // loadModelGlb performs destroyModel internally.
            viewer.loadModelGlb(buffer)
            viewer.transformToUnitCube()
            loadedModelId = pack.modelId
            cacheModelNames()
            bindUniversalMetadata(bundle.metadata)
            // The old G+3 demos are not generic ModelPack capabilities.
            // Do not install demo-specific effects on uploaded user houses.
            applyCamera()
            selectionBadge?.let { removeView(it) }
            selectionBadge = null
            createSelectionBadge()
            createFloorSelector()
            setBadgeText("Loaded ${pack.modelId} · select a floor or equipment")
            Log.i(TAG, "ModelPack loaded into Filament: ${pack.modelId}")
        } catch (error: Exception) {
            Log.e(TAG, "ModelPack scene replacement failed: ${pack.modelId}", error)
        }
    }

    // ModelPack bytes and V2 metadata are read together by UniversalModelPackLoader.
    // Direct GLB selection plus Phase 7C physical cable meshes with emissive pulses.
    // No runtime-created overlay lines or Python dependency.
    private var selectedFloor = -1
    private val floorNamePattern = Regex("^floor_(\\d+)_", RegexOption.IGNORE_CASE)
    private val renderableNames = mutableMapOf<Int, String>()
    private var selectionBadge: TextView? = null

    // Preserve the original material binding for every selected primitive.
    // Never edit glTFio's potentially shared original material instances.
    private data class MaterialSwap(
        val entity: Int,
        val primitive: Int,
        val original: MaterialInstance,
        val highlight: MaterialInstance
    )

    private val materialSwaps = mutableListOf<MaterialSwap>()

    private data class PickedObject(
        val label: String,
        val category: String,
        val floor: Int? = null
    )

    // Phase 7C: Sectioned physical cable conduits authored IN the GLB.
    // We brighten these real conduit mesh sections in order, NOT floors or
    // equipment surfaces.  This one Floor 2 circuit is a labeled simulation.
    private data class CableSection(
        val entity: Int,
        val primitive: Int,
        val original: MaterialInstance,
        val animated: MaterialInstance,
        val distanceMeters: Float,
        val upstreamRiser: Boolean
    )
    private val cableSections = mutableListOf<CableSection>()
    private val cableNamePattern = Regex("^(.+)__pulse_(\\d{3})$")
    private val cableRoutes = mapOf(
        "wire_mdb_to_floor_2_riser" to Pair(0f, 4.96f),
        "floor_2_wire_db_to_junction" to Pair(4.96f, 10.842f),
        "floor_2_wire_junction_to_room_1" to Pair(15.802f, 2.26f),
        "floor_2_wire_junction_to_room_2" to Pair(15.802f, 6.42f)
    )
    private var demoEnabled = false
    private var demoStartNanos = 0L
    private var lastDemoEmissionNanos = 0L
    private var demoToggle: TextView? = null
    private val demoMaterialIntervalNanos = 66_000_000L // <=15 material updates/sec

    // Diffusers are ORIGINAL lamps added to the wired GLB, not screen overlays.
    private data class LampMaterial(
        val entity: Int,
        val primitive: Int,
        val original: MaterialInstance,
        val powered: MaterialInstance
    )
    private val lampMaterials = mutableListOf<LampMaterial>()

    // Final customization: reversible visual power-state simulation for the
    // opened floor. Floor 2 wired GLB has two real modeled lamp fixtures.
    private var roomSupplyControl: TextView? = null
    private var roomSupplyOn = true
    private var roomSupplyTarget = 1f
    private var roomSupplyProgress = 1f
    private var lastSupplyFrameNanos = 0L
    private val roomLightEntities = mutableListOf<Int>()

    // Each original GLB material is preserved and restored. Material overrides
    // only exist while a floor is fading to/from simulated power OFF.
    private data class RoomMaterialSwap(
        val entity: Int,
        val primitive: Int,
        val original: MaterialInstance,
        val tinted: MaterialInstance
    )
    private val roomMaterialSwaps = mutableListOf<RoomMaterialSwap>()

    private fun classifyObject(name: String): PickedObject {
        if (loadedModelId != "SWYTCHO_Gplus3") {
            return PickedObject(name, "object")
        }
        val lower = name.lowercase(java.util.Locale.ROOT)
        val floor = floorNamePattern.find(lower)?.groupValues?.get(1)?.toIntOrNull()
        return when {
            cableNamePattern.matches(lower) || lower.startsWith("floor_2_wire_") ||
                lower.startsWith("wire_mdb_to_floor_2") ->
                PickedObject("Floor 2 lighting conduit (DEMO)", "wiring")
            lower.startsWith("roof_solar_panel_") || lower.startsWith("roof_solar_frame_") ->
                PickedObject("Solar panels", "solar")
            lower.startsWith("dg_") -> PickedObject("DG generator", "dg")
            lower.startsWith("ev_charger_") -> PickedObject("EV charger", "ev")
            lower == "water_pump" || lower.startsWith("pump_") ->
                PickedObject("Water pump", "pump")
            lower == "roof_water_tank" -> PickedObject("Water tank", "tank")
            floor != null -> PickedObject("Floor $floor", "floor", floor)
            lower.startsWith("lift_") -> PickedObject("Lift", "lift")
            lower.startsWith("roof_") || lower.startsWith("rooftop_") ->
                PickedObject("Roof", "roof")
            else -> PickedObject(name.replace('_', ' '), "object")
        }
    }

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

    private fun setBadgeText(value: String) {
        selectionBadge?.apply {
            text = value
            visibility = View.VISIBLE
        }
    }

    private fun createSelectionBadge() {
        val badge = TextView(context).apply {
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.argb(225, 10, 40, 33))
            textSize = 11f
            maxLines = 2
            gravity = Gravity.CENTER
            setPadding(14, 9, 14, 9)
            isClickable = false
            isFocusable = false
            text = "Tap a 3D object to inspect"
        }
        val params = LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
        ).apply { bottomMargin = (10 * resources.displayMetrics.density).toInt() }
        addView(badge, params)
        selectionBadge = badge
    }

    /** Native debug control: no JS / Codegen changes needed. */
    private fun createDemoToggle() {
        val density = resources.displayMetrics.density
        val control = TextView(context).apply {
            text = if (demoEnabled) "CABLE FLOW · DEMO ON" else "CABLE FLOW · DEMO OFF"
            textSize = 10f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.argb(230, 7, 48, 38))
            setPadding(
                (12 * density).toInt(), (9 * density).toInt(),
                (12 * density).toInt(), (9 * density).toInt()
            )
            isClickable = true
            isFocusable = true
            contentDescription = "Toggle simulated electricity travelling through physical GLB conduits"
            setOnClickListener { setEnergyDemoEnabled(!demoEnabled) }
        }
        addView(control, LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP or Gravity.END
        ).apply {
            topMargin = (10 * density).toInt()
            rightMargin = (10 * density).toInt()
        })
        demoToggle = control
    }

    private fun createRoomSupplyControl() {
        val density = resources.displayMetrics.density
        val control = TextView(context).apply {
            text = "STOP SUPPLY · DEMO"
            textSize = 10f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.argb(235, 55, 58, 40))
            setPadding(
                (12 * density).toInt(), (9 * density).toInt(),
                (12 * density).toInt(), (9 * density).toInt()
            )
            visibility = if (cutawayFloor in 0..3) View.VISIBLE else View.GONE
            isClickable = true
            isFocusable = true
            contentDescription = "Toggle simulated power supply on the selected floor"
            setOnClickListener {
                if (cutawayFloor in 0..3 && cutawayTarget == 1f) {
                    setRoomSupply(!roomSupplyOn)
                }
            }
        }
        addView(control, LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP or Gravity.END
        ).apply {
            topMargin = (55 * density).toInt()
            rightMargin = (10 * density).toInt()
        })
        roomSupplyControl = control
    }

    /** OFF affects visuals only; it never calls an API or operates hardware. */
    private fun setRoomSupply(enabled: Boolean) {
        if (cutawayFloor !in 0..3 || roomSupplyOn == enabled) return
        roomSupplyOn = enabled
        roomSupplyTarget = if (enabled) 1f else 0f
        lastSupplyFrameNanos = 0L
        lastDemoEmissionNanos = 0L
        if (!enabled) {
            // Avoid stacking selection and darkening overrides on one primitive.
            clearHighlight()
            installRoomDimmingMaterials(cutawayFloor)
        }
        roomSupplyControl?.text = if (enabled) {
            "STOP SUPPLY · DEMO"
        } else {
            "RESTORE SUPPLY · DEMO"
        }
        setBadgeText(if (enabled) {
            "Floor $cutawayFloor · DEMO supply restored · lamps on"
        } else {
            "Floor $cutawayFloor · DEMO power cut · rooms dark"
        })
        startRendering()
    }

    /**
     * Two warm Filament point lights illuminate the existing modeled rooms.
     * Room point lights illuminate existing GLB geometry; lamps are controlled separately.
     */
    private fun createRoomLights() {
        val viewer = modelViewer ?: return
        releaseRoomLights()
        val y = cutawayFocusY.toFloat() + 0.13f
        val spots = arrayOf(
            floatArrayOf(-0.30f, y, MODEL_CENTER_Z.toFloat() - 0.15f),
            floatArrayOf( 0.30f, y, MODEL_CENTER_Z.toFloat() + 0.15f)
        )
        for (spot in spots) {
            val entity = EntityManager.get().create()
            LightManager.Builder(LightManager.Type.POINT)
                .color(1.0f, 0.76f, 0.48f)
                .intensity(3_000.0f)
                .falloff(1.4f)
                .position(spot[0], spot[1], spot[2])
                .castShadows(false)
                .build(viewer.engine, entity)
            viewer.scene.addEntity(entity)
            roomLightEntities.add(entity)
        }
        // The actual travelling electricity is shown on physical cable meshes.
        // No green point-light sweep is created above the floor.
    }

    private fun releaseRoomLights() {
        val viewer = modelViewer ?: run {
            roomLightEntities.clear()
            return
        }
        for (entity in roomLightEntities) {
            viewer.scene.removeEntity(entity)
            viewer.engine.destroyEntity(entity)
            EntityManager.get().destroy(entity)
        }
        roomLightEntities.clear()
    }

    /** Dim the selected floor's architectural surfaces, not its independently controlled cables or lamps. */
    private fun installRoomDimmingMaterials(floor: Int) {
        if (roomMaterialSwaps.isNotEmpty()) return
        val viewer = modelViewer ?: return
        val renderables = viewer.engine.renderableManager
        for ((entity, name) in renderableNames) {
            if (!name.startsWith("floor_${floor}_", ignoreCase = true)) continue
            // Leave exterior glazing transparent; darken actual floor surfaces,
            // walls, furniture and steps instead.
            if (name.contains("_balcony_glass", ignoreCase = true) ||
                name.contains("__pulse_", ignoreCase = true) ||
                name.startsWith("floor_2_light_room_", ignoreCase = true)) continue
            val instance = renderables.getInstance(entity)
            if (instance == 0) continue
            for (primitive in 0 until renderables.getPrimitiveCount(instance)) {
                val original = renderables.getMaterialInstanceAt(instance, primitive) ?: continue
                val material = original.material
                if (!material.hasParameter("baseColorFactor")) continue
                val dark = material.createInstance()
                try {
                    // Same defaults used by the working GLB highlight routine.
                    // Keep COLOR_0 vertex colors; no extra textures are introduced.
                    for (param in listOf(
                        "baseColorIndex", "normalIndex", "metallicRoughnessIndex",
                        "aoIndex", "emissiveIndex", "clearCoatIndex",
                        "clearCoatRoughnessIndex", "clearCoatNormalIndex"
                    )) {
                        if (material.hasParameter(param)) dark.setParameter(param, -1)
                    }
                    if (material.hasParameter("metallicFactor")) {
                        dark.setParameter("metallicFactor", 0f)
                    }
                    if (material.hasParameter("roughnessFactor")) {
                        dark.setParameter("roughnessFactor", 0.85f)
                    }
                    dark.setParameter(
                        "baseColorFactor", Colors.RgbaType.LINEAR,
                        1f, 1f, 1f, 1f
                    )
                    if (material.hasParameter("emissiveFactor")) {
                        dark.setParameter("emissiveFactor", Colors.RgbType.LINEAR, 0f, 0f, 0f)
                    }
                    renderables.setMaterialInstanceAt(instance, primitive, dark)
                    roomMaterialSwaps.add(RoomMaterialSwap(entity, primitive, original, dark))
                } catch (e: Exception) {
                    viewer.engine.destroyMaterialInstance(dark)
                    Log.w(TAG, "Could not dim $name", e)
                }
            }
        }
        Log.i(TAG, "Room power demo prepared ${roomMaterialSwaps.size} GLB primitives")
    }

    private fun clearRoomDimmingMaterials() {
        val viewer = modelViewer ?: run {
            roomMaterialSwaps.clear()
            return
        }
        val renderables = viewer.engine.renderableManager
        for (swap in roomMaterialSwaps) {
            val instance = renderables.getInstance(swap.entity)
            if (instance != 0) {
                renderables.setMaterialInstanceAt(instance, swap.primitive, swap.original)
            }
        }
        for (swap in roomMaterialSwaps) {
            viewer.engine.destroyMaterialInstance(swap.tinted)
        }
        roomMaterialSwaps.clear()
    }

    /** Short visual fade, not continuous per-frame materials work. */
    private fun updateRoomSupply(frameTimeNanos: Long) {
        if (cutawayFloor == -1) return
        if (roomSupplyProgress == roomSupplyTarget &&
            !(roomSupplyProgress >= 1f && roomMaterialSwaps.isNotEmpty())
        ) return
        val dt = if (lastSupplyFrameNanos == 0L) 0.016f else {
            ((frameTimeNanos - lastSupplyFrameNanos) / 1_000_000_000f)
                .coerceIn(0f, 0.05f)
        }
        lastSupplyFrameNanos = frameTimeNanos
        val step = dt / 0.55f
        roomSupplyProgress = if (roomSupplyProgress < roomSupplyTarget) {
            min(roomSupplyTarget, roomSupplyProgress + step)
        } else {
            max(roomSupplyTarget, roomSupplyProgress - step)
        }
        val lit = smoothStep(roomSupplyProgress)
        if (cutawayFloor == 2) setLampBrightness(lit)
        val viewer = modelViewer ?: return
        val lm = viewer.engine.lightManager
        for (entity in roomLightEntities) {
            val instance = lm.getInstance(entity)
            if (instance != 0) lm.setIntensity(instance, 3_000f * lit)
        }
        // Darkening remains visible despite outdoor sunlight, because we
        // modulate the selected floor's existing vertex-colored material.
        val brightness = 0.085f + 0.915f * lit
        for (swap in roomMaterialSwaps) {
            swap.tinted.setParameter(
                "baseColorFactor", Colors.RgbaType.LINEAR,
                brightness, brightness, brightness, 1f
            )
        }
        if (roomSupplyProgress >= 1f && roomSupplyTarget >= 1f) {
            clearRoomDimmingMaterials()
        }
    }

    /** Toggle ONLY the authored physical cable route; no equipment-tour glow. */
    private fun setEnergyDemoEnabled(enabled: Boolean) {
        if (enabled && cableSections.isEmpty()) {
            setBadgeText("Wired GLB missing; no cable segments to animate")
            return
        }
        if (demoEnabled == enabled) return
        demoEnabled = enabled
        demoStartNanos = 0L
        lastDemoEmissionNanos = 0L
        demoToggle?.text = if (enabled) "CABLE FLOW · DEMO ON" else "CABLE FLOW · DEMO OFF"
        setBadgeText(if (enabled) {
            "FLOW ON · ${cableSections.size} cable sections · DEMO ONLY"
        } else {
            "Cable flow demo paused · building unchanged"
        })
        startRendering()
    }

    /** Each private instance is bound to one short tube section INSIDE the GLB. */
    private fun installCableMaterials() {
        val viewer = modelViewer ?: return
        val rm = viewer.engine.renderableManager
        for ((entity, name) in renderableNames) {
            val match = cableNamePattern.matchEntire(name) ?: continue
            val route = cableRoutes[match.groupValues[1]] ?: continue
            val index = match.groupValues[2].toIntOrNull() ?: continue
            val routeCounts = when (match.groupValues[1]) {
                "wire_mdb_to_floor_2_riser" -> 14
                "floor_2_wire_db_to_junction" -> 31
                "floor_2_wire_junction_to_room_1" -> 7
                "floor_2_wire_junction_to_room_2" -> 18
                else -> continue
            }
            val instance = rm.getInstance(entity)
            if (instance == 0) continue
            for (primitive in 0 until rm.getPrimitiveCount(instance)) {
                val original = rm.getMaterialInstanceAt(instance, primitive) ?: continue
                val material = original.material
                if (!material.hasParameter("emissiveFactor")) continue
                val lit = material.createInstance()
                try {
                    if (material.hasParameter("baseColorFactor")) {
                        // Keep the physical conduit dark between travelling pulses.
                        // The frame loop raises BOTH base colour and emissive intensity
                        // so the pulse remains visible in a small Android preview.
                        lit.setParameter("baseColorFactor", Colors.RgbaType.LINEAR,
                            0.08f, 0.16f, 0.10f, 1f)
                    }
                    if (material.hasParameter("metallicFactor")) {
                        lit.setParameter("metallicFactor", 0.2f)
                    }
                    if (material.hasParameter("roughnessFactor")) {
                        lit.setParameter("roughnessFactor", 0.6f)
                    }
                    lit.setParameter("emissiveFactor", Colors.RgbType.LINEAR, 0f, 0f, 0f)
                    rm.setMaterialInstanceAt(instance, primitive, lit)
                    cableSections.add(CableSection(entity, primitive, original, lit,
                        route.first + route.second * (index + 0.5f) / routeCounts,
                        match.groupValues[1] == "wire_mdb_to_floor_2_riser"))
                } catch (error: Exception) {
                    viewer.engine.destroyMaterialInstance(lit)
                    Log.w(TAG, "Cannot animate cable section $name", error)
                }
            }
        }
        demoEnabled = cableSections.isNotEmpty()
        demoStartNanos = 0L
        Log.i(TAG, "Phase 7C wired cable segments=${cableSections.size} (demo only)")
        if (cableSections.isEmpty()) {
            Log.w(TAG, "Physical cable animation disabled: no matching GLB renderables or materials")
        }
    }

    /** Restore glTFio ownership BEFORE destroying our temporary material instances. */
    private fun releaseCableMaterials() {
        val viewer = modelViewer ?: run { cableSections.clear(); return }
        val rm = viewer.engine.renderableManager
        for (section in cableSections) {
            val instance = rm.getInstance(section.entity)
            if (instance != 0) {
                rm.setMaterialInstanceAt(instance, section.primitive, section.original)
            }
        }
        for (section in cableSections) {
            viewer.engine.destroyMaterialInstance(section.animated)
        }
        cableSections.clear()
        demoEnabled = false
    }

    /** Soft pulse travels from MDB to Floor 2 DB, then splits to both room lamps. */
    private fun updateEnergyDemo(frameTimeNanos: Long) {
        if (cableSections.isEmpty()) return
        if (lastDemoEmissionNanos != 0L &&
            frameTimeNanos - lastDemoEmissionNanos < demoMaterialIntervalNanos) return
        lastDemoEmissionNanos = frameTimeNanos
        if (demoStartNanos == 0L) demoStartNanos = frameTimeNanos
        val seconds = (frameTimeNanos - demoStartNanos).toFloat() / 1_000_000_000f
        // Each pulse is intentionally longer and slower than Phase 7C's.
        // A short, dim pulse on a 7.4 cm tube can be imperceptible when the
        // whole building is shown in a small embedded mobile viewer.
        val spacing = 4.4f // meters between successive pulses
        val head = (seconds * 1.65f) % spacing // visibly travelling, not flashing
        val supply = if (cutawayFloor == 2 && cutawayTarget > 0f) {
            smoothStep(roomSupplyProgress)
        } else 1f
        for (section in cableSections) {
            // Floor 2 breaker stops downstream branches only; the main riser
            // stays energized. The Demo toggle stops everything.
            val enabled = if (demoEnabled) {
                if (section.upstreamRiser) 1f else supply
            } else 0f
            val dx = ((section.distanceMeters - head) % spacing + spacing) % spacing
            val nearest = min(dx, spacing - dx)
            val weight = (1f - nearest / 1.15f).coerceIn(0f, 1f)
            val pulse = enabled * smoothStep(weight)

            // The bright lime base colour gives an obvious moving band even
            // when HDR emissive values are subdued by tone mapping or exposure.
            // These edits affect ONLY our private cable material instances.
            val material = section.animated.material
            if (material.hasParameter("baseColorFactor")) {
                section.animated.setParameter("baseColorFactor", Colors.RgbaType.LINEAR,
                    0.08f + 0.30f * pulse,
                    0.16f + 0.82f * pulse,
                    0.10f + 0.24f * pulse,
                    1f)
            }
            section.animated.setParameter("emissiveFactor", Colors.RgbType.LINEAR,
                1.2f * pulse, 8.0f * pulse, 1.8f * pulse)
        }
    }

    /** Power toggles the two real Floor 2 GLB lamp diffusers. */
    private fun installLampMaterials() {
        val viewer = modelViewer ?: return
        val rm = viewer.engine.renderableManager
        for ((entity, name) in renderableNames) {
            if (name != "floor_2_light_room_1_diffuser" &&
                name != "floor_2_light_room_2_diffuser") continue
            val instance = rm.getInstance(entity)
            if (instance == 0) continue
            for (primitive in 0 until rm.getPrimitiveCount(instance)) {
                val original = rm.getMaterialInstanceAt(instance, primitive) ?: continue
                val material = original.material
                if (!material.hasParameter("emissiveFactor")) continue
                val powered = material.createInstance()
                try {
                    if (material.hasParameter("baseColorFactor")) {
                        powered.setParameter("baseColorFactor", Colors.RgbaType.LINEAR,
                            0.72f, 0.78f, 0.62f, 1f)
                    }
                    if (material.hasParameter("roughnessFactor")) {
                        powered.setParameter("roughnessFactor", 0.48f)
                    }
                    if (material.hasParameter("metallicFactor")) {
                        powered.setParameter("metallicFactor", 0f)
                    }
                    powered.setParameter("emissiveFactor", Colors.RgbType.LINEAR,
                        0.65f, 0.52f, 0.22f)
                    rm.setMaterialInstanceAt(instance, primitive, powered)
                    lampMaterials.add(LampMaterial(entity, primitive, original, powered))
                } catch (error: Exception) {
                    viewer.engine.destroyMaterialInstance(powered)
                    Log.w(TAG, "Cannot animate lamp $name", error)
                }
            }
        }
        Log.i(TAG, "Floor 2 lamp diffuser instances=${lampMaterials.size}")
    }

    private fun setLampBrightness(level: Float) {
        val p = level.coerceIn(0f, 1f)
        for (lamp in lampMaterials) {
            lamp.powered.setParameter("emissiveFactor", Colors.RgbType.LINEAR,
                0.65f * p, 0.52f * p, 0.22f * p)
        }
    }

    private fun releaseLampMaterials() {
        val viewer = modelViewer ?: run { lampMaterials.clear(); return }
        val rm = viewer.engine.renderableManager
        for (lamp in lampMaterials) {
            val instance = rm.getInstance(lamp.entity)
            if (instance != 0) {
                rm.setMaterialInstanceAt(instance, lamp.primitive, lamp.original)
            }
        }
        for (lamp in lampMaterials) viewer.engine.destroyMaterialInstance(lamp.powered)
        lampMaterials.clear()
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
        val floorOrdinal: Int? = null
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
    private var universalFloorBar: HorizontalScrollView? = null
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
        aboveHidden = false
        val viewer = modelViewer ?: return
        val asset = viewer.asset ?: return
        val tm = viewer.engine.transformManager
        for (floor in meta.floors) {
            if (!floor.geometryReady) continue
            val groupEntity = asset.getFirstEntityByName(floor.groupName)
            if (groupEntity == 0) {
                Log.w(TAG, "Floor group not found in GLB: \${floor.groupName}")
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
            for (root in roots) if (root != 0) equipmentRoots[root] = equipment
        }
        // Classify actual renderable entities by walking transform-parent ancestry.
        for (meshEntity in asset.renderableEntities) {
            var entity = meshEntity
            var floor: ActiveFloor? = null
            var equipment: UniversalEquipment? = null
            var isRoof = false
            repeat(64) {
                if (entity == 0) return@repeat
                if (equipment == null) equipment = equipmentRoots[entity]
                if (floor == null) floor = activeFloors.firstOrNull { it.groupEntity == entity }
                if (entity in roofGroupIds) isRoof = true
                val instance = tm.getInstance(entity)
                entity = if (instance != 0) tm.getParent(instance) else 0
            }
            floor?.meshEntities?.add(meshEntity)
            if (isRoof) roofRenderableEntities.add(meshEntity)
            val selection = when {
                equipment != null -> AssetPick(equipment!!.label, equipment!!.category,
                    equipment!!.assetKey)
                floor != null -> AssetPick(floor!!.meta.label, "floor",
                    floor!!.meta.let { "floor:\${it.id}" }, floor!!.meta.ordinal)
                else -> null
            }
            if (selection != null) universalPicks[meshEntity] = selection
        }
        Log.i(TAG, "Universal ModelPack: \${meta.modelId}: mapped " +
            "\${activeFloors.size}/\${meta.floors.size} floors, " +
            "\${universalPicks.size} selectable renderables, " +
            "\${equipmentRoots.size} equipment roots")
    }

    private fun createFloorSelector() {
        universalFloorBar?.let { removeView(it) }
        universalFloorBar = null
        if (activeFloors.isEmpty()) return
        val scroll = HorizontalScrollView(context).apply {
            isHorizontalScrollBarEnabled = false
            setBackgroundColor(Color.argb(220, 17, 39, 34))
        }
        val strip = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(10, 4, 10, 4)
        }
        fun action(label: String, floorOrdinal: Int) {
            val button = TextView(context).apply {
                text = label
                setTextColor(Color.WHITE)
                textSize = 11f
                setPadding(14, 10, 14, 10)
                setOnClickListener {
                    setSelectedFloor(floorOrdinal)
                    emitFloorSelected(floorOrdinal)
                    if (floorOrdinal == -1) emitObjectSelected(
                        PickedObject("", "none"), "", isCleared = true)
                }
                contentDescription = if (floorOrdinal < 0) "Show complete building" else "Open $label"
            }
            strip.addView(button)
        }
        action("ALL", -1)
        for (floor in activeFloors) action(floor.meta.label, floor.meta.ordinal)
        scroll.addView(strip)
        addView(scroll, LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL))
        universalFloorBar = scroll
    }

    private fun selectedFloorBandHeight(index: Int): Float {
        val floors = universalMetadata?.floors ?: return 1f
        val floor = floors.getOrNull(index) ?: return 1f
        val lower = floor.minY ?: if (index > 0) floors[index - 1].maxY else null
        val upper = floor.maxY
        val height = if (lower != null && upper != null) (upper - lower).toFloat() else 0f
        if (height > 0.0001f) return height
        val range = floors.mapNotNull { it.maxY }
        if (range.size > 1) return ((range.last() - range.first()) / range.size).toFloat()
        return 1f
    }

    private fun beginFloorExploration(floor: Int) {
        val viewer = modelViewer ?: return
        val selected = activeFloors.firstOrNull { it.meta.ordinal == floor } ?: return
        if (cutawayFloor != -1) resetCutaway()
        cutawayFloor = floor
        cutawayTarget = 1f
        previousCutawayFrame = 0L
        inspectYaw = 0f
        inspectElevation = 83f
        inspectZoom = 1f
        liftFloorSpan = selectedFloorBandHeight(floor)
        val tm = viewer.engine.transformManager
        risingGroups.clear()
        hiddenRenderables.clear()
        for (level in activeFloors) {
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
        roomSupplyControl?.visibility = View.GONE
        setBadgeText("Opening \${selected.meta.label}…")
        startRendering()
    }

    private fun closeFloorExploration() {
        if (cutawayFloor == -1) return
        cutawayTarget = 0f
        previousCutawayFrame = 0L
        setBadgeText("Restoring full building…")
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
        if (cutawayTarget == 1f && cutawayProgress >= 1f) {
            val label = universalMetadata?.floors?.getOrNull(cutawayFloor)?.label ?: "Floor"
            setBadgeText("$label · top view · ALL to close")
        }
        if (cutawayTarget == 0f && cutawayProgress <= 0f) {
            resetCutaway()
            applyCamera()
            setBadgeText("Complete building restored")
        }
    }

    private fun applyCutawayCamera(progress: Float) {
        val viewer = modelViewer ?: return
        val pose = cameraController.pose
        val yaw = Math.toRadians((pose.yawDegrees * (1f - progress) +
            inspectYaw * progress).toDouble())
        val elevation = Math.toRadians((pose.elevationDegrees * (1f - progress) +
            inspectElevation * progress).toDouble())
        val distance = (BASE_DISTANCE / pose.zoom.toDouble()) * (1.0 - progress) +
            (2.8 / inspectZoom.toDouble()) * progress
        val focusY = cutawayFocusY * progress
        val horizontal = distance * cos(elevation)
        viewer.camera.lookAt(
            horizontal * sin(yaw),
            focusY + distance * sin(elevation),
            MODEL_CENTER_Z - horizontal * cos(yaw),
            0.0, focusY, MODEL_CENTER_Z,
            0.0, 1.0, 0.0
        )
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
        if (cutawayFloor != -1) return // defer preset changes until the floor closes
        val next = if (value == "top") HouseCameraMode.TOP else HouseCameraMode.FRONT
        if (cameraController.mode != next) {
            cameraController.setMode(next)
            resetTouch()
            applyCamera()
        }
    }

    /** Existing RN selectedFloor prop still works (0-based ordinal). */
    fun setSelectedFloor(floor: Int) {
        val next = if (floor == -1) -1 else
            activeFloors.firstOrNull { it.meta.ordinal == floor }?.meta?.ordinal ?: return
        if (selectedFloor == next &&
            ((next == -1 && cutawayTarget == 0f) ||
            (next >= 0 && cutawayTarget == 1f))) return
        selectedFloor = next
        clearHighlight()
        if (next == -1) closeFloorExploration()
        else beginFloorExploration(next)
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
                name.contains("__pulse_") ||
                name.startsWith("floor_2_light_room_")) continue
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
        val handler = surface.handler ?: return
        if (surface.width < 1 || surface.height < 1) return
        val px = x.toInt().coerceIn(0, surface.width - 1)
        val py = (surface.height - 1 - y.toInt()).coerceIn(0, surface.height - 1)
        viewer.view.pick(px, py, handler) { hit ->
            if (disposed || modelViewer !== viewer || !isAttachedToWindow ||
                requestedVersion != modelRequestVersion) return@pick
            val selection = universalPicks[hit.renderable] ?: return@pick
            val name = renderableNames[hit.renderable] ?: selection.label
            if (selection.floorOrdinal != null) {
                if (cutawayFloor != -1) return@pick // use ALL to close
                setSelectedFloor(selection.floorOrdinal)
                emitFloorSelected(selection.floorOrdinal)
                emitObjectSelected(
                    PickedObject(selection.label, "floor", selection.floorOrdinal),
                    name, assetKeyOverride = selection.assetKey)
            } else if (selection.category in listOf("solar", "ev", "dg", "pump")) {
                val picked = PickedObject(selection.label, selection.category)
                if (cutawayFloor == -1 || hit.renderable !in hiddenRenderables) {
                    // Exact mesh highlight; no old house-specific name matching.
                    highlightMeshes(PickedObject(selection.label, "object"), name)
                    setBadgeText("\${selection.label} · visual-only equipment")
                    emitObjectSelected(picked, name, assetKeyOverride = selection.assetKey)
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
        Log.i(TAG, "Cached ${renderableNames.size} GLB renderables; " +
            "circuit segments present=${renderableNames.values.count { cableNamePattern.matches(it) }}")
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
        // Restore original materials and transforms before unloading.
        clearHighlight()
        resetCutaway()
        releaseLampMaterials()
        releaseCableMaterials()
        releaseRoomLights()

        // Stop model-specific animations.
        demoEnabled = false
        demoStartNanos = 0L
        previousCutawayFrame = 0L
        lastSupplyFrameNanos = 0L

        // Clear model-specific identity and selection state.
        universalFloorBar?.let { removeView(it) }
        universalFloorBar = null
        activeFloors.clear()
        universalPicks.clear()
        equipmentRoots.clear()
        roofGroupIds.clear()
        roofRenderableEntities.clear()
        universalMetadata = null
        renderableNames.clear()
        loadedModelId = null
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
                resetCutaway()
                releaseLampMaterials()
                releaseCableMaterials()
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
            releaseLampMaterials()
            releaseCableMaterials()
            releaseExtras()
            // Detaching the SurfaceView also releases ModelViewer's engine.
            removeView(surface)
            modelViewer = null
            surfaceView = null
            renderableNames.clear()
            selectionBadge = null
            // Preserve a visible fallback and let React Native remain functional.
            val fallback = android.widget.TextView(context).apply {
                text = "House preview unavailable"
                setTextColor(android.graphics.Color.WHITE)
                gravity = android.view.Gravity.CENTER
            }
            addView(fallback, LayoutParams(-1, -1))
        }
    }

    private fun setupLighting(viewer: ModelViewer) {
        val engine = viewer.engine
        skybox = Skybox.Builder()
            .color(0.25f, 0.31f, 0.34f, 1.0f)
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
        val viewer = modelViewer ?: return
        val pose = cameraController.pose
        val yaw = Math.toRadians(pose.yawDegrees.toDouble())
        val elevation = Math.toRadians(pose.elevationDegrees.toDouble())
        val distance = BASE_DISTANCE / pose.zoom.toDouble()
        val horizontal = distance * cos(elevation)
        viewer.camera.lookAt(
            horizontal * sin(yaw),
            distance * sin(elevation),
            MODEL_CENTER_Z - horizontal * cos(yaw),
            0.0, 0.0, MODEL_CENTER_Z,
            0.0, 1.0, 0.0
        )
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun installTouch(surface: SurfaceView) {
        surface.setOnTouchListener { view, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    view.parent?.requestDisallowInterceptTouchEvent(true)
                    pressedX = event.x
                    pressedY = event.y
                    pressedAt = event.eventTime
                    canTap = true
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
                    if (kotlin.math.abs(event.x - pressedX) > touchSlop ||
                        kotlin.math.abs(event.y - pressedY) > touchSlop) {
                        canTap = false
                    }
                    if (event.pointerCount >= 2) {
                        canTap = false
                        val distance = pointerDistance(event)
                        if (lastPinchDistance > 0f && distance > 0f) {
                            if (cutawayFloor != -1) {
                                if (cutawayProgress >= 1f) {
                                    inspectZoom = (inspectZoom * distance / lastPinchDistance)
                                        .coerceIn(0.75f, 1.6f)
                                    applyCutawayCamera(1f)
                                }
                            } else {
                                cameraController.pinch(distance / lastPinchDistance)
                                applyCamera()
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
                                    if (cutawayProgress >= 1f) {
                                        inspectYaw = (inspectYaw + dx / view.width * 100f)
                                            .coerceIn(-60f, 60f)
                                        inspectElevation = (inspectElevation - dy / view.height * 65f)
                                            .coerceIn(62f, 86f)
                                        applyCutawayCamera(1f)
                                    }
                                } else {
                                    cameraController.dragHorizontally(dx, view.width.toFloat())
                                    cameraController.dragVertically(dy, view.height.toFloat())
                                    applyCamera()
                                }
                            }
                        }
                        lastX = event.x
                        lastY = event.y
                    }
                }
                MotionEvent.ACTION_UP -> {
                    if (canTap && event.eventTime - pressedAt < 450) {
                        pickObject(surface, event.x, event.y)
                    }
                    resetTouch()
                    canTap = false
                }
                MotionEvent.ACTION_POINTER_UP,
                MotionEvent.ACTION_CANCEL -> {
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
    }

    override fun doFrame(frameTimeNanos: Long) {
        if (!running) return
        applyQueuedModelIfReady()
        updateEnergyDemo(frameTimeNanos)
        updateCutaway(frameTimeNanos)
        updateRoomSupply(frameTimeNanos)
        modelViewer?.render(frameTimeNanos)
        if (running) choreographer.postFrameCallback(this)
    }

    override fun onHostResume() {
        hostActive = true
        startRendering()
    }

    override fun onHostPause() {
        hostActive = false
        stopRendering()
        // Start a fresh gentle pulse when the user returns to this screen.
        demoStartNanos = 0L
        previousCutawayFrame = 0L
        lastSupplyFrameNanos = 0L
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
        universalFloorBar = null
        selectionBadge = null
        demoToggle = null
        roomSupplyControl = null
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
