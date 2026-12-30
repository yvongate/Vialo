package expo.modules.vialosystem

import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.Locale

class VialoSystemModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VialoSystem")

    Function("getLocale") { Locale.getDefault().toLanguageTag() }

    // L'application va d'un bord à l'autre de l'écran : elle évite elle-même les barres.
    AsyncFunction("getInsets") {
      val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
      val density = activity.resources.displayMetrics.density
      val bars = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      val insets = requireNotNull(ViewCompat.getRootWindowInsets(activity.window.decorView)).getInsets(bars)
      mapOf("top" to insets.top / density, "bottom" to insets.bottom / density)
    }.runOnQueue(Queues.MAIN)
  }
}
