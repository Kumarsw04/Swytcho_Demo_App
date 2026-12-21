package com.swytchomobile.nativefilament

import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewManagerDelegate
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.viewmanagers.SWYTCHONativeHouseManagerDelegate
import com.facebook.react.viewmanagers.SWYTCHONativeHouseManagerInterface

@ReactModule(name = NativeHouseViewManager.REACT_CLASS)
class NativeHouseViewManager(
    @Suppress("UNUSED_PARAMETER") context: ReactApplicationContext
) : SimpleViewManager<NativeHouseView>(),
    SWYTCHONativeHouseManagerInterface<NativeHouseView> {

    companion object {
        const val REACT_CLASS = "SWYTCHONativeHouse"
    }

    private val nativeDelegate: ViewManagerDelegate<NativeHouseView> =
        SWYTCHONativeHouseManagerDelegate(this)

    override fun getDelegate(): ViewManagerDelegate<NativeHouseView> = nativeDelegate

    override fun getName(): String = REACT_CLASS

    override fun createViewInstance(context: ThemedReactContext): NativeHouseView =
        NativeHouseView(context)

    @ReactProp(name = "cameraMode")
    override fun setCameraMode(view: NativeHouseView, cameraMode: String?) {
        view.setCameraMode(cameraMode)
    }

    @ReactProp(name = "selectedFloor", defaultInt = -1)
    override fun setSelectedFloor(view: NativeHouseView, selectedFloor: Int) {
        view.setSelectedFloor(selectedFloor)
    }
    @ReactProp(name = "cameraResetKey", defaultInt = 0)
    override fun setCameraResetKey(view: NativeHouseView, cameraResetKey: Int) {
        view.setCameraResetKey(cameraResetKey)
    }
    @ReactProp(name = "modelPath")
    override fun setModelPath(view: NativeHouseView, value: String?) {
        view.setModelPath(value)
    }
    @ReactProp(name = "flowStateJson")
    override fun setFlowStateJson(
        view: NativeHouseView,
        value: String?
    ) {
        view.setFlowStateJson(value)
    }


    override fun getExportedCustomBubblingEventTypeConstants():
    Map<String, Any> =
    mapOf(
        "onFloorSelected" to mapOf(
            "phasedRegistrationNames" to mapOf(
                "bubbled" to "onFloorSelected",
                "captured" to "onFloorSelectedCapture"
            )
        ),
        "onObjectSelected" to mapOf(
            "phasedRegistrationNames" to mapOf(
                "bubbled" to "onObjectSelected",
                "captured" to "onObjectSelectedCapture"
            )
        ),
        "onModelPackLoaded" to mapOf(
            "phasedRegistrationNames" to mapOf(
                "bubbled" to "onModelPackLoaded",
                "captured" to "onModelPackLoadedCapture"
            )
        )
    )

}
