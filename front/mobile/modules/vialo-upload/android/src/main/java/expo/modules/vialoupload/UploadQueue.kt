package expo.modules.vialoupload

import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/** Un envoi demandé par l'application (src/logic/uploads.ts). */
class UploadJob : Record {
  @Field var key: String = ""
  @Field var fileUri: String = ""
  @Field var endpoint: String = ""
  @Field var url: String? = null
  @Field var metadata: Map<String, String> = emptyMap()
  @Field var title: String = ""
}

/** La file des envois, partagée par le module et le service : un envoi à la fois, dans l'ordre. */
internal object UploadQueue {
  private val waiting = LinkedHashMap<String, UploadJob>()
  private var running: String? = null
  private var isCancelled = false

  /** Le fil qui envoie, ou `null` quand la file est vide. */
  var worker: Thread? = null

  /** Vers l'application, tant qu'elle écoute. */
  @Volatile var listener: ((String, Map<String, Any?>) -> Unit)? = null

  @Synchronized
  fun add(job: UploadJob) {
    if (job.key != running || isCancelled) waiting[job.key] = job
  }

  /** Appelé par le fil d'envoi. */
  @Synchronized
  fun take(): UploadJob? {
    val key = waiting.keys.firstOrNull() ?: return null
    running = key
    isCancelled = false
    Thread.interrupted() // une annulation de l'envoi précédent ne vaut pas pour celui-ci
    return waiting.remove(key)
  }

  @Synchronized
  fun release() {
    running = null
  }

  @Synchronized
  fun cancel(key: String) {
    waiting.remove(key)
    if (running == key) {
      isCancelled = true
      worker?.interrupt() // interrompt l'attente entre deux essais
    }
  }

  @Synchronized
  fun cancelled() = isCancelled

  @Synchronized
  fun keys(): List<String> = waiting.keys.toList() + listOfNotNull(running.takeUnless { isCancelled })
}
