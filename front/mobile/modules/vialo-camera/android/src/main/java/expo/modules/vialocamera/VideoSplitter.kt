package expo.modules.vialocamera

import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import java.io.File
import java.nio.ByteBuffer
import kotlin.math.roundToLong

/** Bien plus qu'une image clé en pleine définition. */
private const val BUFFER_BYTES = 8 * 1024 * 1024

/**
 * Coupe une vidéo sur ses images clés, sans la réencoder : chaque image va dans un seul morceau.
 * Les instants sont en millisecondes depuis la première image (src/logic/cutting.ts).
 */
internal object VideoSplitter {
  fun keyframes(input: File): List<Double> = read(input) { extractor, _ ->
    val first = extractor.sampleTime
    val times = mutableListOf<Double>()
    do {
      if (extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) {
        times.add((extractor.sampleTime - first) / 1000.0)
      }
    } while (extractor.advance())
    times
  }

  /** Une sortie de plus que de coupes ; rend leurs tailles en octets. */
  fun split(input: File, cutsMs: List<Double>, outputs: List<File>): List<Double> {
    require(outputs.size == cutsMs.size + 1)
    val rotation = rotation(input)
    read(input) { extractor, format ->
      val first = extractor.sampleTime
      val cuts = cutsMs.map { first + (it * 1000).roundToLong() }
      val wanted = if (format.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
        format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE)
      } else {
        0
      }
      val buffer = ByteBuffer.allocateDirect(maxOf(wanted, BUFFER_BYTES))
      val info = MediaCodec.BufferInfo()
      var hasSample = true

      outputs.forEachIndexed { index, output ->
        val end = cuts.getOrElse(index) { Long.MAX_VALUE }
        val muxer = MediaMuxer(output.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        try {
          muxer.setOrientationHint(rotation)
          val track = muxer.addTrack(format)
          muxer.start()
          // Chaque morceau repart de zéro.
          val start = extractor.sampleTime
          while (hasSample && extractor.sampleTime < end) {
            val size = extractor.readSampleData(buffer, 0)
            val isKey = extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0
            info.set(
              0,
              size,
              extractor.sampleTime - start,
              if (isKey) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0
            )
            muxer.writeSampleData(track, buffer, info)
            hasSample = extractor.advance()
          }
          muxer.stop()
        } finally {
          muxer.release()
        }
      }
    }
    return outputs.map { it.length().toDouble() }
  }

  /** La piste vidéo (il n'y a pas de son), placée sur sa première image. */
  private fun <T> read(input: File, use: (MediaExtractor, MediaFormat) -> T): T {
    val extractor = MediaExtractor()
    try {
      extractor.setDataSource(input.path)
      val track = (0 until extractor.trackCount).first {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true
      }
      extractor.selectTrack(track)
      return use(extractor, extractor.getTrackFormat(track))
    } finally {
      extractor.release()
    }
  }

  private fun rotation(input: File): Int {
    val retriever = MediaMetadataRetriever()
    try {
      retriever.setDataSource(input.path)
      return retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toInt() ?: 0
    } finally {
      retriever.release()
    }
  }
}
