package expo.modules.vialocamera

import android.annotation.SuppressLint
import android.content.Context
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraMetadata
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.CaptureResult
import android.hardware.camera2.TotalCaptureResult
import android.net.Uri
import android.os.SystemClock
import android.view.ViewGroup
import androidx.camera.camera2.interop.applyCamera2InteropAsync
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.video.FallbackStrategy
import androidx.camera.video.FileOutputOptions
import androidx.camera.video.Quality
import androidx.camera.video.QualitySelector
import androidx.camera.video.Recorder
import androidx.camera.video.Recording
import androidx.camera.video.VideoCapture
import androidx.camera.video.VideoRecordEvent
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.File
import java.util.concurrent.TimeUnit

private const val FRAME_DURATION_NS = 33_333_333L // 30 images par seconde
private const val METERING_EVERY_MS = 500L

class CameraNotReady : CodedException(message = "La caméra n'est pas prête")

/**
 * La caméra arrière : un aperçu et un enregistrement vidéo sans son.
 * Tout se passe sur le fil principal (vue, CameraX, mesures).
 */
@SuppressLint("ViewConstructor")
class VialoCameraView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true

  private val onCameraReady by EventDispatcher()
  private val onMetering by EventDispatcher()
  private val onTurn by EventDispatcher()
  private val onRecordingFinished by EventDispatcher()
  private val onCameraError by EventDispatcher()

  private val previewView = PreviewView(context).apply {
    // TextureView : le panneau arrondi de l'application passe par-dessus sans trou.
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE
  }
  private val executor = ContextCompat.getMainExecutor(context)

  private var provider: ProcessCameraProvider? = null
  private var camera: Camera? = null
  private var capture: VideoCapture<Recorder>? = null
  private var shown: Preview? = null
  private var recording: Recording? = null
  private var gyroscope: GyroRecorder? = null
  private var isStarting = false
  private var isStopRequested = false
  private var isReleased = false
  private var lastMetering = 0L

  private val metering = object : CameraCaptureSession.CaptureCallback() {
    override fun onCaptureCompleted(
      session: CameraCaptureSession,
      request: CaptureRequest,
      result: TotalCaptureResult
    ) {
      // Seule la mesure automatique sert : pendant le tournage, la pose est la nôtre.
      if (isStarting || recording != null) return
      if (result.get(CaptureResult.CONTROL_AE_MODE) == CameraMetadata.CONTROL_AE_MODE_OFF) return
      val exposure = result.get(CaptureResult.SENSOR_EXPOSURE_TIME) ?: return
      val iso = result.get(CaptureResult.SENSOR_SENSITIVITY) ?: return
      val now = SystemClock.elapsedRealtime()
      if (now - lastMetering < METERING_EVERY_MS) return
      lastMetering = now
      onMetering(mapOf("exposureNs" to exposure.toDouble(), "iso" to iso))
    }
  }

  init {
    keepScreenOn = true
    val full = ViewGroup.LayoutParams.MATCH_PARENT
    addView(previewView, ViewGroup.LayoutParams(full, full))
    bind()
  }

  private fun bind() {
    val future = ProcessCameraProvider.getInstance(context)
    future.addListener({
      if (isReleased) return@addListener
      try {
        val owner = appContext.currentActivity as LifecycleOwner
        val cameraProvider = future.get()
        val preview = Preview.Builder().build()
        preview.setSurfaceProvider(previewView.surfaceProvider)
        val recorder = Recorder.Builder()
          .setQualitySelector(
            QualitySelector.from(Quality.FHD, FallbackStrategy.lowerQualityOrHigherThan(Quality.FHD))
          )
          .build()
        val video = VideoCapture.Builder(recorder)
          .setVideoStabilizationEnabled(false)
          .build()
        cameraProvider.unbindAll()
        val bound = cameraProvider.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview, video)
        bound.cameraControl.applyCamera2InteropAsync { setRepeatingCaptureCallback(executor, metering) }
        provider = cameraProvider
        camera = bound
        shown = preview
        capture = video
        onCameraReady(mapOf<String, Any>())
      } catch (e: Exception) {
        onCameraError(mapOf("message" to (e.message ?: e.javaClass.simpleName)))
      }
    }, executor)
  }

  /** Applique les réglages, puis enregistre. La promesse est tenue au début de l'enregistrement. */
  fun record(options: RecordOptions, promise: Promise) {
    val bound = camera
    val video = capture
    if (bound == null || video == null || isStarting || recording != null) {
      promise.reject(CameraNotReady())
      return
    }
    isStarting = true
    isStopRequested = false
    val applied = bound.cameraControl.applyCamera2InteropAsync {
      val exposure = options.exposureNs
      val iso = options.iso
      if (exposure != null && iso != null) {
        setCaptureRequestOption(CaptureRequest.CONTROL_AE_MODE, CameraMetadata.CONTROL_AE_MODE_OFF)
        setCaptureRequestOption(CaptureRequest.SENSOR_EXPOSURE_TIME, exposure.toLong())
        setCaptureRequestOption(CaptureRequest.SENSOR_SENSITIVITY, iso.toInt())
        setCaptureRequestOption(CaptureRequest.SENSOR_FRAME_DURATION, FRAME_DURATION_NS)
      }
      if (options.videoStabilizationOff) {
        setCaptureRequestOption(
          CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE,
          CameraMetadata.CONTROL_VIDEO_STABILIZATION_MODE_OFF
        )
      }
      if (options.opticalStabilizationOff) {
        setCaptureRequestOption(
          CaptureRequest.LENS_OPTICAL_STABILIZATION_MODE,
          CameraMetadata.LENS_OPTICAL_STABILIZATION_MODE_OFF
        )
      }
    }
    // Même si un réglage est refusé, on filme (en automatique pour ce qui manque).
    applied.addListener({ start(video, options, promise) }, executor)
  }

  private fun start(video: VideoCapture<Recorder>, options: RecordOptions, promise: Promise) {
    if (isReleased) {
      isStarting = false
      promise.reject(CameraNotReady())
      return
    }
    try {
      val output = FileOutputOptions.Builder(file(options.videoUri))
        .setDurationLimitMillis(options.maxDurationMs.toLong())
        .build()
      gyroscope = options.gyroUri?.let { uri ->
        GyroRecorder.start(context, file(uri)) { yaw ->
          executor.execute { onTurn(mapOf("yawDegrees" to yaw)) }
        }
      }
      var isStarted = false
      recording = video.output.prepareRecording(context, output).start(executor) { event ->
        if (event is VideoRecordEvent.Start) {
          isStarted = true
          gyroscope?.mark(SystemClock.elapsedRealtimeNanos())
          promise.resolve()
        } else if (event is VideoRecordEvent.Finalize) {
          finish(event, file(options.videoUri), isStarted, promise)
        }
      }
      isStarting = false
      if (isStopRequested) recording?.stop()
    } catch (e: Exception) {
      isStarting = false
      gyroscope?.stop()
      gyroscope = null
      restoreAutomatic()
      promise.reject(CameraNotReady())
    }
  }

  private fun finish(event: VideoRecordEvent.Finalize, video: File, isStarted: Boolean, promise: Promise) {
    recording = null
    val hasGyroscope = gyroscope?.stop() ?: false
    gyroscope = null
    restoreAutomatic()
    // Dans ces cas, CameraX garantit un fichier lisible.
    val reason = when (event.error) {
      VideoRecordEvent.Finalize.ERROR_NONE -> "stopped"
      VideoRecordEvent.Finalize.ERROR_DURATION_LIMIT_REACHED,
      VideoRecordEvent.Finalize.ERROR_FILE_SIZE_LIMIT_REACHED -> "limit"
      VideoRecordEvent.Finalize.ERROR_SOURCE_INACTIVE -> "interrupted"
      VideoRecordEvent.Finalize.ERROR_INSUFFICIENT_STORAGE -> "storage"
      else -> null
    }
    if (reason == null) {
      if (!isStarted) promise.reject(CameraNotReady())
      onCameraError(mapOf("message" to "Enregistrement en échec (${event.error})"))
      return
    }
    if (!isStarted) promise.resolve()
    val duration = TimeUnit.NANOSECONDS.toMillis(event.recordingStats.recordedDurationNanos)
    onRecordingFinished(
      mapOf(
        "durationMs" to duration.toDouble(),
        "sizeBytes" to video.length().toDouble(),
        "reason" to reason,
        "gyroscope" to hasGyroscope
      )
    )
  }

  fun stop() {
    if (isStarting) isStopRequested = true
    recording?.stop()
  }

  fun release() {
    isReleased = true
    recording?.stop()
    // Ses flux seulement : un autre aperçu peut déjà avoir pris la suite.
    val preview = shown ?: return
    val video = capture ?: return
    provider?.unbind(preview, video)
  }

  private fun restoreAutomatic() {
    camera?.cameraControl?.applyCamera2InteropAsync { clearAllCaptureRequestOptions() }
  }

  private fun file(uri: String) = File(requireNotNull(Uri.parse(uri).path))
}
