package expo.modules.workoutnotice

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The workout's notification on the phone: stays up for the whole workout (what's on now, a live countdown
 * during a rest), and buzzes when a rest is over even with the app closed (an exact alarm, not JS).
 */
class WorkoutNoticeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("WorkoutNotice")

    Function("show") { title: String, text: String, restEndsAt: Double, url: String, overTitle: String, overText: String, goText: String ->
      Notice.show(ctx, Notice.Content(title, text, restEndsAt.toLong(), url, overTitle, overText, goText))
    }

    Function("hide") { Notice.hide(ctx) }
  }

  private val ctx get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
}
