package expo.modules.vialoupload

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import io.tus.android.client.TusPreferencesURLStore
import io.tus.java.client.FingerprintNotFoundException
import io.tus.java.client.ProtocolException
import io.tus.java.client.TusClient
import io.tus.java.client.TusExecutor
import io.tus.java.client.TusUpload
import io.tus.java.client.TusUploader
import java.io.File
import java.net.URL
import kotlin.concurrent.thread

private const val CHANNEL = "envoi"
private const val NOTIFICATION = 1
private const val CHUNK_BYTES = 64 * 1024
/** Le serveur garde les octets de chaque requête : une coupure en perd au plus une. */
private const val REQUEST_BYTES = 5 * 1024 * 1024

private class Cancelled : RuntimeException()

/** Envoie la file au premier plan du système : l'envoi continue hors de l'application. */
class UploadService : Service() {
  private var lastStart = 0

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    show("Vialo", 0)
    synchronized(UploadQueue) {
      lastStart = startId
      if (UploadQueue.worker == null) UploadQueue.worker = thread(name = "vialo-envoi") { drain() }
    }
    return START_NOT_STICKY // la file est perdue avec le processus : l'application la refait
  }

  /** Android 15 limite la durée d'un service d'envoi : il faut s'arrêter. */
  override fun onTimeout(startId: Int, fgsType: Int) {
    UploadQueue.keys().forEach { UploadQueue.cancel(it) }
    stopSelf()
  }

  private fun drain() {
    val power = getSystemService(Context.POWER_SERVICE) as PowerManager
    val awake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "vialo:envoi")
    awake.setReferenceCounted(false)
    while (true) {
      val job = synchronized(UploadQueue) {
        UploadQueue.take().also {
          if (it == null) {
            UploadQueue.worker = null
            stopSelf(lastStart) // sans effet si un nouveau départ attend
          }
        }
      } ?: break
      awake.acquire(60 * 60 * 1000L)
      try {
        send(job)
      } finally {
        UploadQueue.release()
        awake.release()
      }
    }
  }

  private fun send(job: UploadJob) {
    val store = TusPreferencesURLStore(getSharedPreferences("vialo-envois", Context.MODE_PRIVATE))
    // L'adresse du serveur en fait partie : une ancienne adresse ne sera pas reprise.
    val fingerprint = "${job.endpoint}|${job.key}"
    try {
      val client = TusClient()
      client.uploadCreationURL = URL(job.endpoint)
      client.enableResuming(store)
      client.enableRemoveFingerprintOnSuccess()
      client.connectTimeout = 10_000
      client.readTimeout = 120_000 // la réception contrôle la vidéo avant de répondre

      val executor = object : TusExecutor() {
        override fun makeAttempt() = attempt(client, job, fingerprint)
      }
      // Assez long pour un Wi-Fi qui revient ; au-delà, l'application reprendra.
      executor.delays = intArrayOf(1_000, 2_000, 4_000, 8_000, 15_000, 30_000)
      if (executor.makeAttempts()) emit("onUploadFinished", job, emptyMap())
    } catch (cancelled: Cancelled) {
      // L'application l'a demandé : rien à lui dire.
    } catch (refused: ProtocolException) {
      val status = runCatching { refused.causingConnection?.responseCode }.getOrNull() ?: 0
      if (status == 404 || status == 410) store.remove(fingerprint)
      emit("onUploadFailed", job, mapOf("status" to status))
    } catch (error: Exception) {
      emit("onUploadFailed", job, mapOf("status" to 0))
    }
  }

  /** Un essai : reprendre ou créer l'envoi, puis donner les octets qui manquent. */
  private fun attempt(client: TusClient, job: UploadJob, fingerprint: String) {
    if (UploadQueue.cancelled()) throw Cancelled()
    val file = File(requireNotNull(Uri.parse(job.fileUri).path))
    val upload = TusUpload(file)
    upload.fingerprint = fingerprint
    upload.metadata = HashMap(job.metadata)
    try {
      val uploader = open(client, job, upload)
      emit("onUploadUrl", job, mapOf("url" to uploader.uploadURL.toString()))
      uploader.chunkSize = CHUNK_BYTES
      uploader.requestPayloadSize = REQUEST_BYTES
      var shown = 0L
      do {
        if (UploadQueue.cancelled()) throw Cancelled()
        val now = System.currentTimeMillis()
        if (now - shown >= 500) {
          shown = now
          emit("onUploadProgress", job, mapOf("sentBytes" to uploader.offset.toDouble()))
          show(job.title, (uploader.offset * 100 / maxOf(1L, upload.size)).toInt())
        }
      } while (uploader.uploadChunk() > -1)
      uploader.finish()
    } finally {
      runCatching { upload.inputStream.close() }
    }
  }

  private fun open(client: TusClient, job: UploadJob, upload: TusUpload): TusUploader {
    job.url?.let { return client.beginOrResumeUploadFromURL(upload, URL(it)) }
    return try {
      client.resumeUpload(upload) // l'adresse notée par la bibliothèque, si l'application l'a manquée
    } catch (unknown: FingerprintNotFoundException) {
      client.createUpload(upload)
    }
  }

  private fun emit(name: String, job: UploadJob, body: Map<String, Any?>) {
    UploadQueue.listener?.invoke(name, body + ("key" to job.key))
  }

  /** La notification que le système exige, avec l'avancement. */
  private fun show(title: String, percent: Int) {
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL, "Vialo", NotificationManager.IMPORTANCE_LOW)
      )
      Notification.Builder(this, CHANNEL)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    val notification = builder
      .setSmallIcon(android.R.drawable.stat_sys_upload)
      .setContentTitle(title)
      .setProgress(100, percent, false)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .build()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    } else {
      startForeground(NOTIFICATION, notification)
    }
  }

  companion object {
    fun start(context: Context) {
      val intent = Intent(context, UploadService::class.java)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(intent)
      } else {
        context.startService(intent)
      }
    }
  }
}
