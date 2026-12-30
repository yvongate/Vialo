package expo.modules.vialoupload

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class VialoUploadModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VialoUpload")

    Events("onUploadUrl", "onUploadProgress", "onUploadFinished", "onUploadFailed")

    OnCreate {
      UploadQueue.listener = { name, body -> sendEvent(name, body) }
    }

    OnDestroy {
      UploadQueue.listener = null
    }

    AsyncFunction("enqueue") { job: UploadJob ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      UploadQueue.add(job)
      try {
        UploadService.start(context)
      } catch (error: Exception) {
        UploadQueue.cancel(job.key) // Android refuse parfois un départ hors de l'écran
        throw error
      }
    }

    AsyncFunction("cancel") { key: String ->
      UploadQueue.cancel(key)
    }

    AsyncFunction("active") {
      UploadQueue.keys()
    }
  }
}
