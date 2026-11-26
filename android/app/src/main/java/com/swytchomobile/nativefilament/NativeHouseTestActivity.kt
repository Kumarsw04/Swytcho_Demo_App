package com.swytchomobile.nativefilament

import android.annotation.SuppressLint
import android.app.Activity
import android.os.Bundle
import android.view.Choreographer
import android.view.Gravity
import android.view.MotionEvent
import android.view.SurfaceView
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

import com.google.android.filament.EntityManager
import com.google.android.filament.LightManager
import com.google.android.filament.Skybox
import com.google.android.filament.utils.ModelViewer
import com.google.android.filament.utils.Utils

import java.io.File
import java.io.FileInputStream
import java.nio.channels.FileChannel
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/** Debug-only native Filament viewer; SWYTCHO HomeScreen stays unchanged. */
class NativeHouseTestActivity : Activity(), Choreographer.FrameCallback {

    companion object {
        init { Utils.init() }
        private const val MODEL_NAME = "SWYTCHO_Gplus3_front_aligned.glb"
        // Filament normalizes this Y-up GLB around (0, 0, -4).
        private const val MODEL_CENTER_Z = -4.0
        private const val BASE_DISTANCE = 5.0
    }

    private lateinit var surfaceView: SurfaceView
    private lateinit var modelViewer: ModelViewer
    private val cameraController = HouseCameraController()

    private var lightEntity = 0
    private var testSkybox: Skybox? = null
    private var isRendering = false

    private var lastTouchX = Float.NaN
    private var lastTouchY = Float.NaN
    private var lastPinchDistance = 0f

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val modelFile = getExternalFilesDir(null)?.let { File(it, MODEL_NAME) }
        if (modelFile == null || !modelFile.isFile) {
            setContentView(TextView(this).apply {
                text = "Native Filament test\n\nModel not found:\n$MODEL_NAME"
                textSize = 18f
                setPadding(32, 64, 32, 32)
            })
            return
        }

        val root = FrameLayout(this)
        surfaceView = SurfaceView(this)
        root.addView(
            surfaceView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )

        modelViewer = ModelViewer(surfaceView, manipulator = null)
        setupLighting()
        installCameraGestures()

        val controls = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            addView(Button(this@NativeHouseTestActivity).apply {
                text = "Front"
                setOnClickListener {
                    cameraController.setMode(HouseCameraMode.FRONT)
                    resetTouchTracking()
                    applyCameraPose()
                }
            })
            addView(Button(this@NativeHouseTestActivity).apply {
                text = "Top"
                setOnClickListener {
                    cameraController.setMode(HouseCameraMode.TOP)
                    resetTouchTracking()
                    applyCameraPose()
                }
            })
        }
        root.addView(
            controls,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP or Gravity.CENTER_HORIZONTAL
            ).apply { topMargin = (16 * resources.displayMetrics.density).toInt() }
        )
        setContentView(root)

        val modelBuffer = FileInputStream(modelFile).use { stream ->
            stream.channel.map(
                FileChannel.MapMode.READ_ONLY,
                0L,
                stream.channel.size()
            )
        }
        modelViewer.loadModelGlb(modelBuffer)
        // Fits the full building and site into the normalized frame.
        modelViewer.transformToUnitCube()
        // Apply front-facing pose only after the model has been fitted.
        applyCameraPose()
    }

    private fun setupLighting() {
        val engine = modelViewer.engine
        val scene = modelViewer.scene

        testSkybox = Skybox.Builder()
            .color(0.25f, 0.31f, 0.34f, 1.0f)
            .build(engine)
        scene.skybox = testSkybox

        lightEntity = EntityManager.get().create()
        LightManager.Builder(LightManager.Type.DIRECTIONAL)
            .color(1.0f, 0.98f, 0.94f)
            .intensity(110_000.0f)
            .direction(-0.5f, -1.0f, 0.8f)
            .castShadows(false)
            .build(engine, lightEntity)
        scene.addEntity(lightEntity)
    }

    /**
     * The corrected GLB uses glTF Y-up. Its balcony facade faces -Z.
     * Our eye is on -Z at yaw 0, so the first frame is the true front.
     * Y-up stays constant to prevent roll or upside-down views.
     */
    private fun applyCameraPose() {
        if (!::modelViewer.isInitialized) return

        val pose = cameraController.pose
        val yaw = Math.toRadians(pose.yawDegrees.toDouble())
        val elevation = Math.toRadians(pose.elevationDegrees.toDouble())
        val distance = BASE_DISTANCE / pose.zoom.toDouble()
        val horizontal = distance * cos(elevation)

        val eyeX = horizontal * sin(yaw)
        val eyeY = distance * sin(elevation)
        val eyeZ = MODEL_CENTER_Z - horizontal * cos(yaw)

        modelViewer.camera.lookAt(
            eyeX, eyeY, eyeZ,
            0.0, 0.0, MODEL_CENTER_Z,
            0.0, 1.0, 0.0
        )
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun installCameraGestures() {
        surfaceView.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    lastTouchX = event.x
                    lastTouchY = event.y
                    lastPinchDistance = 0f
                }
                MotionEvent.ACTION_POINTER_DOWN -> {
                    lastTouchX = Float.NaN
                    lastTouchY = Float.NaN
                    lastPinchDistance = pointerDistance(event)
                }
                MotionEvent.ACTION_MOVE -> {
                    if (event.pointerCount >= 2) {
                        val distance = pointerDistance(event)
                        if (lastPinchDistance > 0f && distance > 0f) {
                            cameraController.pinch(distance / lastPinchDistance)
                            applyCameraPose()
                        }
                        lastPinchDistance = distance
                        lastTouchX = Float.NaN
                        lastTouchY = Float.NaN
                    } else {
                        val previousX = lastTouchX
                        val previousY = lastTouchY
                        if (previousX.isFinite() && previousY.isFinite()) {
                            cameraController.dragHorizontally(
                                event.x - previousX,
                                surfaceView.width.toFloat()
                            )
                            cameraController.dragVertically(
                                event.y - previousY,
                                surfaceView.height.toFloat()
                            )
                            applyCameraPose()
                        }
                        lastTouchX = event.x
                        lastTouchY = event.y
                    }
                }
                MotionEvent.ACTION_POINTER_UP -> resetTouchTracking()
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> resetTouchTracking()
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

    private fun resetTouchTracking() {
        lastTouchX = Float.NaN
        lastTouchY = Float.NaN
        lastPinchDistance = 0f
    }

    override fun onResume() {
        super.onResume()
        if (::modelViewer.isInitialized && !isRendering) {
            isRendering = true
            Choreographer.getInstance().postFrameCallback(this)
        }
    }

    override fun doFrame(frameTimeNanos: Long) {
        if (!isRendering) return
        modelViewer.render(frameTimeNanos)
        Choreographer.getInstance().postFrameCallback(this)
    }

    override fun onPause() {
        isRendering = false
        Choreographer.getInstance().removeFrameCallback(this)
        super.onPause()
    }

    override fun onDestroy() {
        isRendering = false
        Choreographer.getInstance().removeFrameCallback(this)
        if (::modelViewer.isInitialized) {
            surfaceView.setOnTouchListener(null)
            modelViewer.destroyModel()

            val engine = modelViewer.engine
            val scene = modelViewer.scene
            if (lightEntity != 0) {
                scene.removeEntity(lightEntity)
                engine.destroyEntity(lightEntity)
                EntityManager.get().destroy(lightEntity)
                lightEntity = 0
            }
            testSkybox?.let { skybox ->
                scene.skybox = null
                engine.destroySkybox(skybox)
            }
            testSkybox = null
        }
        super.onDestroy()
    }
}
