package com.swytchomobile.nativefilament

import android.annotation.SuppressLint
import android.util.Log
import android.view.Choreographer
import android.view.MotionEvent
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.uimanager.ThemedReactContext
import com.google.android.filament.EntityManager
import com.google.android.filament.LightManager
import com.google.android.filament.Skybox
import com.google.android.filament.utils.ModelViewer
import com.google.android.filament.utils.Utils
import java.nio.ByteBuffer
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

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
        private const val MODEL = "SWYTCHO_Gplus3_front_aligned.glb"
        private const val MODEL_CENTER_Z = -4.0
        private const val BASE_DISTANCE = 5.0
        init { Utils.init() }
    }

    private val cameraController = HouseCameraController()
    private val choreographer = Choreographer.getInstance()
    private var surfaceView: SurfaceView? = null
    private var modelViewer: ModelViewer? = null
    private var sunEntity = 0
    private var skybox: Skybox? = null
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
        val next = if (value == "top") HouseCameraMode.TOP else HouseCameraMode.FRONT
        if (cameraController.mode != next) {
            cameraController.setMode(next)
            resetTouch()
            applyCamera()
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (!disposed && modelViewer == null) createViewer()
        startRendering()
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

            // The model is now an APK asset; no ADB transfer is needed.
            // For this 126 KB test GLB a direct buffer is inexpensive.
            val data = context.assets.open(MODEL).use { it.readBytes() }
            val buffer = ByteBuffer.allocateDirect(data.size)
            buffer.put(data)
            buffer.flip()
            viewer.loadModelGlb(buffer)
            viewer.transformToUnitCube()
            applyCamera()
        } catch (error: Exception) {
            Log.e(TAG, "Could not initialize embedded house renderer", error)
            stopRendering()
            releaseExtras()
            // Detaching the SurfaceView also releases ModelViewer's engine.
            removeView(surface)
            modelViewer = null
            surfaceView = null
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
                    lastX = event.x
                    lastY = event.y
                    lastPinchDistance = 0f
                }
                MotionEvent.ACTION_POINTER_DOWN -> {
                    lastX = Float.NaN
                    lastY = Float.NaN
                    lastPinchDistance = pointerDistance(event)
                }
                MotionEvent.ACTION_MOVE -> {
                    if (event.pointerCount >= 2) {
                        val distance = pointerDistance(event)
                        if (lastPinchDistance > 0f && distance > 0f) {
                            cameraController.pinch(distance / lastPinchDistance)
                            applyCamera()
                        }
                        lastPinchDistance = distance
                        lastX = Float.NaN
                        lastY = Float.NaN
                    } else {
                        if (lastX.isFinite() && lastY.isFinite()) {
                            cameraController.dragHorizontally(
                                event.x - lastX, view.width.toFloat()
                            )
                            cameraController.dragVertically(
                                event.y - lastY, view.height.toFloat()
                            )
                            applyCamera()
                        }
                        lastX = event.x
                        lastY = event.y
                    }
                }
                MotionEvent.ACTION_POINTER_UP,
                MotionEvent.ACTION_UP,
                MotionEvent.ACTION_CANCEL -> resetTouch()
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
    }

    override fun onHostDestroy() {
        dispose()
    }

    override fun onDetachedFromWindow() {
        stopRendering()
        releaseExtras()
        // SurfaceView detachment makes ModelViewer destroy its own engine.
        super.onDetachedFromWindow()
        modelViewer = null
        surfaceView = null
        removeAllViews()
    }

    fun dispose() {
        if (disposed) return
        disposed = true
        stopRendering()
        releaseExtras()
        // Remove child while attached to trigger ModelViewer's detach cleanup.
        removeAllViews()
        modelViewer = null
        surfaceView = null
        reactContext.removeLifecycleEventListener(this)
    }
}
