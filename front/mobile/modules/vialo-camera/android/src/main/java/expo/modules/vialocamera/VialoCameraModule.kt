package expo.modules.vialocamera

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CameraMetadata
import android.net.Uri
import android.util.Range
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.File

/** Les réglages choisis par l'application (src/logic/filming.ts). `null` : en automatique. */
class RecordOptions : Record {
  @Field var videoUri: String = ""
  @Field var gyroUri: String? = null
  @Field var maxDurationMs: Double = 60_000.0
  @Field var exposureNs: Double? = null
  @Field var iso: Double? = null
  @Field var videoStabilizationOff: Boolean = false
  @Field var opticalStabilizationOff: Boolean = false
}

class VialoCameraModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VialoCamera")

    AsyncFunction("getCapabilities") {
      capabilities(appContext.reactContext ?: throw Exceptions.ReactContextLost())
    }

    // Hors du fil principal : la découpe d'une longue vidéo prend du temps.
    AsyncFunction("keyframes") { videoUri: String ->
      VideoSplitter.keyframes(file(videoUri))
    }

    AsyncFunction("split") { videoUri: String, cutsMs: List<Double>, outputUris: List<String> ->
      VideoSplitter.split(file(videoUri), cutsMs, outputUris.map { file(it) })
    }

    View(VialoCameraView::class) {
      Events("onCameraReady", "onMetering", "onTurn", "onRecordingFinished", "onCameraError")

      AsyncFunction("record") { view: VialoCameraView, options: RecordOptions, promise: Promise ->
        view.record(options, promise)
      }

      AsyncFunction("stop") { view: VialoCameraView ->
        view.stop()
      }

      OnViewDestroys { view: VialoCameraView -> view.release() }
    }
  }

  private fun file(uri: String) = File(requireNotNull(Uri.parse(uri).path))

  /** Ce que la première caméra arrière permet, et la présence d'un gyroscope. */
  private fun capabilities(context: Context): Map<String, Any?> {
    val manager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
    val back = manager.cameraIdList
      .map { manager.getCameraCharacteristics(it) }
      .firstOrNull { it.get(CameraCharacteristics.LENS_FACING) == CameraMetadata.LENS_FACING_BACK }
    val isManual = back?.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES)
      ?.contains(CameraMetadata.REQUEST_AVAILABLE_CAPABILITIES_MANUAL_SENSOR) == true
    val exposure: Range<Long>? = back?.get(CameraCharacteristics.SENSOR_INFO_EXPOSURE_TIME_RANGE)
    val iso: Range<Int>? = back?.get(CameraCharacteristics.SENSOR_INFO_SENSITIVITY_RANGE)
    val sensors = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager

    return mapOf(
      "exposureNs" to exposure?.takeIf { isManual }
        ?.let { mapOf("min" to it.lower.toDouble(), "max" to it.upper.toDouble()) },
      "iso" to iso?.takeIf { isManual }?.let { mapOf("min" to it.lower, "max" to it.upper) },
      "videoStabilizationOff" to (back?.get(CameraCharacteristics.CONTROL_AVAILABLE_VIDEO_STABILIZATION_MODES)
        ?.contains(CameraMetadata.CONTROL_VIDEO_STABILIZATION_MODE_OFF) == true),
      "opticalStabilizationOff" to (back?.get(CameraCharacteristics.LENS_INFO_AVAILABLE_OPTICAL_STABILIZATION)
        ?.contains(CameraMetadata.LENS_OPTICAL_STABILIZATION_MODE_OFF) == true),
      "gyroscope" to (sensors.getDefaultSensor(Sensor.TYPE_GYROSCOPE) != null)
    )
  }
}
