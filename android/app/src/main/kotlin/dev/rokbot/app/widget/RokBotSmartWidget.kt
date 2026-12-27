package dev.rokbot.app.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.widget.Toast
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ColorFilter
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.updateAll
import androidx.glance.background
import androidx.glance.color.ColorProvider
import androidx.glance.unit.ColorProvider as GlanceColorProvider
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import dev.rokbot.app.MainActivity
import dev.rokbot.app.R
import dev.rokbot.app.RokBotStatusWidgetProvider
import dev.rokbot.nativeapp.Localize
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * Minimalist Jetpack Glance Smart Widget for RokBot:
 * - 4x2 (Medium): Plan 1 "1 Hero + 3 Direct Quick-Jump Tiles" (zero text buttons, tight balanced layout)
 * - 4x1 (Compact): Single-row hero focus with circular voice button
 * - 2x2 (Small): Plan 2 "Pure 4-Grid Bot Wall" (tactile rounded tiles, each cell opens that Bot)
 * - 2x1 (Tiny): Single compact hero pill (avatar + name + status)
 */
class RokBotSmartWidget : GlanceAppWidget() {

    companion object {
        private val COMPACT_2X1_SIZE = DpSize(110.dp, 48.dp)
        private val COMPACT_4X1_SIZE = DpSize(220.dp, 48.dp)
        private val SMALL_2X2_SIZE = DpSize(110.dp, 140.dp)
        private val MEDIUM_4X2_SIZE = DpSize(220.dp, 155.dp)

        internal data class WidgetGlanceColors(
            val cardBg: GlanceColorProvider,
            val tileBg: GlanceColorProvider,
            val textPrimary: GlanceColorProvider,
            val textSecondary: GlanceColorProvider,
            val textMuted: GlanceColorProvider,
            val pending: GlanceColorProvider,
            val running: GlanceColorProvider,
            val unread: GlanceColorProvider,
            val cardRingArgb: Int,
            val tileRingArgb: Int,
            val isDark: Boolean
        )

        private fun modeColor(colorMode: String, lightArgb: Int, darkArgb: Int): GlanceColorProvider {
            val l = Color(lightArgb)
            val d = Color(darkArgb)
            return when (colorMode) {
                WidgetStyleConfig.COLOR_LIGHT -> ColorProvider(day = l, night = l)
                WidgetStyleConfig.COLOR_DARK -> ColorProvider(day = d, night = d)
                else -> ColorProvider(day = l, night = d)
            }
        }

        private fun buildGlanceColors(
            style: WidgetStyleConfig,
            heroColorKey: String?,
            isSystemDark: Boolean
        ): WidgetGlanceColors {
            val lightPal = WidgetStylePalette.resolveForScheme(style, heroColorKey, forceDark = false)
            val darkPal = WidgetStylePalette.resolveForScheme(style, heroColorKey, forceDark = true)
            val effectivePal = WidgetStylePalette.resolve(style, heroColorKey, isSystemDark)
            return WidgetGlanceColors(
                cardBg = modeColor(style.colorMode, lightPal.cardBgArgb, darkPal.cardBgArgb),
                tileBg = modeColor(style.colorMode, lightPal.tileBgArgb, darkPal.tileBgArgb),
                textPrimary = modeColor(style.colorMode, lightPal.textPrimaryArgb, darkPal.textPrimaryArgb),
                textSecondary = modeColor(style.colorMode, lightPal.textSecondaryArgb, darkPal.textSecondaryArgb),
                textMuted = modeColor(style.colorMode, lightPal.textMutedArgb, darkPal.textMutedArgb),
                pending = modeColor(style.colorMode, lightPal.pendingArgb, darkPal.pendingArgb),
                running = modeColor(style.colorMode, lightPal.runningArgb, darkPal.runningArgb),
                unread = modeColor(style.colorMode, lightPal.unreadArgb, darkPal.unreadArgb),
                cardRingArgb = effectivePal.cardBgArgb,
                tileRingArgb = effectivePal.tileBgArgb,
                isDark = effectivePal.isDark
            )
        }

        internal fun buildLaunchIntent(context: Context, uriString: String?, startVoice: Boolean = false): Intent {
            return Intent(context, MainActivity::class.java).apply {
                if (!uriString.isNullOrBlank()) {
                    action = Intent.ACTION_VIEW
                    data = Uri.parse(uriString)
                    putExtra(RokBotStatusWidgetProvider.EXTRA_START_VOICE_CALL, startVoice)
                } else {
                    action = Intent.ACTION_MAIN
                }
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            }
        }
    }

    override val sizeMode: SizeMode = SizeMode.Responsive(
        setOf(COMPACT_2X1_SIZE, COMPACT_4X1_SIZE, SMALL_2X2_SIZE, MEDIUM_4X2_SIZE)
    )

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val snapshot = WidgetDeckStore.loadOrBuildFallback(context)
        val style = WidgetDeckStore.loadStyle(context)
        val isZh = runCatching { Localize.isChinese(context) }.getOrDefault(false)
        val isSystemDark = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        val palette = buildGlanceColors(style, snapshot.resolvedHero?.avatarColor, isSystemDark)

        provideContent {
            val size = LocalSize.current
            val isWide = size.width >= 210.dp
            val isCompactHeight = size.height < 145.dp
            SmartWidgetSurface(
                snapshot = snapshot,
                style = style,
                palette = palette,
                isWide = isWide,
                isCompactHeight = isCompactHeight,
                isZh = isZh
            )
        }
    }

    @Composable
    private fun SmartWidgetSurface(
        snapshot: WidgetDeckSnapshot,
        style: WidgetStyleConfig,
        palette: WidgetGlanceColors,
        isWide: Boolean,
        isCompactHeight: Boolean,
        isZh: Boolean
    ) {
        val context = LocalContext.current
        val isMedium = isWide && !isCompactHeight
        val isCompact4x1 = isWide && isCompactHeight
        val isCompact2x1 = !isWide && isCompactHeight
        val isCompact = style.isCompact
        val padH = when {
            isCompact4x1 -> if (isCompact) 10.dp else 12.dp
            isMedium -> if (isCompact) 11.dp else 14.dp
            else -> if (isCompact) 8.dp else 10.dp
        }
        val padV = when {
            isCompact2x1 -> if (isCompact) 6.dp else 8.dp
            isCompact4x1 -> if (isCompact) 7.dp else 10.dp
            isMedium -> if (isCompact) 10.dp else 14.dp
            else -> if (isCompact) 8.dp else 10.dp
        }

        Box(
            modifier = GlanceModifier
                .fillMaxSize()
                .cornerRadius(22.dp)
                .background(palette.cardBg)
                .padding(horizontal = padH, vertical = padV)
        ) {
            if (!snapshot.isPaired) {
                EmptyStateView(
                    title = "RokBot",
                    subtitle = if (isZh) "轻触连接你的 RokBot Host" else "Tap to connect your RokBot Host",
                    shape = "squircle",
                    color = "black",
                    palette = palette,
                    onClickIntent = buildLaunchIntent(context, null)
                )
            } else {
                val hero = snapshot.resolvedHero
                if (hero == null) {
                    EmptyStateView(
                        title = "RokBot",
                        subtitle = if (isZh) "点按创建你的第一个 Bot" else "Tap to create your first Bot",
                        shape = "blob",
                        color = "blue",
                        palette = palette,
                        onClickIntent = buildLaunchIntent(context, "rokbot-local://home")
                    )
                } else if (isCompact2x1) {
                    Compact2x1HeroContent(hero = hero, style = style, palette = palette, isZh = isZh)
                } else if (isCompact4x1) {
                    Compact4x1HeroContent(hero = hero, style = style, palette = palette, isZh = isZh)
                } else if (isMedium) {
                    MediumPlan1Content(
                        hero = hero,
                        quickJump = snapshot.resolvedQuickJump,
                        style = style,
                        palette = palette,
                        isZh = isZh
                    )
                } else if (snapshot.wallItems.size >= 2) {
                    SmallPlan2WallContent(
                        items = snapshot.wallItems,
                        style = style,
                        palette = palette,
                        isZh = isZh
                    )
                } else {
                    SmallSingleHeroContent(hero = hero, style = style, palette = palette, isZh = isZh)
                }
            }
        }
    }

    @Composable
    private fun Compact2x1HeroContent(
        hero: WidgetDeckItem,
        style: WidgetStyleConfig,
        palette: WidgetGlanceColors,
        isZh: Boolean
    ) {
        val context = LocalContext.current
        val heroBitmap = WidgetAvatarBitmapRenderer.render(
            shapeKey = hero.avatarShape,
            colorKey = hero.avatarColor,
            statusKind = hero.statusKind,
            sizePx = 96,
            isDark = palette.isDark,
            ringColorArgb = palette.cardRingArgb
        )

        Row(
            modifier = GlanceModifier
                .fillMaxSize()
                .clickable(actionStartActivity(buildLaunchIntent(context, hero.resolvedChatUri()))),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Image(
                provider = ImageProvider(heroBitmap),
                contentDescription = hero.name,
                modifier = GlanceModifier.size(if (style.isCompact) 32.dp else 36.dp)
            )
            Spacer(modifier = GlanceModifier.width(8.dp))
            Column(modifier = GlanceModifier.defaultWeight()) {
                Text(
                    text = hero.name,
                    maxLines = 1,
                    style = TextStyle(
                        color = palette.textPrimary,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold
                    )
                )
                Text(
                    text = hero.compactStatusLabel(isZh),
                    maxLines = 1,
                    style = TextStyle(
                        color = if (hero.statusKind == "idle") palette.textMuted else statusTextColor(hero.statusKind, palette),
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium
                    )
                )
            }
        }
    }

    @Composable
    private fun Compact4x1HeroContent(
        hero: WidgetDeckItem,
        style: WidgetStyleConfig,
        palette: WidgetGlanceColors,
        isZh: Boolean
    ) {
        val context = LocalContext.current
        val heroBitmap = WidgetAvatarBitmapRenderer.render(
            shapeKey = hero.avatarShape,
            colorKey = hero.avatarColor,
            statusKind = hero.statusKind,
            sizePx = 112,
            isDark = palette.isDark,
            ringColorArgb = palette.cardRingArgb
        )

        Row(
            modifier = GlanceModifier.fillMaxSize(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(
                modifier = GlanceModifier
                    .defaultWeight()
                    .fillMaxHeight()
                    .clickable(actionStartActivity(buildLaunchIntent(context, hero.resolvedChatUri()))),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Image(
                    provider = ImageProvider(heroBitmap),
                    contentDescription = hero.name,
                    modifier = GlanceModifier.size(if (style.isCompact) 38.dp else 44.dp)
                )
                Spacer(modifier = GlanceModifier.width(10.dp))
                Column(modifier = GlanceModifier.defaultWeight()) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            text = hero.name,
                            maxLines = 1,
                            style = TextStyle(
                                color = palette.textPrimary,
                                fontSize = if (style.isCompact) 14.5.sp else 15.5.sp,
                                fontWeight = FontWeight.Bold
                            )
                        )
                        Spacer(modifier = GlanceModifier.width(6.dp))
                        Text(
                            text = hero.localizedReason(isZh),
                            maxLines = 1,
                            style = TextStyle(
                                color = statusTextColor(hero.statusKind, palette),
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.Medium
                            )
                        )
                    }
                    if (style.showPreview) {
                        Spacer(modifier = GlanceModifier.height(2.dp))
                        Text(
                            text = hero.preview,
                            maxLines = if (style.isCompact) 1 else 2,
                            style = TextStyle(
                                color = palette.textSecondary,
                                fontSize = 12.5.sp
                            )
                        )
                    }
                }
            }

            val voiceUri = hero.resolvedVoiceUri()
            if (style.showVoiceButton && voiceUri != null) {
                Spacer(modifier = GlanceModifier.width(8.dp))
                Box(
                    modifier = GlanceModifier
                        .size(if (style.isCompact) 32.dp else 34.dp)
                        .cornerRadius(17.dp)
                        .background(palette.tileBg)
                        .clickable(actionStartActivity(buildLaunchIntent(context, voiceUri, startVoice = true))),
                    contentAlignment = Alignment.Center
                ) {
                    Image(
                        provider = ImageProvider(R.drawable.ic_widget_mic),
                        contentDescription = if (isZh) "语音通话" else "Voice Call",
                        colorFilter = ColorFilter.tint(palette.textPrimary),
                        modifier = GlanceModifier.size(16.dp)
                    )
                }
            }
        }
    }

    @Composable
    private fun MediumPlan1Content(
        hero: WidgetDeckItem,
        quickJump: List<WidgetDeckItem>,
        style: WidgetStyleConfig,
        palette: WidgetGlanceColors,
        isZh: Boolean
    ) {
        val context = LocalContext.current
        val isCompact = style.isCompact
        val heroBitmap = WidgetAvatarBitmapRenderer.render(
            shapeKey = hero.avatarShape,
            colorKey = hero.avatarColor,
            statusKind = hero.statusKind,
            sizePx = 128,
            isDark = palette.isDark,
            ringColorArgb = palette.cardRingArgb
        )

        Column(modifier = GlanceModifier.fillMaxSize()) {
            Row(
                modifier = GlanceModifier
                    .fillMaxWidth()
                    .defaultWeight(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    modifier = GlanceModifier
                        .defaultWeight()
                        .fillMaxHeight()
                        .clickable(actionStartActivity(buildLaunchIntent(context, hero.resolvedChatUri()))),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Image(
                        provider = ImageProvider(heroBitmap),
                        contentDescription = hero.name,
                        modifier = GlanceModifier.size(if (isCompact) 44.dp else 52.dp)
                    )
                    Spacer(modifier = GlanceModifier.width(if (isCompact) 10.dp else 12.dp))
                    Column(modifier = GlanceModifier.defaultWeight()) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                text = hero.name,
                                maxLines = 1,
                                style = TextStyle(
                                    color = palette.textPrimary,
                                    fontSize = if (isCompact) 15.5.sp else 16.5.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            )
                            Spacer(modifier = GlanceModifier.width(6.dp))
                            Text(
                                text = hero.localizedReason(isZh),
                                maxLines = 1,
                                style = TextStyle(
                                    color = statusTextColor(hero.statusKind, palette),
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Medium
                                )
                            )
                        }
                        if (style.showPreview) {
                            Spacer(modifier = GlanceModifier.height(if (isCompact) 2.dp else 3.dp))
                            Text(
                                text = hero.preview,
                                maxLines = if (isCompact) 1 else 3,
                                style = TextStyle(
                                    color = palette.textSecondary,
                                    fontSize = if (isCompact) 12.5.sp else 13.sp
                                )
                            )
                        }
                    }
                }

                val voiceUri = hero.resolvedVoiceUri()
                if (style.showVoiceButton && voiceUri != null) {
                    Spacer(modifier = GlanceModifier.width(8.dp))
                    Box(
                        modifier = GlanceModifier
                            .size(if (isCompact) 32.dp else 36.dp)
                            .cornerRadius(18.dp)
                            .background(palette.tileBg)
                            .clickable(actionStartActivity(buildLaunchIntent(context, voiceUri, startVoice = true))),
                        contentAlignment = Alignment.Center
                    ) {
                        Image(
                            provider = ImageProvider(R.drawable.ic_widget_mic),
                            contentDescription = if (isZh) "语音通话" else "Voice Call",
                            colorFilter = ColorFilter.tint(palette.textPrimary),
                            modifier = GlanceModifier.size(if (isCompact) 15.dp else 17.dp)
                        )
                    }
                }
            }

            if (quickJump.isNotEmpty()) {
                Spacer(modifier = GlanceModifier.height(if (isCompact) 8.dp else 12.dp))

                Row(
                    modifier = GlanceModifier
                        .fillMaxWidth()
                        .defaultWeight(),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    val tileGap = if (isCompact) 6.dp else 8.dp
                    quickJump.take(3).forEachIndexed { idx, item ->
                        if (idx > 0) Spacer(modifier = GlanceModifier.width(tileGap))
                        val miniBmp = WidgetAvatarBitmapRenderer.render(
                            shapeKey = item.avatarShape,
                            colorKey = item.avatarColor,
                            statusKind = item.statusKind,
                            sizePx = 96,
                            isDark = palette.isDark,
                            ringColorArgb = palette.tileRingArgb
                        )
                        Column(
                            modifier = GlanceModifier
                                .defaultWeight()
                                .fillMaxHeight()
                                .cornerRadius(if (isCompact) 14.dp else 16.dp)
                                .background(palette.tileBg)
                                .padding(horizontal = 6.dp, vertical = if (isCompact) 5.dp else 8.dp)
                                .clickable(actionStartActivity(buildLaunchIntent(context, item.resolvedChatUri()))),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Image(
                                provider = ImageProvider(miniBmp),
                                contentDescription = item.name,
                                modifier = GlanceModifier.size(if (isCompact) 26.dp else 30.dp)
                            )
                            Spacer(modifier = GlanceModifier.height(if (isCompact) 3.dp else 4.dp))
                            Text(
                                text = item.name,
                                maxLines = 1,
                                style = TextStyle(
                                    color = palette.textPrimary,
                                    fontSize = if (isCompact) 12.sp else 12.5.sp,
                                    fontWeight = FontWeight.Medium
                                )
                            )
                            Text(
                                text = item.compactStatusLabel(isZh),
                                maxLines = 1,
                                style = TextStyle(
                                    color = if (item.statusKind == "idle") palette.textMuted else statusTextColor(item.statusKind, palette),
                                    fontSize = 10.5.sp
                                )
                            )
                        }
                    }
                }
            }
        }
    }

    @Composable
    private fun SmallPlan2WallContent(
        items: List<WidgetDeckItem>,
        style: WidgetStyleConfig,
        palette: WidgetGlanceColors,
        isZh: Boolean
    ) {
        val topRow = items.take(2)
        val bottomRow = items.drop(2).take(2)
        val gap = if (style.isCompact) 6.dp else 8.dp

        Column(
            modifier = GlanceModifier.fillMaxSize(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(
                modifier = GlanceModifier.fillMaxWidth().defaultWeight(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                topRow.forEachIndexed { idx, item ->
                    if (idx > 0) Spacer(modifier = GlanceModifier.width(gap))
                    WallCell(
                        item = item,
                        style = style,
                        palette = palette,
                        isZh = isZh,
                        modifier = GlanceModifier.defaultWeight().fillMaxHeight()
                    )
                }
                if (topRow.size == 1) {
                    Spacer(modifier = GlanceModifier.width(gap))
                    Spacer(modifier = GlanceModifier.defaultWeight())
                }
            }
            if (bottomRow.isNotEmpty()) {
                Spacer(modifier = GlanceModifier.height(gap))
                Row(
                    modifier = GlanceModifier.fillMaxWidth().defaultWeight(),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    bottomRow.forEachIndexed { idx, item ->
                        if (idx > 0) Spacer(modifier = GlanceModifier.width(gap))
                        WallCell(
                            item = item,
                            style = style,
                            palette = palette,
                            isZh = isZh,
                            modifier = GlanceModifier.defaultWeight().fillMaxHeight()
                        )
                    }
                    if (bottomRow.size == 1) {
                        Spacer(modifier = GlanceModifier.width(gap))
                        Spacer(modifier = GlanceModifier.defaultWeight())
                    }
                }
            }
        }
    }

    @Composable
    private fun WallCell(
        item: WidgetDeckItem,
        style: WidgetStyleConfig,
        palette: WidgetGlanceColors,
        isZh: Boolean,
        modifier: GlanceModifier
    ) {
        val context = LocalContext.current
        val bmp = WidgetAvatarBitmapRenderer.render(
            shapeKey = item.avatarShape,
            colorKey = item.avatarColor,
            statusKind = item.statusKind,
            sizePx = 96,
            isDark = palette.isDark,
            ringColorArgb = palette.tileRingArgb
        )
        Column(
            modifier = modifier
                .cornerRadius(if (style.isCompact) 14.dp else 16.dp)
                .background(palette.tileBg)
                .padding(horizontal = 4.dp, vertical = if (style.isCompact) 4.dp else 6.dp)
                .clickable(actionStartActivity(buildLaunchIntent(context, item.resolvedChatUri()))),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Image(
                provider = ImageProvider(bmp),
                contentDescription = item.name,
                modifier = GlanceModifier.size(if (style.isCompact) 34.dp else 40.dp)
            )
            Spacer(modifier = GlanceModifier.height(if (style.isCompact) 3.dp else 5.dp))
            Text(
                text = item.name,
                maxLines = 1,
                style = TextStyle(
                    color = palette.textPrimary,
                    fontSize = if (style.isCompact) 12.sp else 13.sp,
                    fontWeight = FontWeight.Medium
                )
            )
            Spacer(modifier = GlanceModifier.height(1.dp))
            Text(
                text = item.compactStatusLabel(isZh),
                maxLines = 1,
                style = TextStyle(
                    color = if (item.statusKind == "idle") palette.textMuted else statusTextColor(item.statusKind, palette),
                    fontSize = 10.5.sp
                )
            )
        }
    }

    @Composable
    private fun SmallSingleHeroContent(
        hero: WidgetDeckItem,
        style: WidgetStyleConfig,
        palette: WidgetGlanceColors,
        isZh: Boolean
    ) {
        val context = LocalContext.current
        val bmp = WidgetAvatarBitmapRenderer.render(
            shapeKey = hero.avatarShape,
            colorKey = hero.avatarColor,
            statusKind = hero.statusKind,
            sizePx = 96,
            isDark = palette.isDark,
            ringColorArgb = palette.cardRingArgb
        )
        Column(
            modifier = GlanceModifier
                .fillMaxSize()
                .clickable(actionStartActivity(buildLaunchIntent(context, hero.resolvedChatUri())))
        ) {
            Row(
                modifier = GlanceModifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Image(
                    provider = ImageProvider(bmp),
                    contentDescription = hero.name,
                    modifier = GlanceModifier.size(38.dp)
                )
                Spacer(modifier = GlanceModifier.defaultWeight())
                Text(
                    text = hero.compactStatusLabel(isZh),
                    maxLines = 1,
                    style = TextStyle(
                        color = statusTextColor(hero.statusKind, palette),
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium
                    )
                )
            }
            Spacer(modifier = GlanceModifier.defaultWeight())
            Text(
                text = hero.name,
                maxLines = 1,
                style = TextStyle(
                    color = palette.textPrimary,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold
                )
            )
            if (style.showPreview) {
                Spacer(modifier = GlanceModifier.height(2.dp))
                Text(
                    text = hero.preview,
                    maxLines = if (style.isCompact) 1 else 2,
                    style = TextStyle(
                        color = palette.textSecondary,
                        fontSize = 12.sp
                    )
                )
            }
        }
    }

    @Composable
    private fun EmptyStateView(
        title: String,
        subtitle: String,
        shape: String,
        color: String,
        palette: WidgetGlanceColors,
        onClickIntent: Intent
    ) {
        val bmp = WidgetAvatarBitmapRenderer.render(
            shapeKey = shape,
            colorKey = color,
            statusKind = "idle",
            sizePx = 92,
            isDark = palette.isDark,
            ringColorArgb = palette.cardRingArgb
        )
        Column(
            modifier = GlanceModifier
                .fillMaxSize()
                .clickable(actionStartActivity(onClickIntent))
        ) {
            Image(
                provider = ImageProvider(bmp),
                contentDescription = title,
                modifier = GlanceModifier.size(36.dp)
            )
            Spacer(modifier = GlanceModifier.defaultWeight())
            Text(
                text = title,
                maxLines = 1,
                style = TextStyle(color = palette.textPrimary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            )
            Spacer(modifier = GlanceModifier.height(2.dp))
            Text(
                text = subtitle,
                maxLines = 2,
                style = TextStyle(color = palette.textSecondary, fontSize = 12.sp)
            )
        }
    }

    private fun statusTextColor(statusKind: String, palette: WidgetGlanceColors): GlanceColorProvider = when (statusKind) {
        "pending" -> palette.pending
        "running" -> palette.running
        "unread" -> palette.unread
        else -> palette.textMuted
    }
}

class RokBotSmartWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = RokBotSmartWidget()

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == ACTION_WIDGET_PINNED) {
            WidgetDeckRefreshScheduler.ensurePeriodicScheduled(context)
            RokBotSmartWidgetUpdater.requestRefresh(context)
            RokBotSmartWidgetUpdater.notifyWidgetInventoryChanged()
            val isZh = runCatching { Localize.isChinese(context) }.getOrDefault(false)
            runCatching {
                Toast.makeText(
                    context,
                    if (isZh) "已添加到桌面" else "Added to Home Screen",
                    Toast.LENGTH_SHORT
                ).show()
            }
        }
    }

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        WidgetDeckRefreshScheduler.ensurePeriodicScheduled(context)
        WidgetDeckRefreshScheduler.enqueueImmediateRefresh(context, "enabled")
        RokBotSmartWidgetUpdater.notifyWidgetInventoryChanged()
    }

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        super.onUpdate(context, appWidgetManager, appWidgetIds)
        WidgetDeckRefreshScheduler.ensurePeriodicScheduled(context)
        WidgetDeckRefreshScheduler.enqueueImmediateRefresh(context, "appwidget_update")
        RokBotSmartWidgetUpdater.notifyWidgetInventoryChanged()
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        WidgetDeckRefreshScheduler.cancelAll(context)
        RokBotSmartWidgetUpdater.notifyWidgetInventoryChanged()
    }

    companion object {
        const val ACTION_WIDGET_PINNED = "dev.rokbot.app.ACTION_SMART_WIDGET_PINNED"

        fun getPlacedWidgetCount(context: Context): Int = runCatching {
            val manager = AppWidgetManager.getInstance(context) ?: return@runCatching 0
            manager.getAppWidgetIds(ComponentName(context, RokBotSmartWidgetReceiver::class.java))?.size ?: 0
        }.getOrDefault(0)

        /**
         * Requests the default launcher to pin RokBot's smart widget directly to the Home Screen.
         * Returns `false` if the launcher does not support `requestPinAppWidget` so the caller can
         * present manual placement steps.
         */
        fun requestPinSmartWidget(context: Context): Boolean = runCatching {
            val manager = AppWidgetManager.getInstance(context) ?: return@runCatching false
            if (!manager.isRequestPinAppWidgetSupported) return@runCatching false
            val provider = ComponentName(context, RokBotSmartWidgetReceiver::class.java)
            val callbackIntent = Intent(context, RokBotSmartWidgetReceiver::class.java).apply {
                action = ACTION_WIDGET_PINNED
            }
            val successCallback = PendingIntent.getBroadcast(
                context,
                4091,
                callbackIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            manager.requestPinAppWidget(provider, null, successCallback)
        }.getOrDefault(false)
    }
}

object RokBotSmartWidgetUpdater {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val _inventoryRevision = MutableStateFlow(0)
    val inventoryRevision: StateFlow<Int> = _inventoryRevision.asStateFlow()

    fun notifyWidgetInventoryChanged() {
        _inventoryRevision.value = _inventoryRevision.value + 1
    }

    fun requestRefresh(context: Context) {
        val appCtx = context.applicationContext
        scope.launch {
            runCatching { RokBotSmartWidget().updateAll(appCtx) }
        }
    }
}
