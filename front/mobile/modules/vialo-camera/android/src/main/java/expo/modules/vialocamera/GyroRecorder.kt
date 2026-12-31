package expo.modules.vialocamera

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.HandlerThread
import java.io.File
import java.io.IOException
import java.io.Writer

/** 200 mesures par seconde : le maximum sans autorisation particulière. */
private const val PERIOD_US = 5_000
private const val TURN_EVERY_NS = 200_000_000L

/**
 * Les rotations du téléphone pendant le tournage, en CSV à côté de la vidéo. L'instant des
 * mesures suit l'horloge `elapsedRealtimeNanos`, comme la ligne `video_start_ns`.
 */
class GyroRecorder private constructor(
  private val manager: SensorManager,
  private val thread: HandlerThread,
  private val writer: Writer,
  /** L'orientation cumulée depuis le début, en degrés, cinq fois par seconde. */
  private val onYaw: (Double) -> Unit
) : SensorEventListener {
  private var yaw = 0.0
  private var lastNs = 0L
  private var lastSentNs = 0L
  @Volatile private var hasFailed = false
  private val handler by lazy { Handler(thread.looper) }

  override fun onSensorChanged(event: SensorEvent) {
    write("${event.timestamp},${event.values[0]},${event.values[1]},${event.values[2]}\n")
    // Téléphone droit, en portrait : la verticale est son axe Y.
    if (lastNs != 0L) yaw += event.values[1] * (event.timestamp - lastNs) * 1e-9
    lastNs = event.timestamp
    if (event.timestamp - lastSentNs >= TURN_EVERY_NS) {
      lastSentNs = event.timestamp
      onYaw(Math.toDegrees(yaw))
    }
  }

  override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit

  fun mark(videoStartNs: Long) {
    handler.post { write("# video_start_ns=$videoStartNs\n") }
  }

  /** Rend `true` si le fichier est entier. */
  fun stop(): Boolean {
    manager.unregisterListener(this)
    // Les dernières mesures sont écrites avant de fermer.
    thread.quitSafely()
    thread.join()
    return runCatching { writer.close() }.isSuccess && !hasFailed
  }

  private fun write(line: String) {
    try {
      writer.write(line)
    } catch (e: IOException) {
      hasFailed = true
    }
  }

  companion object {
    /** `null` sans gyroscope ou sans fichier : la vidéo se filme quand même. */
    fun start(context: Context, file: File, onYaw: (Double) -> Unit): GyroRecorder? {
      val manager = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
      val sensor = manager.getDefaultSensor(Sensor.TYPE_GYROSCOPE) ?: return null
      return runCatching {
        val writer = file.bufferedWriter()
        writer.write("timestamp_ns,x_rad_s,y_rad_s,z_rad_s\n")
        val thread = HandlerThread("vialo-gyroscope").apply { start() }
        GyroRecorder(manager, thread, writer, onYaw).also {
          manager.registerListener(it, sensor, PERIOD_US, it.handler)
        }
      }.getOrNull()
    }
  }
}
