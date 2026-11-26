package com.swytchomobile.nativefilament

// Camera presets are shortcuts, not unrestricted orbit modes.
enum class HouseCameraMode {
    FRONT,
    TOP
}

data class HouseCameraPose(
    val yawDegrees: Float,
    val elevationDegrees: Float,
    val zoom: Float
)

/**
 * Pure Kotlin camera constraints for the SWYTCHO house viewer.
 * No React re-renders or GPU calls are performed here.
 */
class HouseCameraController {

    companion object {
        // A partial view of the rear, not a full 360-degree orbit.
        private const val MAX_YAW = 120f
        // Positive elevation looks down onto the roof; never below the house.
        private const val MIN_ELEVATION = 5f
        private const val MAX_ELEVATION = 75f
        private const val MIN_ZOOM = 0.7f
        private const val MAX_ZOOM = 1.8f
    }

    var mode: HouseCameraMode = HouseCameraMode.FRONT
        private set

    var pose: HouseCameraPose = preset(HouseCameraMode.FRONT)
        private set

    fun setMode(newMode: HouseCameraMode): HouseCameraPose {
        mode = newMode
        pose = preset(newMode)
        return pose
    }

    /** Swipe along X: yaw is constrained to ±120° around the calibrated front. */
    fun dragHorizontally(
        deltaXPixels: Float,
        viewportWidthPixels: Float
    ): HouseCameraPose {
        if (!deltaXPixels.isFinite() ||
            !viewportWidthPixels.isFinite() ||
            viewportWidthPixels <= 0f
        ) return pose

        val deltaDegrees = deltaXPixels / viewportWidthPixels * 180f
        pose = pose.copy(
            yawDegrees = (pose.yawDegrees + deltaDegrees)
                .coerceIn(-MAX_YAW, MAX_YAW)
        )
        return pose
    }

    /** Swipe up: view more of the roof. Swipe down: approach front level. */
    fun dragVertically(
        deltaYPixels: Float,
        viewportHeightPixels: Float
    ): HouseCameraPose {
        if (!deltaYPixels.isFinite() ||
            !viewportHeightPixels.isFinite() ||
            viewportHeightPixels <= 0f
        ) return pose

        val deltaDegrees = -deltaYPixels / viewportHeightPixels * 150f
        pose = pose.copy(
            elevationDegrees = (pose.elevationDegrees + deltaDegrees)
                .coerceIn(MIN_ELEVATION, MAX_ELEVATION)
        )
        return pose
    }

    /** Scale > 1 zooms in. */
    fun pinch(scaleFactor: Float): HouseCameraPose {
        if (!scaleFactor.isFinite() || scaleFactor <= 0f) return pose
        pose = pose.copy(
            zoom = (pose.zoom * scaleFactor)
                .coerceIn(MIN_ZOOM, MAX_ZOOM)
        )
        return pose
    }

    fun reset(): HouseCameraPose {
        pose = preset(mode)
        return pose
    }

    private fun preset(mode: HouseCameraMode): HouseCameraPose = when (mode) {
        HouseCameraMode.FRONT -> HouseCameraPose(
            yawDegrees = 0f,
            elevationDegrees = 8f,
            zoom = 1f
        )
        HouseCameraMode.TOP -> HouseCameraPose(
            yawDegrees = 0f,
            elevationDegrees = 70f,
            zoom = 1f
        )
    }
}
