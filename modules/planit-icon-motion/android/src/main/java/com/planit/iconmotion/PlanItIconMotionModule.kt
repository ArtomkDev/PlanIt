package com.planit.iconmotion

import android.content.Context
import android.os.SystemClock
import android.view.Choreographer
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.views.ExpoView

class PlanItIconMotionModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PlanItIconMotion")

    // Lets the icon screen keep off-screen cards attached.
    Constant("skipsOffscreen") { true }

    Function("now") { SystemClock.uptimeMillis().toDouble() }

    View(IconMotionView::class) {
      Prop("tracks") { view, tracks: List<MotionTrack> -> view.tracks = tracks }
      Prop("playback") { view, playback: Playback -> view.playback = playback }
      OnViewDidUpdateProps { view: IconMotionView -> view.updatePlayback() }
    }
  }
}

internal class Playback(
  @Field val running: Boolean = false,
  @Field val time: Double = 0.0
) : Record

internal class MotionTrack(
  @Field val property: String = "",
  @Field val duration: Double = 0.0,
  @Field val inputRange: DoubleArray = doubleArrayOf(),
  @Field val outputRange: DoubleArray = doubleArrayOf()
) : Record {
  // Time only moves forward within a loop, so the search continues from the previous frame.
  private var end = 1

  fun sample(elapsed: Double): Float {
    val phase = (elapsed % duration) / duration
    if (phase < inputRange[end - 1]) end = 1
    while (end < inputRange.lastIndex && phase > inputRange[end]) end++
    val start = end - 1
    val fraction = (phase - inputRange[start]) / (inputRange[end] - inputRange[start])
    return (outputRange[start] + fraction * (outputRange[end] - outputRange[start])).toFloat()
  }
}

// One display callback for all attached cards. No per-frame React Native prop updates.
private object IconFrames : Choreographer.FrameCallback {
  // Slow decoration looks the same at half the frames of a display above 100 Hz.
  private const val MIN_FRAME_MS = 9.0
  private const val VISIBILITY_FRAMES = 8

  private val views = ArrayList<IconMotionView>()
  private var lastFrame = 0.0
  private var frame = 0

  fun add(view: IconMotionView) {
    if (views.contains(view)) return
    views.add(view)
    if (views.size == 1) Choreographer.getInstance().postFrameCallback(this)
  }

  fun remove(view: IconMotionView) {
    if (views.remove(view) && views.isEmpty()) Choreographer.getInstance().removeFrameCallback(this)
  }

  override fun doFrame(frameTimeNanos: Long) {
    val time = frameTimeNanos / 1_000_000.0
    if (time - lastFrame >= MIN_FRAME_MS) {
      lastFrame = time
      frame++
      for (index in views.indices) {
        val view = views[index]
        // Spread the position checks across frames.
        if ((frame + index) % VISIBILITY_FRAMES == 0) view.updateVisibility()
        if (view.nearScreen) view.applyFrame(time)
      }
    }
    if (views.isNotEmpty()) Choreographer.getInstance().postFrameCallback(this)
  }
}

internal class IconMotionView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  var tracks: List<MotionTrack> = emptyList()
  var playback = Playback()
  var nearScreen = true
    private set
  private val density = resources.displayMetrics.density
  private val location = IntArray(2)

  init {
    clipChildren = false
    clipToPadding = false
  }

  // A translucent view with a single child can fade it directly, without an offscreen buffer.
  override fun hasOverlappingRendering() = childCount > 1

  // Yoga positions the artwork, including overlapping absolute children.
  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) = Unit

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    nearScreen = true
    updatePlayback()
  }

  override fun onDetachedFromWindow() {
    IconFrames.remove(this)
    super.onDetachedFromWindow()
  }

  fun updatePlayback() {
    if (!isAttachedToWindow) return
    applyFrame(SystemClock.uptimeMillis().toDouble())
    if (playback.running) IconFrames.add(this) else IconFrames.remove(this)
  }

  // Half a screen of margin lets a card catch up before it scrolls into view.
  fun updateVisibility() {
    getLocationInWindow(location)
    val screen = resources.displayMetrics.heightPixels
    nearScreen = location[1] < screen * 1.5 && location[1] + height > -screen * 0.5
  }

  fun applyFrame(time: Double) {
    val elapsed = if (playback.running) (time - playback.time).coerceAtLeast(0.0) else playback.time
    for (index in tracks.indices) {
      val track = tracks[index]
      val value = track.sample(elapsed)
      when (track.property) {
        "opacity" -> alpha = value
        "translateX" -> translationX = value * density
        "translateY" -> translationY = value * density
        "rotate" -> rotation = value
        "scaleX" -> scaleX = value
        "scaleY" -> scaleY = value
        "scale" -> {
          scaleX = value
          scaleY = value
        }
      }
    }
  }
}
