package expo.modules.t3nativecontrols

import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathBuilder
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp

/** Announces a tab title together with its badge count or localized dot label for TalkBack. */
internal fun avalonTabSemantics(title: String, badge: String?, newLabel: String): String {
  if (badge == null) return title
  return if (badge.isEmpty()) "$title, $newLabel" else "$title, $badge"
}

/** Renders a workspace tab icon with an optional Material 3 badge and Avalon symbol lookup. */
@Composable
internal fun T3WorkspaceNavigationView.avalonTabIcon(
  tab: String,
  tint: Color = LocalContentColor.current,
  modifier: Modifier = Modifier,
  fallback: @Composable () -> Painter
) {
  val painter = avalonSymbolPainter(symbols[tab]) ?: fallback()
  val badge = badges[tab]
  if (badge == null) {
    Icon(painter, contentDescription = null, modifier = modifier, tint = tint)
    return
  }
  val container = if (badgeColor != 0) Color(badgeColor) else MaterialTheme.colorScheme.error
  val content =
    if (badgeContentColor != 0) Color(badgeContentColor) else MaterialTheme.colorScheme.onError
  BadgedBox(
    badge = {
      if (badge.isEmpty()) {
        Badge(containerColor = container)
      } else {
        Badge(containerColor = container, contentColor = content) {
          Text(badge, maxLines = 1)
        }
      }
    },
  ) {
    Icon(painter, contentDescription = null, modifier = modifier, tint = tint)
  }
}

@Composable
private fun avalonSymbolPainter(symbol: String?): Painter? {
  val drawable = when (symbol) {
    "text.bubble", "bubble.left", "bubble.left.and.bubble.right" -> R.drawable.t3_chats
    "doc.text" -> R.drawable.t3_docs
    "person.2" -> R.drawable.t3_clients
    "banknote" -> R.drawable.t3_money
    "checkmark.circle", "checklist" -> R.drawable.t3_tasks
    "chart.bar", "chart.bar.xaxis" -> R.drawable.t3_usage
    "gearshape" -> R.drawable.t3_settings
    "point.3.connected.trianglepath.dotted" -> R.drawable.t3_workflows
    else -> null
  }
  return if (drawable != null) {
    painterResource(drawable)
  } else {
    symbol?.let { AVALON_SYMBOL_VECTORS[it] }?.let { rememberVectorPainter(it) }
  }
}

private fun icon(name: String, block: PathBuilder.() -> Unit): ImageVector =
  ImageVector.Builder(
    name = "avalon_$name",
    defaultWidth = 24.dp,
    defaultHeight = 24.dp,
    viewportWidth = 24f,
    viewportHeight = 24f,
  ).apply {
    path(
      fill = SolidColor(Color.Black),
      pathFillType = PathFillType.EvenOdd,
      pathBuilder = block,
    )
  }.build()

private fun PathBuilder.rect(x: Float, y: Float, w: Float, h: Float) {
  moveTo(x, y)
  horizontalLineToRelative(w)
  verticalLineToRelative(h)
  horizontalLineToRelative(-w)
  close()
}

private fun PathBuilder.circle(cx: Float, cy: Float, r: Float) {
  moveTo(cx - r, cy)
  arcToRelative(r, r, 0f, true, true, r * 2f, 0f)
  arcToRelative(r, r, 0f, true, true, -r * 2f, 0f)
  close()
}

/** Distinct 24dp Material-style vectors for every Space icon and dock symbol not in `R.drawable`. */
private val AVALON_SYMBOL_VECTORS: Map<String, ImageVector> = mapOf(
  "house" to icon("house") {
    moveTo(10f, 20f)
    verticalLineTo(14f)
    horizontalLineTo(14f)
    verticalLineTo(20f)
    horizontalLineTo(19f)
    verticalLineTo(12f)
    horizontalLineTo(22f)
    lineTo(12f, 3f)
    lineTo(2f, 12f)
    horizontalLineTo(5f)
    verticalLineTo(20f)
    close()
  },
  "folder" to icon("folder") {
    moveTo(10f, 4f)
    horizontalLineTo(4f)
    curveTo(2.9f, 4f, 2f, 4.9f, 2f, 6f)
    verticalLineTo(18f)
    curveTo(2f, 19.1f, 2.9f, 20f, 4f, 20f)
    horizontalLineTo(20f)
    curveTo(21.1f, 20f, 22f, 19.1f, 22f, 18f)
    verticalLineTo(8f)
    curveTo(22f, 6.9f, 21.1f, 6f, 20f, 6f)
    horizontalLineTo(12f)
    lineTo(10f, 4f)
    close()
  },
  "square.grid.2x2" to icon("squares") {
    rect(3f, 3f, 8f, 8f)
    rect(13f, 3f, 8f, 8f)
    rect(3f, 13f, 8f, 8f)
    rect(13f, 13f, 8f, 8f)
  },
  "person.crop.circle" to icon("person") {
    circle(12f, 8f, 4f)
    moveTo(4f, 20f)
    curveTo(4f, 16.7f, 7.6f, 14f, 12f, 14f)
    curveTo(16.4f, 14f, 20f, 16.7f, 20f, 20f)
    horizontalLineTo(4f)
    close()
  },
  "briefcase" to icon("briefcase") {
    rect(8f, 4f, 8f, 3f)
    rect(3f, 7f, 18f, 13f)
  },
  "building.2" to icon("building") {
    moveTo(3f, 21f)
    verticalLineTo(3f)
    horizontalLineTo(14f)
    verticalLineTo(8f)
    horizontalLineTo(21f)
    verticalLineTo(21f)
    close()
    rect(5.5f, 5.5f, 2.5f, 2.5f)
    rect(9.5f, 5.5f, 2.5f, 2.5f)
    rect(5.5f, 10f, 2.5f, 2.5f)
    rect(9.5f, 10f, 2.5f, 2.5f)
    rect(5.5f, 14.5f, 2.5f, 2.5f)
    rect(9.5f, 14.5f, 2.5f, 2.5f)
    rect(16f, 10.5f, 2.5f, 2.5f)
    rect(16f, 15f, 2.5f, 2.5f)
  },
  "storefront" to icon("shop") {
    moveTo(3f, 4f)
    horizontalLineTo(21f)
    verticalLineTo(6f)
    horizontalLineTo(3f)
    close()
    moveTo(4f, 7f)
    horizontalLineTo(20f)
    lineTo(21f, 12f)
    horizontalLineTo(3f)
    close()
    rect(5f, 13f, 14f, 7f)
  },
  "building.columns" to icon("bank") {
    moveTo(12f, 2f)
    lineTo(2f, 7f)
    verticalLineTo(9f)
    horizontalLineTo(22f)
    verticalLineTo(7f)
    close()
    rect(4f, 10f, 3f, 7f)
    rect(10.5f, 10f, 3f, 7f)
    rect(17f, 10f, 3f, 7f)
    rect(2f, 18f, 20f, 3f)
  },
  "cart" to icon("cart") {
    moveTo(2f, 4f)
    horizontalLineTo(5f)
    lineTo(8f, 15f)
    horizontalLineTo(19f)
    lineTo(22f, 7f)
    horizontalLineTo(7f)
    lineTo(6f, 4f)
    close()
    circle(9f, 19f, 2f)
    circle(18f, 19f, 2f)
  },
  "target" to icon("target") {
    circle(12f, 12f, 9.5f)
    circle(12f, 12f, 6.8f)
    circle(12f, 12f, 4.4f)
    circle(12f, 12f, 2f)
  },
  "flag" to icon("flag") {
    rect(5f, 3f, 2f, 18f)
    moveTo(7f, 4f)
    horizontalLineTo(19f)
    lineTo(16f, 9f)
    lineTo(19f, 14f)
    horizontalLineTo(7f)
    close()
  },
  "rectangle.split.3x1" to icon("board") {
    rect(3f, 4f, 5f, 16f)
    rect(9.5f, 4f, 5f, 11f)
    rect(16f, 4f, 5f, 14f)
  },
  "calendar" to icon("calendar") {
    rect(6f, 2f, 2f, 3f)
    rect(16f, 2f, 2f, 3f)
    rect(3f, 5f, 18f, 4f)
    rect(3f, 10f, 18f, 11f)
  },
  "book" to icon("book") {
    moveTo(2f, 4f)
    horizontalLineTo(11f)
    curveTo(11.8f, 4f, 12f, 4.7f, 12f, 5.5f)
    verticalLineTo(20f)
    horizontalLineTo(2f)
    close()
    rect(4f, 7f, 6f, 1.8f)
    rect(4f, 10.5f, 6f, 1.8f)
    rect(4f, 14f, 4.5f, 1.8f)
    moveTo(22f, 4f)
    horizontalLineTo(13f)
    curveTo(12.2f, 4f, 12f, 4.7f, 12f, 5.5f)
    verticalLineTo(20f)
    horizontalLineTo(22f)
    close()
    rect(14f, 7f, 6f, 1.8f)
    rect(14f, 10.5f, 6f, 1.8f)
    rect(14f, 14f, 4.5f, 1.8f)
  },
  "envelope" to icon("mail") {
    moveTo(2f, 5f)
    horizontalLineTo(22f)
    lineTo(12f, 12f)
    close()
    moveTo(2f, 7f)
    lineTo(12f, 14f)
    lineTo(22f, 7f)
    verticalLineTo(19f)
    horizontalLineTo(2f)
    close()
  },
  "phone" to icon("phone") {
    moveTo(6.6f, 10.8f)
    curveTo(8f, 13.6f, 10.4f, 16f, 13.2f, 17.4f)
    lineTo(15.4f, 15.2f)
    lineTo(20f, 16.7f)
    verticalLineTo(20f)
    horizontalLineTo(18f)
    curveTo(10.3f, 20f, 4f, 13.7f, 4f, 6f)
    verticalLineTo(4f)
    horizontalLineTo(7.3f)
    lineTo(8.8f, 8.6f)
    close()
  },
  "shippingbox" to icon("box") {
    moveTo(12f, 2f)
    lineTo(21f, 7f)
    lineTo(12f, 12f)
    lineTo(3f, 7f)
    close()
    moveTo(3f, 9f)
    lineTo(11f, 13.5f)
    verticalLineTo(22f)
    lineTo(3f, 17.5f)
    close()
    moveTo(21f, 9f)
    lineTo(13f, 13.5f)
    verticalLineTo(22f)
    lineTo(21f, 17.5f)
    close()
  },
  "truck.box" to icon("truck") {
    rect(2f, 6f, 13f, 10f)
    moveTo(15f, 9f)
    horizontalLineTo(19f)
    lineTo(22f, 12f)
    verticalLineTo(16f)
    horizontalLineTo(15f)
    close()
    circle(6.5f, 18f, 2.2f)
    circle(18f, 18f, 2.2f)
  },
  "car" to icon("car") {
    moveTo(5f, 11f)
    lineTo(7f, 6f)
    horizontalLineTo(17f)
    lineTo(19f, 11f)
    horizontalLineTo(21f)
    verticalLineTo(17f)
    horizontalLineTo(3f)
    verticalLineTo(11f)
    close()
    circle(7f, 18.5f, 2f)
    circle(17f, 18.5f, 2f)
  },
  "airplane" to icon("plane") {
    moveTo(21f, 16f)
    verticalLineTo(14f)
    lineTo(13f, 9f)
    verticalLineTo(3.5f)
    curveTo(13f, 2.7f, 12.3f, 2f, 11.5f, 2f)
    curveTo(10.7f, 2f, 10f, 2.7f, 10f, 3.5f)
    verticalLineTo(9f)
    lineTo(2f, 14f)
    verticalLineTo(16f)
    lineTo(10f, 13.5f)
    verticalLineTo(19f)
    lineTo(8f, 20.5f)
    verticalLineTo(22f)
    lineTo(11.5f, 21f)
    lineTo(15f, 22f)
    verticalLineTo(20.5f)
    lineTo(13f, 19f)
    verticalLineTo(13.5f)
    close()
  },
  "map" to icon("map") {
    moveTo(3f, 5f)
    lineTo(9f, 3f)
    verticalLineTo(19f)
    lineTo(3f, 21f)
    close()
    moveTo(9f, 3f)
    lineTo(15f, 5f)
    verticalLineTo(21f)
    lineTo(9f, 19f)
    close()
    moveTo(15f, 5f)
    lineTo(21f, 3f)
    verticalLineTo(19f)
    lineTo(15f, 21f)
    close()
  },
  "globe" to icon("globe") {
    circle(12f, 12f, 9.5f)
    circle(12f, 12f, 7.5f)
    // Vertical meridian ellipse and equator bar.
    moveTo(12f, 3.5f)
    curveTo(15.2f, 3.5f, 16.5f, 7.3f, 16.5f, 12f)
    curveTo(16.5f, 16.7f, 15.2f, 20.5f, 12f, 20.5f)
    curveTo(8.8f, 20.5f, 7.5f, 16.7f, 7.5f, 12f)
    curveTo(7.5f, 7.3f, 8.8f, 3.5f, 12f, 3.5f)
    close()
    moveTo(12f, 5.2f)
    curveTo(13.8f, 5.2f, 14.8f, 8.2f, 14.8f, 12f)
    curveTo(14.8f, 15.8f, 13.8f, 18.8f, 12f, 18.8f)
    curveTo(10.2f, 18.8f, 9.2f, 15.8f, 9.2f, 12f)
    curveTo(9.2f, 8.2f, 10.2f, 5.2f, 12f, 5.2f)
    close()
    rect(3.5f, 11.1f, 17f, 1.8f)
  },
  "wrench.and.screwdriver" to icon("tools") {
    moveTo(21f, 7f)
    lineTo(17f, 11f)
    lineTo(13f, 7f)
    lineTo(17f, 3f)
    curveTo(14.5f, 2.5f, 11.8f, 3.8f, 11f, 6.3f)
    lineTo(3f, 14.3f)
    lineTo(6.7f, 18f)
    lineTo(14.7f, 10f)
    curveTo(17.2f, 10.8f, 20.5f, 9.5f, 21f, 7f)
    close()
  },
  "leaf" to icon("leaf") {
    moveTo(19f, 4f)
    curveTo(11f, 4f, 5f, 9f, 5f, 17f)
    verticalLineTo(20f)
    horizontalLineTo(8f)
    curveTo(16f, 20f, 20f, 14f, 19f, 4f)
    close()
  },
  "fork.knife" to icon("food") {
    rect(5f, 3f, 2f, 8f)
    rect(8f, 3f, 2f, 8f)
    rect(6.5f, 11f, 2f, 10f)
    moveTo(15f, 3f)
    curveTo(18f, 3f, 19f, 6f, 19f, 10f)
    verticalLineTo(21f)
    horizontalLineTo(16f)
    verticalLineTo(13f)
    horizontalLineTo(15f)
    close()
  },
  "heart" to icon("heart") {
    moveTo(12f, 21f)
    lineTo(10.6f, 19.7f)
    curveTo(5.4f, 15f, 2f, 12f, 2f, 8.5f)
    curveTo(2f, 5.4f, 4.4f, 3f, 7.5f, 3f)
    curveTo(9.2f, 3f, 10.9f, 3.8f, 12f, 5.1f)
    curveTo(13.1f, 3.8f, 14.8f, 3f, 16.5f, 3f)
    curveTo(19.6f, 3f, 22f, 5.4f, 22f, 8.5f)
    curveTo(22f, 12f, 18.6f, 15f, 13.4f, 19.7f)
    close()
  },
  "stethoscope" to icon("medical") {
    rect(9f, 3f, 6f, 18f)
    rect(3f, 9f, 18f, 6f)
  },
  "graduationcap" to icon("school") {
    moveTo(12f, 3f)
    lineTo(1f, 9f)
    lineTo(12f, 15f)
    lineTo(23f, 9f)
    close()
    moveTo(5f, 13f)
    verticalLineTo(17f)
    lineTo(12f, 21f)
    lineTo(19f, 17f)
    verticalLineTo(13f)
    lineTo(12f, 17f)
    close()
  },
  "camera" to icon("camera") {
    moveTo(9f, 4f)
    horizontalLineTo(15f)
    lineTo(17f, 6f)
    horizontalLineTo(21f)
    verticalLineTo(20f)
    horizontalLineTo(3f)
    verticalLineTo(6f)
    horizontalLineTo(7f)
    close()
    circle(12f, 13f, 4f)
    circle(12f, 13f, 1.8f)
  },
  "music.note" to icon("music") {
    moveTo(12f, 3f)
    verticalLineTo(14.5f)
    curveTo(11f, 14f, 9.8f, 14f, 8.8f, 14.5f)
    curveTo(7.2f, 15.3f, 6.5f, 17f, 7.2f, 18.6f)
    curveTo(7.9f, 20.1f, 9.7f, 20.8f, 11.3f, 20.1f)
    curveTo(12.9f, 19.4f, 14f, 18f, 14f, 16f)
    verticalLineTo(7f)
    horizontalLineTo(19f)
    verticalLineTo(3f)
    close()
  },
  "scissors" to icon("scissors") {
    circle(6f, 7f, 3f)
    circle(6f, 17f, 3f)
    moveTo(8f, 9f)
    lineTo(20f, 19f)
    lineTo(18f, 20f)
    lineTo(7f, 11f)
    close()
    moveTo(8f, 15f)
    lineTo(20f, 5f)
    lineTo(18f, 4f)
    lineTo(7f, 13f)
    close()
  },
  "key" to icon("key") {
    circle(7.5f, 12f, 4.5f)
    rect(11f, 10.5f, 10f, 3f)
    rect(16f, 13.5f, 2f, 3f)
    rect(19f, 13.5f, 2f, 2f)
  },
  "star" to icon("star") {
    moveTo(12f, 2f)
    lineTo(15.1f, 8.3f)
    lineTo(22f, 9.3f)
    lineTo(17f, 14.1f)
    lineTo(18.2f, 21f)
    lineTo(12f, 17.7f)
    lineTo(5.8f, 21f)
    lineTo(7f, 14.1f)
    lineTo(2f, 9.3f)
    lineTo(8.9f, 8.3f)
    close()
  },
  "gift" to icon("gift") {
    rect(3f, 7f, 18f, 4f)
    rect(4f, 12f, 7f, 9f)
    rect(13f, 12f, 7f, 9f)
    circle(9f, 5f, 2f)
    circle(15f, 5f, 2f)
  },
  "ticket" to icon("ticket") {
    moveTo(2f, 6f)
    horizontalLineTo(22f)
    verticalLineTo(10f)
    arcToRelative(2f, 2f, 0f, false, false, 0f, 4f)
    verticalLineTo(18f)
    horizontalLineTo(2f)
    verticalLineTo(14f)
    arcToRelative(2f, 2f, 0f, false, false, 0f, -4f)
    close()
  },
  "laptopcomputer" to icon("laptop") {
    rect(4f, 5f, 16f, 11f)
    rect(1f, 17f, 22f, 2.5f)
  },
  "pawprint" to icon("paw") {
    circle(6f, 9f, 2.2f)
    circle(10f, 6f, 2.2f)
    circle(14f, 6f, 2.2f)
    circle(18f, 9f, 2.2f)
    circle(12f, 15.5f, 4.2f)
  },
  "bed.double" to icon("bed") {
    rect(2f, 7f, 2f, 12f)
    rect(20f, 11f, 2f, 8f)
    rect(4f, 12f, 16f, 4f)
    circle(8f, 10f, 2f)
  },
  "dumbbell" to icon("gym") {
    rect(2f, 8f, 3f, 8f)
    rect(5f, 6f, 3f, 12f)
    rect(8f, 10.5f, 8f, 3f)
    rect(16f, 6f, 3f, 12f)
    rect(19f, 8f, 3f, 8f)
  },
  "lightbulb" to icon("idea") {
    circle(12f, 9f, 6f)
    rect(9f, 15f, 6f, 3f)
    rect(9.5f, 19f, 5f, 2f)
  },
)
