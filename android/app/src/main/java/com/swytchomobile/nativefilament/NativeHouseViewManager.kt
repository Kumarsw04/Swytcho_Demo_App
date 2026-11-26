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

    override fun onDropViewInstance(view: NativeHouseView) {
        view.dispose()
        super.onDropViewInstance(view)
    }
}
