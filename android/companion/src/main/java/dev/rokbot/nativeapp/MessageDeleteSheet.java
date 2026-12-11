package dev.rokbot.nativeapp;

import android.app.Activity;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Insets;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.WeakHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Integrates message single-delete and multi-select actions directly into the
 * native message bottom sheet, provides an in-place conversation list
 * multi-select mode with left-gutter checkboxes, and confirms destructive
 * actions via custom Sand bottom sheets ({@link RokBotSheet}).
 */
final class MessageDeleteSheet {
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private static final long POLL_INTERVAL_MS = 160L;
    private static final String TAG_SHEET_CARD = "msg_delete_sheet_card";
    private static final String TAG_INLINE_ROOT = "msg_delete_inline_root";

    private static WeakReference<Activity> sResumedActivity = new WeakReference<>(null);
    private static boolean sWatching = false;
    private static SheetAttachment sActiveSheetAttachment = null;
    private static InlineMultiSelectController sInlineMulti = null;
    private static long sSuppressAttachUntilMs = 0L;

    private static final Runnable WATCH_TICK = new Runnable() {
        @Override
        public void run() {
            if (!sWatching) return;
            Activity act = sResumedActivity.get();
            if (act != null && !act.isFinishing() && !act.isDestroyed()) {
                try {
                    tickWatch(act);
                } catch (Throwable ignored) {}
            }
            if (sWatching) {
                MAIN.postDelayed(this, POLL_INTERVAL_MS);
            }
        }
    };

    private MessageDeleteSheet() {}

    static void onReactResumed(Activity activity) {
        if (activity == null) return;
        sResumedActivity = new WeakReference<>(activity);
        if (!sWatching) {
            sWatching = true;
            MAIN.removeCallbacks(WATCH_TICK);
            MAIN.postDelayed(WATCH_TICK, 260L);
        }
    }

    static void onReactPaused(Activity activity) {
        Activity cur = sResumedActivity.get();
        if (cur == null || cur == activity) {
            sWatching = false;
            MAIN.removeCallbacks(WATCH_TICK);
            detachActiveSheetCard();
            if (sInlineMulti != null) {
                sInlineMulti.exit();
                sInlineMulti = null;
            }
        }
    }

    static boolean isMultiSelectActive() {
        return sInlineMulti != null && sInlineMulti.isAttached();
    }

    static boolean handleBackPressed(Activity activity) {
        if (sInlineMulti != null && sInlineMulti.isAttached()) {
            sInlineMulti.exit();
            sInlineMulti = null;
            return true;
        }
        return false;
    }

    /**
     * Tracks pointer gestures while inline multi-select is open. Returns true when a quick
     * tap on a chat row toggled selection (caller should dispatch ACTION_CANCEL to downstream).
     */
    static boolean shouldInterceptChatTap(Activity activity, View decor, MotionEvent ev) {
        if (sInlineMulti == null || !sInlineMulti.isAttached()) return false;
        return sInlineMulti.onTouchEvent(activity, decor, ev);
    }

    private static void tickWatch(Activity activity) {
        if (!Storage.isPaired(activity)) {
            detachActiveSheetCard();
            return;
        }
        if (sInlineMulti != null && !sInlineMulti.isAttached()) {
            sInlineMulti = null;
        }
        if (sInlineMulti != null) {
            detachActiveSheetCard();
            return;
        }
        if (SystemClock.uptimeMillis() < sSuppressAttachUntilMs) {
            detachActiveSheetCard();
            return;
        }
        MessageDeleteHelper.UpstreamSheetInfo info = MessageDeleteHelper.detectUpstreamMessageSheet(activity);
        if (info == null) {
            detachActiveSheetCard();
            return;
        }
        if (sActiveSheetAttachment != null && sActiveSheetAttachment.matches(info)) {
            sActiveSheetAttachment.syncPositions();
            return;
        }
        detachActiveSheetCard();
        sActiveSheetAttachment = attachSheetCard(activity, info);
    }

    private static void detachActiveSheetCard() {
        if (sActiveSheetAttachment != null) {
            sActiveSheetAttachment.detach();
            sActiveSheetAttachment = null;
        }
    }

    private static SheetAttachment attachSheetCard(Activity activity, MessageDeleteHelper.UpstreamSheetInfo info) {
        if (info.sheetFrame == null || info.scrollView == null || info.contentView == null) {
            return null;
        }
        View existing = info.sheetFrame.findViewWithTag(TAG_SHEET_CARD);
        if (existing != null && existing.getParent() instanceof ViewGroup) {
            ((ViewGroup) existing.getParent()).removeView(existing);
        }
        SheetAttachment att = new SheetAttachment(activity, info);
        att.attach();
        return att;
    }

    /**
     * Attaches the grouped [Multi-select | Delete] card directly inside the upstream bottom
     * sheet's ViewGroup wrapper without modifying Fabric's ReactViewGroup child list.
     */
    private static final class SheetAttachment {
        private final Activity mActivity;
        private final MessageDeleteHelper.UpstreamSheetInfo mInfo;
        private final float mDensity;
        private final UiChrome.Palette mPalette;
        private final int mOrigScrollBottomPad;
        private final List<Float> mOrigEmojiTy = new ArrayList<>();
        private final float mOrigReplyTy;
        private final float mOrigCopyTy;
        private final float mOrigReportTy;
        private LinearLayout mCard;
        private int mCardHeightPx;
        private ViewTreeObserver.OnPreDrawListener mPreDrawListener;
        private boolean mDetached = false;

        SheetAttachment(Activity activity, MessageDeleteHelper.UpstreamSheetInfo info) {
            mActivity = activity;
            mInfo = info;
            mDensity = RokBotBootstrap.resolveDensity(info.rootDecor);
            mPalette = UiChrome.palette(activity);
            mOrigScrollBottomPad = info.scrollView.getPaddingBottom();
            for (View ev : info.emojiViews) {
                mOrigEmojiTy.add(ev.getTranslationY());
            }
            mOrigReplyTy = info.replyCardView != null ? info.replyCardView.getTranslationY() : 0f;
            mOrigCopyTy = info.copyCardView != null ? info.copyCardView.getTranslationY() : 0f;
            mOrigReportTy = info.reportCardView != null ? info.reportCardView.getTranslationY() : 0f;
        }

        boolean matches(MessageDeleteHelper.UpstreamSheetInfo info) {
            return !mDetached
                    && info != null
                    && mInfo.rootDecor == info.rootDecor
                    && mInfo.sheetFrame == info.sheetFrame
                    && mCard != null
                    && mCard.getParent() == mInfo.sheetFrame;
        }

        void attach() {
            mCard = buildSheetMenuCard();
            int sideMargin = dp(16);
            int availW = mInfo.sheetFrame.getWidth() > sideMargin * 2
                    ? mInfo.sheetFrame.getWidth() - sideMargin * 2
                    : Math.max(dp(240), mActivity.getResources().getDisplayMetrics().widthPixels - sideMargin * 2);
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                    availW, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.leftMargin = sideMargin;
            lp.rightMargin = sideMargin;
            mInfo.sheetFrame.addView(mCard, lp);
            mCard.bringToFront();

            mCard.measure(
                    View.MeasureSpec.makeMeasureSpec(availW, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
            mCardHeightPx = mCard.getMeasuredHeight();
            mCard.layout(sideMargin, 0, sideMargin + availW, mCardHeightPx);

            // Gently compact excessive gaps uniformly so all emoji rows + cards + our actions fit cleanly
            for (int i = 0; i < mInfo.emojiViews.size() && i < mOrigEmojiTy.size(); i++) {
                mInfo.emojiViews.get(i).setTranslationY(mOrigEmojiTy.get(i) - dpf(16f));
            }
            if (mInfo.replyCardView != null) {
                mInfo.replyCardView.setTranslationY(mOrigReplyTy - dpf(30f));
            }
            if (mInfo.copyCardView != null) {
                mInfo.copyCardView.setTranslationY(mOrigCopyTy - dpf(39f));
            }

            int gapPx = dpf(6f);
            if (mInfo.reportCardView != null && mInfo.reportCardView != mInfo.copyCardView) {
                mInfo.reportCardView.setTranslationY(mOrigReportTy - dpf(39f) + mCardHeightPx + gapPx);
            }
            mInfo.scrollView.setPadding(
                    mInfo.scrollView.getPaddingLeft(),
                    mInfo.scrollView.getPaddingTop(),
                    mInfo.scrollView.getPaddingRight(),
                    mOrigScrollBottomPad + mCardHeightPx + dpf(28f));

            syncPositions();

            mPreDrawListener = () -> {
                if (!mDetached) syncPositions();
                return true;
            };
            mInfo.sheetFrame.getViewTreeObserver().addOnPreDrawListener(mPreDrawListener);
            mInfo.sheetFrame.post(this::syncPositions);
        }

        void syncPositions() {
            if (mDetached || mCard == null || mCard.getParent() != mInfo.sheetFrame) return;
            View anchor = mInfo.copyCardView != null
                    ? mInfo.copyCardView
                    : (mInfo.replyCardView != null ? mInfo.replyCardView : mInfo.contentView);
            if (anchor == null) return;

            int anchorLeft = anchor != mInfo.contentView && anchor.getWidth() > dp(120) ? anchor.getLeft() : dp(16);
            int anchorW = anchor != mInfo.contentView && anchor.getWidth() > dp(120)
                    ? anchor.getWidth()
                    : Math.max(dp(240), mInfo.sheetFrame.getWidth() - dp(32));

            // Compose AndroidViewHolder often skips FrameLayout child re-layout when views are added post-mount;
            // explicitly enforce exact measure & layout so the injected card always has real clickable bounds.
            if (mCard.getWidth() != anchorW || mCard.getMeasuredHeight() != mCardHeightPx
                    || mCard.getLeft() != anchorLeft) {
                FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) mCard.getLayoutParams();
                if (lp != null) {
                    lp.width = anchorW;
                    lp.leftMargin = anchorLeft;
                    lp.rightMargin = 0;
                    mCard.setLayoutParams(lp);
                }
                mCard.measure(
                        View.MeasureSpec.makeMeasureSpec(anchorW, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
                mCardHeightPx = mCard.getMeasuredHeight();
                mCard.layout(anchorLeft, 0, anchorLeft + anchorW, mCardHeightPx);
            }

            int bottomInContent = anchor == mInfo.contentView
                    ? mInfo.contentView.getHeight()
                    : anchor.getBottom() + Math.round(anchor.getTranslationY());
            float targetY = mInfo.contentView.getTop() + bottomInContent + dpf(6f) - mInfo.scrollView.getScrollY();
            if (Math.abs(mCard.getTranslationY() - targetY) >= 0.5f) {
                mCard.setTranslationY(targetY);
            }
        }

        void detach() {
            if (mDetached) return;
            mDetached = true;
            try {
                if (mPreDrawListener != null && mInfo.sheetFrame != null) {
                    mInfo.sheetFrame.getViewTreeObserver().removeOnPreDrawListener(mPreDrawListener);
                }
            } catch (Throwable ignored) {}
            mPreDrawListener = null;
            try {
                for (int i = 0; i < mInfo.emojiViews.size() && i < mOrigEmojiTy.size(); i++) {
                    mInfo.emojiViews.get(i).setTranslationY(mOrigEmojiTy.get(i));
                }
                if (mInfo.replyCardView != null) mInfo.replyCardView.setTranslationY(mOrigReplyTy);
                if (mInfo.copyCardView != null) mInfo.copyCardView.setTranslationY(mOrigCopyTy);
                if (mInfo.reportCardView != null) mInfo.reportCardView.setTranslationY(mOrigReportTy);
                if (mInfo.scrollView != null) {
                    mInfo.scrollView.setPadding(
                            mInfo.scrollView.getPaddingLeft(),
                            mInfo.scrollView.getPaddingTop(),
                            mInfo.scrollView.getPaddingRight(),
                            mOrigScrollBottomPad);
                }
                if (mCard != null && mCard.getParent() instanceof ViewGroup) {
                    ((ViewGroup) mCard.getParent()).removeView(mCard);
                }
            } catch (Throwable ignored) {}
            mCard = null;
        }

        private LinearLayout buildSheetMenuCard() {
            int cardColor = mInfo.cardBgColor != 0
                    ? mInfo.cardBgColor
                    : (mPalette.dark ? 0xFF26262A : 0xFFF4F4F6);

            LinearLayout card = new LinearLayout(mActivity);
            card.setTag(TAG_SHEET_CARD);
            card.setContentDescription(TAG_SHEET_CARD);
            card.setOrientation(LinearLayout.VERTICAL);
            GradientDrawable bg = new GradientDrawable();
            bg.setColor(cardColor);
            bg.setCornerRadius(dp(16));
            card.setBackground(bg);

            // Row 1: Multi-select
            LinearLayout multiRow = makeCardRow(
                    "msg_delete_multi",
                    GlyphDrawable.MULTI,
                    Localize.t(mActivity, "多选", "Select"),
                    mPalette.textPrimary,
                    () -> onSelectMultiClicked());
            card.addView(multiRow);

            // Hairline divider inset matching sibling Reply/Copy cards
            View divider = new View(mActivity);
            divider.setBackgroundColor(mPalette.dark ? 0x1FFFFFFF : 0x14000000);
            LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, Math.round(0.75f * mDensity)));
            dlp.leftMargin = dpf(52.2f);
            divider.setLayoutParams(dlp);
            card.addView(divider);

            // Row 2: Single delete (danger)
            LinearLayout deleteRow = makeCardRow(
                    "msg_delete_single",
                    GlyphDrawable.TRASH,
                    Localize.t(mActivity, "删除", "Delete"),
                    mPalette.danger,
                    () -> onDeleteSingleClicked());
            card.addView(deleteRow);

            return card;
        }

        private LinearLayout makeCardRow(String contentDesc, int glyphKind, String label, int tint, Runnable onClick) {
            LinearLayout row = new LinearLayout(mActivity);
            row.setContentDescription(contentDesc);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setMinimumHeight(dpf(38f));
            row.setPadding(dpf(20.6f), dpf(7f), dpf(20.6f), dpf(7f));
            row.setClickable(true);
            row.setFocusable(true);
            row.setOnTouchListener((v, ev) -> {
                if (ev.getActionMasked() == MotionEvent.ACTION_DOWN) v.setAlpha(0.55f);
                else if (ev.getActionMasked() == MotionEvent.ACTION_UP || ev.getActionMasked() == MotionEvent.ACTION_CANCEL) v.setAlpha(1f);
                return false;
            });
            row.setOnClickListener(v -> onClick.run());

            ImageView icon = new ImageView(mActivity);
            int iconSize = dpf(18.3f);
            LinearLayout.LayoutParams ilp = new LinearLayout.LayoutParams(iconSize, iconSize);
            ilp.rightMargin = dpf(13f);
            icon.setLayoutParams(ilp);
            icon.setImageDrawable(new GlyphDrawable(glyphKind, tint, iconSize, Math.max(3, Math.round(1.9f * mDensity))));
            row.addView(icon);

            TextView tv = new TextView(mActivity);
            tv.setText(label);
            tv.setTextColor(tint);
            tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f);
            tv.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.NORMAL));
            tv.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            row.addView(tv);

            return row;
        }

        private void onDeleteSingleClicked() {
            final String agentId = MessageDeleteHelper.activeAgentId();
            final String capturedText = MessageDeleteHelper.lastTouchedText();
            final MessageDeleteHelper.UpstreamSheetInfo sheetInfo = mInfo;
            sSuppressAttachUntilMs = SystemClock.uptimeMillis() + 750L;
            detachActiveSheetCard();
            if (agentId.isEmpty()) {
                dismissUpstreamSheetThen(mActivity, sheetInfo, () ->
                        Toast.makeText(mActivity, Localize.t(mActivity, "当前对话未就绪", "Chat is not ready yet"), Toast.LENGTH_SHORT).show());
                return;
            }
            dismissUpstreamSheetThen(mActivity, sheetInfo, () ->
                    loadMessages(mActivity, agentId, (entries, err) -> {
                        if (entries == null || entries.isEmpty()) {
                            Toast.makeText(mActivity,
                                    err != null && !err.isEmpty() ? err : Localize.t(mActivity, "没有可删除的消息", "No messages to delete"),
                                    Toast.LENGTH_SHORT).show();
                            return;
                        }
                        MessageDeleteHelper.MessageEntry matched = MessageDeleteHelper.matchMessageEntry(entries, capturedText);
                        if (matched != null) {
                            confirmSingleDelete(mActivity, agentId, matched);
                        } else {
                            enterInlineMultiSelect(mActivity, agentId, entries, capturedText);
                        }
                    }));
        }

        private void onSelectMultiClicked() {
            final String agentId = MessageDeleteHelper.activeAgentId();
            final String capturedText = MessageDeleteHelper.lastTouchedText();
            final MessageDeleteHelper.UpstreamSheetInfo sheetInfo = mInfo;
            sSuppressAttachUntilMs = SystemClock.uptimeMillis() + 750L;
            detachActiveSheetCard();
            if (agentId.isEmpty()) {
                dismissUpstreamSheetThen(mActivity, sheetInfo, () ->
                        Toast.makeText(mActivity, Localize.t(mActivity, "当前对话未就绪", "Chat is not ready yet"), Toast.LENGTH_SHORT).show());
                return;
            }
            dismissUpstreamSheetThen(mActivity, sheetInfo, () ->
                    loadMessages(mActivity, agentId, (entries, err) -> {
                        if (entries == null || entries.isEmpty()) {
                            Toast.makeText(mActivity,
                                    err != null && !err.isEmpty() ? err : Localize.t(mActivity, "没有可删除的消息", "No messages to delete"),
                                    Toast.LENGTH_SHORT).show();
                            return;
                        }
                        enterInlineMultiSelect(mActivity, agentId, entries, capturedText);
                    }));
        }

        private int dp(int v) {
            return Math.max(1, Math.round(v * mDensity));
        }

        private int dpf(float v) {
            return Math.max(1, Math.round(v * mDensity));
        }
    }

    private interface MessagesCallback {
        void onResult(List<MessageDeleteHelper.MessageEntry> entries, String errMsg);
    }

    private static void loadMessages(Activity activity, String agentId, MessagesCallback cb) {
        final Context appCtx = activity.getApplicationContext();
        IO.execute(() -> {
            List<MessageDeleteHelper.MessageEntry> entries = null;
            String errMsg = null;
            try {
                JSONArray arr = HostApiClient.listMessages(appCtx, agentId, 160);
                entries = MessageDeleteHelper.parseMessages(arr);
            } catch (Throwable t) {
                errMsg = t.getMessage();
            }
            final List<MessageDeleteHelper.MessageEntry> finalEntries = entries;
            final String finalErr = errMsg;
            MAIN.post(() -> {
                if (activity.isFinishing() || activity.isDestroyed()) return;
                cb.onResult(finalEntries, finalErr);
            });
        });
    }

    private static void confirmSingleDelete(Activity activity, String agentId, MessageDeleteHelper.MessageEntry entry) {
        String preview = entry.text;
        if (preview.length() > 140) preview = preview.substring(0, 139) + "…";
        String body = preview.isEmpty()
                ? Localize.t(activity, "删除后将无法恢复。", "Deleted messages cannot be recovered.")
                : "“" + preview + "”\n\n" + Localize.t(activity, "删除后将无法恢复。", "Deleted messages cannot be recovered.");
        RokBotSheet.showConfirm(
                activity,
                Localize.t(activity, "删除这条消息？", "Delete this message?"),
                body,
                Localize.t(activity, "删除", "Delete"),
                true,
                () -> executeDeleteIds(activity, agentId, Collections.singletonList(entry.id), null));
    }

    private interface DeleteDoneCallback {
        void onDone(boolean ok, int deletedCount, String errMsg);
    }

    private static void executeDeleteIds(Activity activity, String agentId, List<String> ids, DeleteDoneCallback cb) {
        if (ids == null || ids.isEmpty()) return;
        final Context appCtx = activity.getApplicationContext();
        IO.execute(() -> {
            boolean ok = false;
            int deletedCount = ids.size();
            String errMsg = null;
            try {
                JSONObject res = HostApiClient.deleteMessages(appCtx, agentId, ids);
                if (res != null && res.has("deletedIds")) {
                    JSONArray arr = res.optJSONArray("deletedIds");
                    if (arr != null) deletedCount = arr.length();
                }
                ok = true;
            } catch (Throwable t) {
                errMsg = t.getMessage();
            }
            final boolean finalOk = ok;
            final int finalCount = deletedCount;
            final String finalErr = errMsg;
            MAIN.post(() -> {
                if (activity.isFinishing() || activity.isDestroyed()) return;
                if (finalOk) {
                    MessageDeleteHelper.clearLastTouchedText();
                    Toast.makeText(activity,
                            finalCount == 1
                                    ? Localize.t(activity, "已删除消息", "Message deleted")
                                    : Localize.t(activity, "已删除 " + finalCount + " 条消息", "Deleted " + finalCount + " messages"),
                            Toast.LENGTH_SHORT).show();
                } else {
                    Toast.makeText(activity,
                            finalErr != null && !finalErr.isEmpty()
                                    ? finalErr
                                    : Localize.t(activity, "删除失败，请稍后重试", "Could not delete. Try again."),
                            Toast.LENGTH_SHORT).show();
                }
                if (cb != null) cb.onDone(finalOk, finalCount, finalErr);
            });
        });
    }

    private static void enterInlineMultiSelect(Activity activity, String agentId,
                                               List<MessageDeleteHelper.MessageEntry> entries,
                                               String preselectText) {
        if (sInlineMulti != null) {
            sInlineMulti.exit();
            sInlineMulti = null;
        }
        InlineMultiSelectController ctrl = new InlineMultiSelectController(activity, agentId, entries, preselectText);
        if (ctrl.enter()) {
            sInlineMulti = ctrl;
        } else {
            Toast.makeText(activity, Localize.t(activity, "请先打开对话页面", "Open a conversation first"), Toast.LENGTH_SHORT).show();
        }
    }

    private static void dismissUpstreamSheetThen(Activity activity,
                                                 MessageDeleteHelper.UpstreamSheetInfo info,
                                                 Runnable next) {
        if (info != null && info.rootDecor != null) {
            try {
                int scrimH = info.closeScrimView != null && info.closeScrimView.getHeight() > 40
                        ? info.closeScrimView.getHeight()
                        : Math.max(80, info.sheetTopPx);
                float tapX = Math.max(40f, info.rootDecor.getWidth() * 0.5f);
                float tapY = Math.max(24f, Math.min(scrimH * 0.5f, 240f));
                long downTime = SystemClock.uptimeMillis();
                MotionEvent down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, tapX, tapY, 0);
                MotionEvent up = MotionEvent.obtain(downTime, downTime + 20L, MotionEvent.ACTION_UP, tapX, tapY, 0);
                info.rootDecor.dispatchTouchEvent(down);
                info.rootDecor.dispatchTouchEvent(up);
                down.recycle();
                up.recycle();
            } catch (Throwable ignored) {}
        }
        MAIN.postDelayed(() -> {
            if (activity == null || activity.isFinishing() || activity.isDestroyed()) return;
            if (MessageDeleteHelper.detectUpstreamMessageSheet(activity) != null
                    && info != null && info.rootDecor != null && info.rootDecor.isAttachedToWindow()) {
                try {
                    long now = SystemClock.uptimeMillis();
                    info.rootDecor.dispatchKeyEvent(new KeyEvent(now, now, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_BACK, 0));
                    info.rootDecor.dispatchKeyEvent(new KeyEvent(now, now + 10L, KeyEvent.ACTION_UP, KeyEvent.KEYCODE_BACK, 0));
                } catch (Throwable ignored) {}
                MAIN.postDelayed(() -> {
                    if (!activity.isFinishing() && !activity.isDestroyed()) {
                        next.run();
                    }
                }, 180L);
                return;
            }
            next.run();
        }, 200L);
    }

    /**
     * In-place inline multi-select overlay rendered directly on the live conversation screen:
     * shifts left-aligned message bubbles cleanly rightward, draws circular left-gutter
     * checkboxes synced with the chat ScrollView, toggles rows via quick taps without blocking
     * scrolling, and presents a native Sand bottom bar.
     */
    private static final class InlineMultiSelectController {
        private final Activity mActivity;
        private final String mAgentId;
        private final List<MessageDeleteHelper.MessageEntry> mEntries;
        private final Set<String> mSelected = new LinkedHashSet<>();
        private final UiChrome.Palette mPalette;
        private final float mDensity;
        private final float mShiftPx;
        private final Map<View, Float> mOrigTx = new WeakHashMap<>();
        private final Map<View, Float> mSignedShiftPx = new WeakHashMap<>();
        private final Map<View, Boolean> mCurrentlyShifted = new WeakHashMap<>();
        private final List<VisibleRowSlot> mVisibleSlots = new ArrayList<>();

        private ViewGroup mDecor;
        private ScrollView mChatScroll;
        private FrameLayout mInlineRoot;
        private CheckboxCanvasView mCanvasView;
        private FrameLayout mA11yOverlayLayer;
        private LinearLayout mBottomBar;
        private TextView mSelectAllBtn;
        private TextView mCountLabel;
        private TextView mDeleteBtn;
        private ViewTreeObserver.OnPreDrawListener mPreDrawListener;
        private boolean mAttached = false;
        private boolean mBusy = false;
        private String mLastSlotSignature = "";

        private float mDownX;
        private float mDownY;
        private long mDownAt;
        private boolean mTrackingTap = false;

        private static final class VisibleRowSlot {
            final Rect screenRect;
            final String entryId;
            final int checkboxCx;
            final int checkboxCy;
            final int checkboxRadius;

            VisibleRowSlot(Rect screenRect, String entryId, int checkboxCx, int checkboxCy, int checkboxRadius) {
                this.screenRect = screenRect;
                this.entryId = entryId;
                this.checkboxCx = checkboxCx;
                this.checkboxCy = checkboxCy;
                this.checkboxRadius = checkboxRadius;
            }
        }

        InlineMultiSelectController(Activity activity, String agentId,
                                    List<MessageDeleteHelper.MessageEntry> entries,
                                    String preselectText) {
            mActivity = activity;
            mAgentId = agentId != null ? agentId : "";
            mEntries = entries != null ? new ArrayList<>(entries) : new ArrayList<>();
            mPalette = UiChrome.palette(activity);
            mDensity = activity.getResources().getDisplayMetrics().density;
            mShiftPx = 38f * mDensity;

            MessageDeleteHelper.MessageEntry initial = MessageDeleteHelper.matchMessageEntry(mEntries, preselectText);
            if (initial == null && preselectText != null && !preselectText.trim().isEmpty()) {
                String norm = MessageDeleteHelper.normalizeText(preselectText);
                for (int i = mEntries.size() - 1; i >= 0; i--) {
                    String en = MessageDeleteHelper.normalizeText(mEntries.get(i).text);
                    if (en.equals(norm) || (!en.isEmpty() && norm.contains(en))) {
                        initial = mEntries.get(i);
                        break;
                    }
                }
            }
            if (initial != null && !initial.id.isEmpty()) {
                mSelected.add(initial.id);
            }
        }

        boolean isAttached() {
            return mAttached && mInlineRoot != null && mInlineRoot.isAttachedToWindow();
        }

        boolean enter() {
            View rawDecor = mActivity.getWindow() != null ? mActivity.getWindow().getDecorView() : null;
            if (!(rawDecor instanceof ViewGroup)) return false;
            mDecor = (ViewGroup) rawDecor;
            mChatScroll = MessageDeleteHelper.findChatScrollView(mActivity, mDecor);
            if (mChatScroll == null) return false;

            View old = mDecor.findViewWithTag(TAG_INLINE_ROOT);
            if (old != null && old.getParent() instanceof ViewGroup) {
                ((ViewGroup) old.getParent()).removeView(old);
            }

            mInlineRoot = new FrameLayout(mActivity);
            mInlineRoot.setTag(TAG_INLINE_ROOT);
            mInlineRoot.setContentDescription(TAG_INLINE_ROOT);
            mInlineRoot.setClickable(false);
            mInlineRoot.setFocusable(false);

            mCanvasView = new CheckboxCanvasView(mActivity);
            mCanvasView.setContentDescription("msg_delete_inline_checkboxes");
            mCanvasView.setClickable(false);
            mCanvasView.setFocusable(false);
            mInlineRoot.addView(mCanvasView, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

            mA11yOverlayLayer = new FrameLayout(mActivity);
            mA11yOverlayLayer.setClickable(false);
            mA11yOverlayLayer.setFocusable(false);
            mInlineRoot.addView(mA11yOverlayLayer, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

            buildBottomBar();
            FrameLayout.LayoutParams blp = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            blp.gravity = Gravity.BOTTOM;
            mInlineRoot.addView(mBottomBar, blp);

            applyBottomInsets();

            mDecor.addView(mInlineRoot, new ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            mAttached = true;

            mPreDrawListener = () -> {
                if (mAttached) syncChatRows();
                return true;
            };
            mDecor.getViewTreeObserver().addOnPreDrawListener(mPreDrawListener);

            updateBottomBarState();
            mInlineRoot.post(this::syncChatRows);
            return true;
        }

        void exit() {
            if (!mAttached) return;
            mAttached = false;
            try {
                if (mPreDrawListener != null && mDecor != null) {
                    mDecor.getViewTreeObserver().removeOnPreDrawListener(mPreDrawListener);
                }
            } catch (Throwable ignored) {}
            mPreDrawListener = null;

            for (Map.Entry<View, Float> e : mOrigTx.entrySet()) {
                View v = e.getKey();
                Float orig = e.getValue();
                if (v != null && orig != null) {
                    try {
                        v.setTranslationX(orig);
                    } catch (Throwable ignored) {}
                }
            }
            mOrigTx.clear();
            mSignedShiftPx.clear();
            mCurrentlyShifted.clear();
            mVisibleSlots.clear();

            try {
                if (mInlineRoot != null && mInlineRoot.getParent() instanceof ViewGroup) {
                    ((ViewGroup) mInlineRoot.getParent()).removeView(mInlineRoot);
                }
            } catch (Throwable ignored) {}
            mInlineRoot = null;
            mCanvasView = null;
            mA11yOverlayLayer = null;
            mBottomBar = null;
        }

        private void buildBottomBar() {
            mBottomBar = new LinearLayout(mActivity);
            mBottomBar.setContentDescription("msg_delete_inline_bar");
            mBottomBar.setOrientation(LinearLayout.VERTICAL);
            mBottomBar.setBackgroundColor(mPalette.dark ? 0xFF1A1A1E : 0xFFFFFFFF);
            mBottomBar.setClickable(true);
            mBottomBar.setFocusable(true);
            if (Build.VERSION.SDK_INT >= 21) {
                mBottomBar.setElevation(dp(10));
            }

            View border = new View(mActivity);
            border.setBackgroundColor(mPalette.border);
            mBottomBar.addView(border, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, Math.round(0.75f * mDensity))));

            LinearLayout row = new LinearLayout(mActivity);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setMinimumHeight(dp(74));
            row.setPadding(dp(14), dp(16), dp(14), dp(14));

            TextView cancelBtn = new TextView(mActivity);
            cancelBtn.setContentDescription("msg_delete_cancel_multi");
            cancelBtn.setText(Localize.t(mActivity, "取消", "Cancel"));
            cancelBtn.setTextColor(mPalette.textPrimary);
            cancelBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            cancelBtn.setTypeface(Typeface.DEFAULT_BOLD);
            cancelBtn.setPadding(dp(14), dp(8), dp(14), dp(8));
            cancelBtn.setBackground(UiChrome.roundRect(mPalette.bgSurface2, dp(999), 0, 0));
            cancelBtn.setOnClickListener(v -> {
                if (!mBusy) {
                    exit();
                    sInlineMulti = null;
                }
            });
            row.addView(cancelBtn);

            mSelectAllBtn = new TextView(mActivity);
            mSelectAllBtn.setContentDescription("msg_delete_select_all");
            mSelectAllBtn.setTextColor(mPalette.blueAccent);
            mSelectAllBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            mSelectAllBtn.setTypeface(Typeface.DEFAULT_BOLD);
            mSelectAllBtn.setPadding(dp(12), dp(8), dp(10), dp(8));
            mSelectAllBtn.setOnClickListener(v -> toggleSelectAll());
            LinearLayout.LayoutParams salp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            salp.leftMargin = dp(4);
            row.addView(mSelectAllBtn, salp);

            mCountLabel = new TextView(mActivity);
            mCountLabel.setContentDescription("msg_delete_selected_count");
            mCountLabel.setTextColor(mPalette.textSecondary);
            mCountLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
            mCountLabel.setGravity(Gravity.CENTER);
            mCountLabel.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            row.addView(mCountLabel);

            mDeleteBtn = new TextView(mActivity);
            mDeleteBtn.setContentDescription("msg_delete_confirm_multi");
            mDeleteBtn.setTextColor(Color.WHITE);
            mDeleteBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            mDeleteBtn.setTypeface(Typeface.DEFAULT_BOLD);
            mDeleteBtn.setGravity(Gravity.CENTER);
            mDeleteBtn.setPadding(dp(16), dp(9), dp(16), dp(9));
            mDeleteBtn.setBackground(UiChrome.roundRect(mPalette.danger, dp(999), 0, 0));
            mDeleteBtn.setOnClickListener(v -> onConfirmBatchDelete());
            row.addView(mDeleteBtn);

            mBottomBar.addView(row);
        }

        private void applyBottomInsets() {
            if (Build.VERSION.SDK_INT >= 30) {
                mInlineRoot.setOnApplyWindowInsetsListener((v, insets) -> {
                    Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                    mBottomBar.setPadding(bars.left, 0, bars.right, Math.max(dp(18), bars.bottom));
                    return WindowInsets.CONSUMED;
                });
                mInlineRoot.requestApplyInsets();
            } else {
                int resId = mActivity.getResources().getIdentifier("navigation_bar_height", "dimen", "android");
                int navH = resId > 0 ? mActivity.getResources().getDimensionPixelSize(resId) : 0;
                mBottomBar.setPadding(0, 0, 0, Math.max(dp(18), navH));
            }
        }

        private void syncChatRows() {
            if (!isAttached()) return;
            if (mChatScroll == null || !mChatScroll.isAttachedToWindow()) {
                mChatScroll = MessageDeleteHelper.findChatScrollView(mActivity, mDecor);
                if (mChatScroll == null) return;
            }
            int barTopPx = mDecor.getHeight();
            if (mBottomBar != null && mBottomBar.getHeight() > 0) {
                int[] loc = new int[2];
                mBottomBar.getLocationOnScreen(loc);
                if (loc[1] > 0) barTopPx = loc[1];
            } else {
                barTopPx -= dp(76);
            }

            List<MessageDeleteHelper.ChatRowHit> rows =
                    MessageDeleteHelper.collectVisibleChatRows(mChatScroll, barTopPx, mDensity);
            List<MessageDeleteHelper.MessageEntry> resolved =
                    MessageDeleteHelper.resolveEntriesForVisibleRows(mEntries, rows);

            int cbCx = dp(22);
            int cbR = dp(10.5f);
            List<VisibleRowSlot> nextSlots = new ArrayList<>();
            StringBuilder sig = new StringBuilder();
            for (int i = 0; i < rows.size(); i++) {
                MessageDeleteHelper.ChatRowHit hit = rows.get(i);
                MessageDeleteHelper.MessageEntry entry = resolved.get(i);
                View v = hit.rowView;

                Float orig = mOrigTx.get(v);
                Float signedShift = mSignedShiftPx.get(v);
                if (orig == null || signedShift == null) {
                    orig = v.getTranslationX();
                    Rect baseR = MessageDeleteHelper.getTransformedScreenRect(v);
                    v.setTranslationX(orig + mShiftPx);
                    Rect probeR = MessageDeleteHelper.getTransformedScreenRect(v);
                    v.setTranslationX(orig);
                    signedShift = (baseR != null && probeR != null && probeR.left < baseR.left)
                            ? -mShiftPx
                            : mShiftPx;
                    mOrigTx.put(v, orig);
                    mSignedShiftPx.put(v, signedShift);
                }
                boolean wasShifted = Boolean.TRUE.equals(mCurrentlyShifted.get(v));
                int unshiftedLeft = hit.bubbleRect.left - (wasShifted ? Math.round(mShiftPx) : 0);
                boolean shouldShiftLeft = unshiftedLeft < dp(48);
                float desiredTx = shouldShiftLeft ? (orig + signedShift) : orig;
                if (Math.abs(v.getTranslationX() - desiredTx) > 0.5f) {
                    v.setTranslationX(desiredTx);
                }
                mCurrentlyShifted.put(v, shouldShiftLeft);

                if (entry == null || entry.id.isEmpty()) continue;
                Rect targetRect = hit.bubbleRect;
                int clampedTop = Math.max(targetRect.top + dp(18), Math.min(targetRect.bottom - dp(18), targetRect.top + dp(24)));
                int cy = targetRect.height() <= dp(64) ? targetRect.centerY() : clampedTop;
                if (cy <= dp(54) || cy >= barTopPx - dp(12)) continue;
                nextSlots.add(new VisibleRowSlot(targetRect, entry.id, cbCx, cy, cbR));
                sig.append(entry.id).append('@').append(cy / 4)
                        .append(':').append(mSelected.contains(entry.id) ? '1' : '0').append(';');
            }

            mVisibleSlots.clear();
            mVisibleSlots.addAll(nextSlots);
            if (mCanvasView != null) {
                mCanvasView.invalidate();
            }

            String newSig = sig.toString();
            if (!newSig.equals(mLastSlotSignature)) {
                mLastSlotSignature = newSig;
                mInlineRoot.post(this::rebuildA11yMarkers);
            }
        }

        private void rebuildA11yMarkers() {
            if (!isAttached() || mA11yOverlayLayer == null) return;
            mA11yOverlayLayer.removeAllViews();
            int size = dp(24);
            for (VisibleRowSlot slot : mVisibleSlots) {
                View marker = new View(mActivity);
                marker.setContentDescription("msg_delete_cb_" + slot.entryId + ":"
                        + (mSelected.contains(slot.entryId) ? "checked" : "unchecked"));
                marker.setClickable(false);
                marker.setFocusable(false);
                marker.setEnabled(false);
                FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(size, size);
                lp.leftMargin = Math.max(0, slot.checkboxCx - size / 2);
                lp.topMargin = Math.max(0, slot.checkboxCy - size / 2);
                mA11yOverlayLayer.addView(marker, lp);
            }
        }

        boolean onTouchEvent(Activity activity, View decor, MotionEvent ev) {
            if (!isAttached() || mBusy) return false;
            int action = ev.getActionMasked();
            float rawX = ev.getRawX();
            float rawY = ev.getRawY();

            if (mBottomBar != null && mBottomBar.getHeight() > 0) {
                int[] loc = new int[2];
                mBottomBar.getLocationOnScreen(loc);
                if (rawY >= loc[1]) {
                    if (action == MotionEvent.ACTION_DOWN) mTrackingTap = false;
                    return false;
                }
            }

            if (action == MotionEvent.ACTION_DOWN) {
                mDownX = rawX;
                mDownY = rawY;
                mDownAt = SystemClock.uptimeMillis();
                mTrackingTap = true;
                return false;
            }
            if (action == MotionEvent.ACTION_MOVE && mTrackingTap) {
                float slop = ViewConfiguration.get(activity).getScaledTouchSlop() * 1.4f;
                if (Math.hypot(rawX - mDownX, rawY - mDownY) > slop) {
                    mTrackingTap = false;
                }
                return false;
            }
            if (action == MotionEvent.ACTION_CANCEL) {
                mTrackingTap = false;
                return false;
            }
            if (action == MotionEvent.ACTION_UP && mTrackingTap) {
                mTrackingTap = false;
                long dt = SystemClock.uptimeMillis() - mDownAt;
                float slop = ViewConfiguration.get(activity).getScaledTouchSlop() * 1.5f;
                if (dt > 500L || Math.hypot(rawX - mDownX, rawY - mDownY) > slop) {
                    return false;
                }
                syncChatRows();
                VisibleRowSlot hit = findTappedSlot(rawY);
                if (hit != null) {
                    if (mSelected.contains(hit.entryId)) mSelected.remove(hit.entryId);
                    else mSelected.add(hit.entryId);
                    updateBottomBarState();
                    if (mCanvasView != null) mCanvasView.invalidate();
                    mLastSlotSignature = "";
                    mInlineRoot.post(this::rebuildA11yMarkers);
                    return true;
                }
            }
            return false;
        }

        private VisibleRowSlot findTappedSlot(float rawY) {
            for (VisibleRowSlot slot : mVisibleSlots) {
                if (rawY >= slot.screenRect.top - dp(4) && rawY <= slot.screenRect.bottom + dp(4)) {
                    return slot;
                }
            }
            VisibleRowSlot nearest = null;
            float bestDist = dp(28);
            for (VisibleRowSlot slot : mVisibleSlots) {
                float d = Math.abs(rawY - slot.checkboxCy);
                if (d < bestDist) {
                    bestDist = d;
                    nearest = slot;
                }
            }
            return nearest;
        }

        private void toggleSelectAll() {
            if (mBusy || mEntries.isEmpty()) return;
            boolean allSelected = true;
            for (MessageDeleteHelper.MessageEntry m : mEntries) {
                if (!m.id.isEmpty() && !mSelected.contains(m.id)) {
                    allSelected = false;
                    break;
                }
            }
            if (allSelected) {
                mSelected.clear();
            } else {
                for (MessageDeleteHelper.MessageEntry m : mEntries) {
                    if (!m.id.isEmpty()) mSelected.add(m.id);
                }
            }
            updateBottomBarState();
            if (mCanvasView != null) mCanvasView.invalidate();
            mLastSlotSignature = "";
            mInlineRoot.post(this::rebuildA11yMarkers);
        }

        private void updateBottomBarState() {
            if (mBottomBar == null) return;
            int n = mSelected.size();
            mCountLabel.setText(Localize.t(mActivity, "已选 " + n + " 条", n + " selected"));
            mDeleteBtn.setText(n > 0
                    ? Localize.t(mActivity, "删除 (" + n + ")", "Delete (" + n + ")")
                    : Localize.t(mActivity, "删除", "Delete"));
            mDeleteBtn.setEnabled(n > 0 && !mBusy);
            mDeleteBtn.setAlpha(n > 0 && !mBusy ? 1f : 0.42f);

            boolean allSelected = !mEntries.isEmpty();
            for (MessageDeleteHelper.MessageEntry m : mEntries) {
                if (!m.id.isEmpty() && !mSelected.contains(m.id)) {
                    allSelected = false;
                    break;
                }
            }
            mSelectAllBtn.setText(allSelected
                    ? Localize.t(mActivity, "取消全选", "Deselect all")
                    : Localize.t(mActivity, "全选", "Select all"));
        }

        private void onConfirmBatchDelete() {
            if (mBusy || mSelected.isEmpty()) return;
            final List<String> ids = new ArrayList<>(mSelected);
            int n = ids.size();
            String title = n == 1
                    ? Localize.t(mActivity, "删除已选消息？", "Delete selected message?")
                    : Localize.t(mActivity, "删除已选的 " + n + " 条消息？", "Delete " + n + " messages?");
            String body = Localize.t(mActivity,
                    "所选消息将被永久删除，此操作无法撤销。",
                    "Selected messages will be permanently deleted. This cannot be undone.");
            RokBotSheet.showConfirm(
                    mActivity,
                    title,
                    body,
                    Localize.t(mActivity, "删除", "Delete"),
                    true,
                    () -> {
                        if (!isAttached()) return;
                        mBusy = true;
                        mDeleteBtn.setEnabled(false);
                        mDeleteBtn.setAlpha(0.6f);
                        mDeleteBtn.setText(Localize.t(mActivity, "正在删除…", "Deleting…"));
                        executeDeleteIds(mActivity, mAgentId, ids, (ok, deletedCount, err) -> {
                            mBusy = false;
                            if (ok) {
                                exit();
                                sInlineMulti = null;
                            } else {
                                updateBottomBarState();
                            }
                        });
                    });
        }

        private int dp(float v) {
            return Math.max(1, Math.round(v * mDensity));
        }

        private final class CheckboxCanvasView extends View {
            private final Paint mPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            private final Path mCheckPath = new Path();

            CheckboxCanvasView(Context context) {
                super(context);
            }

            @Override
            protected void onDraw(Canvas canvas) {
                super.onDraw(canvas);
                if (!mAttached) return;
                for (VisibleRowSlot slot : mVisibleSlots) {
                    boolean checked = mSelected.contains(slot.entryId);
                    float cx = slot.checkboxCx;
                    float cy = slot.checkboxCy;
                    float r = slot.checkboxRadius;
                    if (checked) {
                        mPaint.setStyle(Paint.Style.FILL);
                        mPaint.setColor(mPalette.danger);
                        canvas.drawCircle(cx, cy, r, mPaint);

                        mPaint.setStyle(Paint.Style.STROKE);
                        mPaint.setStrokeWidth(Math.max(2f, r * 0.22f));
                        mPaint.setStrokeCap(Paint.Cap.ROUND);
                        mPaint.setStrokeJoin(Paint.Join.ROUND);
                        mPaint.setColor(Color.WHITE);
                        mCheckPath.reset();
                        mCheckPath.moveTo(cx - r * 0.42f, cy + r * 0.03f);
                        mCheckPath.lineTo(cx - r * 0.1f, cy + r * 0.34f);
                        mCheckPath.lineTo(cx + r * 0.44f, cy - r * 0.3f);
                        canvas.drawPath(mCheckPath, mPaint);
                    } else {
                        mPaint.setStyle(Paint.Style.FILL);
                        mPaint.setColor(mPalette.dark ? 0x331E1E22 : 0xD9FFFFFF);
                        canvas.drawCircle(cx, cy, r, mPaint);

                        mPaint.setStyle(Paint.Style.STROKE);
                        mPaint.setStrokeWidth(Math.max(1.5f, r * 0.15f));
                        mPaint.setColor(mPalette.textMuted);
                        canvas.drawCircle(cx, cy, r, mPaint);
                    }
                }
            }
        }
    }

    private static final class GlyphDrawable extends Drawable {
        static final int TRASH = 1;
        static final int MULTI = 2;

        private final int mKind;
        private final int mSizePx;
        private final Paint mPaint = new Paint(Paint.ANTI_ALIAS_FLAG);

        GlyphDrawable(int kind, int color, int sizePx, int strokePx) {
            mKind = kind;
            mSizePx = sizePx;
            mPaint.setColor(color);
            mPaint.setStyle(Paint.Style.STROKE);
            mPaint.setStrokeWidth(strokePx);
            mPaint.setStrokeCap(Paint.Cap.ROUND);
            mPaint.setStrokeJoin(Paint.Join.ROUND);
        }

        @Override public int getIntrinsicWidth() { return mSizePx; }
        @Override public int getIntrinsicHeight() { return mSizePx; }

        @Override
        public void draw(Canvas canvas) {
            Rect b = getBounds();
            float s = Math.min(b.width(), b.height()) / 24f;
            float ox = b.left + (b.width() - 24f * s) * 0.5f;
            float oy = b.top + (b.height() - 24f * s) * 0.5f;
            canvas.save();
            canvas.translate(ox, oy);
            canvas.scale(s, s);
            if (mKind == TRASH) {
                canvas.drawLine(3f, 6f, 21f, 6f, mPaint);
                canvas.drawLine(9f, 3f, 15f, 3f, mPaint);
                Path body = new Path();
                body.moveTo(6f, 6f);
                body.lineTo(7f, 20f);
                body.lineTo(17f, 20f);
                body.lineTo(18f, 6f);
                canvas.drawPath(body, mPaint);
            } else {
                canvas.drawCircle(5.5f, 7.5f, 1.8f, mPaint);
                canvas.drawLine(10.5f, 7.5f, 20f, 7.5f, mPaint);
                canvas.drawCircle(5.5f, 16.5f, 1.8f, mPaint);
                canvas.drawLine(10.5f, 16.5f, 20f, 16.5f, mPaint);
            }
            canvas.restore();
        }

        @Override public void setAlpha(int alpha) {}
        @Override public void setColorFilter(ColorFilter colorFilter) {}
        @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
    }
}
