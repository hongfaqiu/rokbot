package dev.rokbot.nativeapp;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Insets;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.text.Editable;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native Android bottom sheets for single and multi-select conversation deletion
 * triggered by long-pressing a row in the Bots List.
 */
final class ConversationDeleteSheet {
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private static final long CACHE_TTL_MS = 15_000L;

    private static List<ConversationDeleteHelper.AgentEntry> sCachedAgents = Collections.emptyList();
    private static long sCacheTimeMs = 0L;
    private static WeakReference<Dialog> sActiveDialog = new WeakReference<>(null);

    private ConversationDeleteSheet() {}

    static void invalidateCache() {
        sCachedAgents = Collections.emptyList();
        sCacheTimeMs = 0L;
    }

    static void showRowActions(Activity activity, String rowTitle, String rowPreview, String testIdHint) {
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return;
        Dialog prev = sActiveDialog.get();
        if (prev != null && prev.isShowing()) return;

        long now = System.currentTimeMillis();
        if (!sCachedAgents.isEmpty() && now - sCacheTimeMs < CACHE_TTL_MS) {
            presentWithAgents(activity, sCachedAgents, rowTitle, rowPreview, testIdHint);
            return;
        }

        final Context appCtx = activity.getApplicationContext();
        IO.execute(() -> {
            List<ConversationDeleteHelper.AgentEntry> loaded = null;
            try {
                JSONArray arr = HostApiClient.listAgents(appCtx);
                RokBotAvatars.remember(appCtx, arr);
                loaded = ConversationDeleteHelper.parseAgents(arr);
                sCachedAgents = loaded;
                sCacheTimeMs = System.currentTimeMillis();
            } catch (Throwable ignored) {}
            final List<ConversationDeleteHelper.AgentEntry> finalAgents = loaded != null ? loaded : sCachedAgents;
            activity.runOnUiThread(() -> {
                if (activity.isFinishing() || activity.isDestroyed()) return;
                if (finalAgents.isEmpty()) {
                    Toast.makeText(activity,
                            Localize.t(activity, "暂时无法读取对话列表", "Unable to load conversations"),
                            Toast.LENGTH_SHORT).show();
                    return;
                }
                presentWithAgents(activity, finalAgents, rowTitle, rowPreview, testIdHint);
            });
        });
    }

    private static void presentWithAgents(Activity activity, List<ConversationDeleteHelper.AgentEntry> agents,
                                          String rowTitle, String rowPreview, String testIdHint) {
        ConversationDeleteHelper.AgentEntry matched =
                ConversationDeleteHelper.matchRowAgent(agents, rowTitle, rowPreview, testIdHint);
        if (matched == null) {
            showMultiSelect(activity, agents, null);
            return;
        }
        ActionDialog dialog = new ActionDialog(activity, agents, matched);
        sActiveDialog = new WeakReference<>(dialog);
        dialog.show();
    }

    static void showMultiSelect(Activity activity, List<ConversationDeleteHelper.AgentEntry> initialAgents, String preselectedId) {
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return;
        MultiSelectDialog dialog = new MultiSelectDialog(activity, initialAgents, preselectedId);
        sActiveDialog = new WeakReference<>(dialog);
        dialog.show();
    }

    private static void configureSheetWindow(Dialog dialog, UiChrome.Palette p) {
        Window w = dialog.getWindow();
        if (w == null) return;
        w.requestFeature(Window.FEATURE_NO_TITLE);
        w.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        w.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        w.setStatusBarColor(Color.TRANSPARENT);
        w.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 30) {
            w.setDecorFitsSystemWindows(false);
            try {
                WindowInsetsController ctrl = w.getInsetsController();
                if (ctrl != null) {
                    int lightNav = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    ctrl.setSystemBarsAppearance(p.dark ? 0 : lightNav, lightNav);
                }
            } catch (Throwable ignored) {}
        }
        if (Build.VERSION.SDK_INT >= 29) {
            w.setNavigationBarContrastEnforced(false);
        }
    }

    private static void applyBottomInsets(Activity activity, View root, View sheet, int extraBottomPad) {
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                sheet.setPadding(bars.left, UiChrome.dp(activity, 10), bars.right, extraBottomPad + bars.bottom);
                return WindowInsets.CONSUMED;
            });
            root.requestApplyInsets();
        } else {
            int resId = activity.getResources().getIdentifier("navigation_bar_height", "dimen", "android");
            int navH = resId > 0 ? activity.getResources().getDimensionPixelSize(resId) : 0;
            sheet.setPadding(0, UiChrome.dp(activity, 10), 0, extraBottomPad + navH);
        }
    }

    private static Drawable makeSheetBg(Context ctx, UiChrome.Palette p) {
        android.graphics.drawable.GradientDrawable d = new android.graphics.drawable.GradientDrawable();
        d.setColor(p.bgCard);
        float r = UiChrome.dp(ctx, 24);
        d.setCornerRadii(new float[]{r, r, r, r, 0f, 0f, 0f, 0f});
        d.setStroke(Math.max(1, UiChrome.dp(ctx, 0.7f)), p.border);
        return d;
    }

    private static void confirmAndDelete(Activity activity, List<String> ids, String title, String message,
                                         Runnable onComplete) {
        if (ids == null || ids.isEmpty()) return;
        new AlertDialog.Builder(activity)
                .setTitle(title)
                .setMessage(message)
                .setNegativeButton(Localize.t(activity, "取消", "Cancel"), null)
                .setPositiveButton(Localize.t(activity, "删除", "Delete"), (d, which) -> {
                    final Context appCtx = activity.getApplicationContext();
                    IO.execute(() -> {
                        boolean ok = false;
                        int deletedCount = ids.size();
                        String errMsg = null;
                        try {
                            JSONObject res = HostApiClient.deleteAgents(appCtx, ids);
                            if (res != null && res.has("deletedIds")) {
                                JSONArray arr = res.optJSONArray("deletedIds");
                                if (arr != null) deletedCount = arr.length();
                            }
                            invalidateCache();
                            ok = true;
                        } catch (Throwable t) {
                            errMsg = t.getMessage();
                        }
                        final boolean finalOk = ok;
                        final int finalCount = deletedCount;
                        final String finalErr = errMsg;
                        activity.runOnUiThread(() -> {
                            if (activity.isFinishing() || activity.isDestroyed()) return;
                            if (finalOk) {
                                Toast.makeText(activity,
                                        finalCount == 1
                                                ? Localize.t(activity, "已删除对话", "Conversation deleted")
                                                : Localize.t(activity, "已删除 " + finalCount + " 个对话", "Deleted " + finalCount + " conversations"),
                                        Toast.LENGTH_SHORT).show();
                                if (onComplete != null) onComplete.run();
                            } else {
                                Toast.makeText(activity,
                                        finalErr != null && !finalErr.isEmpty()
                                                ? finalErr
                                                : Localize.t(activity, "删除失败，请稍后重试", "Could not delete. Try again."),
                                        Toast.LENGTH_SHORT).show();
                            }
                        });
                    });
                })
                .show();
    }

    private static final class ActionDialog extends Dialog {
        ActionDialog(Activity activity, List<ConversationDeleteHelper.AgentEntry> allAgents,
                     ConversationDeleteHelper.AgentEntry entry) {
            super(activity, android.R.style.Theme_Translucent_NoTitleBar);
            UiChrome.Palette p = UiChrome.palette(activity);
            configureSheetWindow(this, p);
            setCancelable(true);
            setCanceledOnTouchOutside(true);

            FrameLayout root = new FrameLayout(activity);
            View scrim = new View(activity);
            scrim.setBackgroundColor(p.dark ? 0x8A000000 : 0x66000000);
            scrim.setOnClickListener(v -> dismiss());
            root.addView(scrim, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

            LinearLayout sheet = new LinearLayout(activity);
            sheet.setOrientation(LinearLayout.VERTICAL);
            sheet.setContentDescription("conv_delete_action_sheet");
            sheet.setBackground(makeSheetBg(activity, p));
            sheet.setClickable(true);
            sheet.setElevation(UiChrome.dp(activity, 16));

            View handle = new View(activity);
            handle.setBackground(UiChrome.roundRect(p.dark ? 0xFF4B4B55 : 0xFFD4D4D8, UiChrome.dp(activity, 2.5f), 0, 0));
            LinearLayout.LayoutParams hlp = new LinearLayout.LayoutParams(UiChrome.dp(activity, 38), UiChrome.dp(activity, 4.5f));
            hlp.gravity = Gravity.CENTER_HORIZONTAL;
            hlp.bottomMargin = UiChrome.dp(activity, 14);
            sheet.addView(handle, hlp);

            LinearLayout headerRow = new LinearLayout(activity);
            headerRow.setOrientation(LinearLayout.HORIZONTAL);
            headerRow.setGravity(Gravity.CENTER_VERTICAL);
            headerRow.setPadding(UiChrome.dp(activity, 20), 0, UiChrome.dp(activity, 20), UiChrome.dp(activity, 12));

            TextView titleTv = new TextView(activity);
            titleTv.setText(entry.name);
            titleTv.setTextColor(p.textPrimary);
            titleTv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
            titleTv.setTypeface(Typeface.DEFAULT_BOLD);
            titleTv.setSingleLine(true);
            titleTv.setEllipsize(TextUtils.TruncateAt.END);
            titleTv.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            headerRow.addView(titleTv);

            if (entry.isGroup) {
                TextView badge = new TextView(activity);
                badge.setText(Localize.t(activity, "群组", "Group"));
                badge.setTextColor(p.textSecondary);
                badge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
                badge.setPadding(UiChrome.dp(activity, 8), UiChrome.dp(activity, 3), UiChrome.dp(activity, 8), UiChrome.dp(activity, 3));
                badge.setBackground(UiChrome.roundRect(p.bgSurface2, UiChrome.dp(activity, 999), p.border, Math.max(1, UiChrome.dp(activity, 0.6f))));
                headerRow.addView(badge);
            }
            sheet.addView(headerRow);

            LinearLayout card = UiChrome.makeRowGroup(activity, p);
            LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            clp.leftMargin = UiChrome.dp(activity, 14);
            clp.rightMargin = UiChrome.dp(activity, 14);
            card.setLayoutParams(clp);
            card.setClipToOutline(true);

            card.addView(makeActionRow(activity, p, "conv_delete_single", true,
                    Localize.t(activity, "删除对话", "Delete conversation"),
                    Localize.t(activity, "永久删除该对话及聊天记录", "Permanently delete this conversation and history"),
                    v -> {
                        dismiss();
                        confirmAndDelete(
                                activity,
                                Collections.singletonList(entry.id),
                                Localize.t(activity, "删除“" + entry.name + "”？", "Delete “" + entry.name + "”?"),
                                Localize.t(activity, "该对话及其聊天记录将被永久删除，此操作无法撤销。",
                                        "This conversation and its history will be permanently deleted. This cannot be undone."),
                                null);
                    }));

            card.addView(UiChrome.makeRowDivider(activity, p));

            card.addView(makeActionRow(activity, p, "conv_delete_multi", false,
                    Localize.t(activity, "多选删除", "Select to delete"),
                    Localize.t(activity, "选择多个对话批量删除", "Select multiple conversations to delete"),
                    v -> {
                        dismiss();
                        showMultiSelect(activity, allAgents, entry.id);
                    }));

            sheet.addView(card);

            FrameLayout.LayoutParams slp = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            slp.gravity = Gravity.BOTTOM;
            root.addView(sheet, slp);
            applyBottomInsets(activity, root, sheet, UiChrome.dp(activity, 18));
            setContentView(root);
        }

        private static View makeActionRow(Context ctx, UiChrome.Palette p, String contentDesc, boolean danger,
                                          String title, String subtitle, View.OnClickListener onClick) {
            LinearLayout row = new LinearLayout(ctx);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setContentDescription(contentDesc);
            row.setMinimumHeight(UiChrome.dp(ctx, 64));
            row.setPadding(UiChrome.dp(ctx, 16), UiChrome.dp(ctx, 12), UiChrome.dp(ctx, 16), UiChrome.dp(ctx, 12));
            row.setClickable(true);
            row.setBackground(new RippleDrawable(
                    ColorStateList.valueOf((p.textPrimary & 0x00FFFFFF) | 0x1A000000),
                    null, new ColorDrawable(0xFFFFFFFF)));
            row.setOnClickListener(onClick);

            ImageView icon = new ImageView(ctx);
            int iconSize = UiChrome.dp(ctx, 36);
            LinearLayout.LayoutParams ilp = new LinearLayout.LayoutParams(iconSize, iconSize);
            ilp.rightMargin = UiChrome.dp(ctx, 12);
            icon.setLayoutParams(ilp);
            icon.setScaleType(ImageView.ScaleType.CENTER);
            icon.setBackground(UiChrome.circle(p.bgSurface2, p.border, Math.max(1, UiChrome.dp(ctx, 0.7f))));
            icon.setImageDrawable(new GlyphDrawable(danger ? GlyphDrawable.TRASH : GlyphDrawable.MULTI,
                    danger ? p.danger : p.textPrimary, UiChrome.dp(ctx, 18), UiChrome.dp(ctx, 1.8f)));
            row.addView(icon);

            LinearLayout col = new LinearLayout(ctx);
            col.setOrientation(LinearLayout.VERTICAL);
            col.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

            TextView tTv = new TextView(ctx);
            tTv.setText(title);
            tTv.setTextColor(danger ? p.danger : p.textPrimary);
            tTv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15.5f);
            tTv.setTypeface(Typeface.DEFAULT_BOLD);
            col.addView(tTv);

            TextView sTv = new TextView(ctx);
            sTv.setText(subtitle);
            sTv.setTextColor(p.textSecondary);
            sTv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
            sTv.setPadding(0, UiChrome.dp(ctx, 2), 0, 0);
            col.addView(sTv);

            row.addView(col);
            return row;
        }
    }

    private static final class MultiSelectDialog extends Dialog {
        private final Activity mActivity;
        private final UiChrome.Palette mPalette;
        private final List<ConversationDeleteHelper.AgentEntry> mAllAgents;
        private final Set<String> mSelected = new LinkedHashSet<>();
        private final LinearLayout mListContainer;
        private final TextView mSelectAllBtn;
        private final TextView mCountLabel;
        private final TextView mDeleteBtn;
        private String mFilter = "";
        private boolean mBusy = false;

        MultiSelectDialog(Activity activity, List<ConversationDeleteHelper.AgentEntry> agents, String preselectedId) {
            super(activity, android.R.style.Theme_Translucent_NoTitleBar);
            mActivity = activity;
            mPalette = UiChrome.palette(activity);
            mAllAgents = agents != null ? agents : Collections.emptyList();
            if (preselectedId != null && !preselectedId.isEmpty()) {
                mSelected.add(preselectedId);
            }
            configureSheetWindow(this, mPalette);
            setCancelable(true);
            setCanceledOnTouchOutside(true);

            FrameLayout root = new FrameLayout(activity);
            View scrim = new View(activity);
            scrim.setBackgroundColor(mPalette.dark ? 0x8A000000 : 0x66000000);
            scrim.setOnClickListener(v -> { if (!mBusy) dismiss(); });
            root.addView(scrim, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

            LinearLayout sheet = new LinearLayout(activity);
            sheet.setOrientation(LinearLayout.VERTICAL);
            sheet.setContentDescription("conv_delete_multi_sheet");
            sheet.setBackground(makeSheetBg(activity, mPalette));
            sheet.setClickable(true);
            sheet.setElevation(UiChrome.dp(activity, 16));

            View handle = new View(activity);
            handle.setBackground(UiChrome.roundRect(mPalette.dark ? 0xFF4B4B55 : 0xFFD4D4D8, UiChrome.dp(activity, 2.5f), 0, 0));
            LinearLayout.LayoutParams hlp = new LinearLayout.LayoutParams(UiChrome.dp(activity, 38), UiChrome.dp(activity, 4.5f));
            hlp.gravity = Gravity.CENTER_HORIZONTAL;
            hlp.bottomMargin = UiChrome.dp(activity, 10);
            sheet.addView(handle, hlp);

            // Top bar: Cancel | Title | Select all
            LinearLayout topBar = new LinearLayout(activity);
            topBar.setOrientation(LinearLayout.HORIZONTAL);
            topBar.setGravity(Gravity.CENTER_VERTICAL);
            topBar.setPadding(UiChrome.dp(activity, 14), UiChrome.dp(activity, 2), UiChrome.dp(activity, 14), UiChrome.dp(activity, 10));

            TextView cancelBtn = new TextView(activity);
            cancelBtn.setText(Localize.t(activity, "取消", "Cancel"));
            cancelBtn.setTextColor(mPalette.textSecondary);
            cancelBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
            cancelBtn.setPadding(UiChrome.dp(activity, 6), UiChrome.dp(activity, 6), UiChrome.dp(activity, 6), UiChrome.dp(activity, 6));
            cancelBtn.setOnClickListener(v -> { if (!mBusy) dismiss(); });
            topBar.addView(cancelBtn);

            TextView titleTv = new TextView(activity);
            titleTv.setText(Localize.t(activity, "选择要删除的对话", "Select conversations"));
            titleTv.setTextColor(mPalette.textPrimary);
            titleTv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16.5f);
            titleTv.setTypeface(Typeface.DEFAULT_BOLD);
            titleTv.setGravity(Gravity.CENTER);
            titleTv.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            topBar.addView(titleTv);

            mSelectAllBtn = new TextView(activity);
            mSelectAllBtn.setContentDescription("conv_delete_select_all");
            mSelectAllBtn.setTextColor(mPalette.blueAccent);
            mSelectAllBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f);
            mSelectAllBtn.setTypeface(Typeface.DEFAULT_BOLD);
            mSelectAllBtn.setPadding(UiChrome.dp(activity, 6), UiChrome.dp(activity, 6), UiChrome.dp(activity, 6), UiChrome.dp(activity, 6));
            mSelectAllBtn.setOnClickListener(v -> toggleSelectAll());
            topBar.addView(mSelectAllBtn);
            sheet.addView(topBar);

            if (mAllAgents.size() > 6) {
                EditText search = new EditText(activity);
                search.setHint(Localize.t(activity, "搜索对话", "Search conversations"));
                search.setSingleLine(true);
                UiChrome.styleEditText(search, mPalette, activity);
                LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                slp.leftMargin = UiChrome.dp(activity, 14);
                slp.rightMargin = UiChrome.dp(activity, 14);
                slp.bottomMargin = UiChrome.dp(activity, 8);
                search.setLayoutParams(slp);
                search.addTextChangedListener(new TextWatcher() {
                    @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
                    @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
                    @Override public void afterTextChanged(Editable s) {
                        mFilter = s != null ? s.toString().trim().toLowerCase(Locale.US) : "";
                        renderRows();
                    }
                });
                sheet.addView(search);
            }

            ScrollView scroll = new ScrollView(activity);
            int maxListH = Math.round(activity.getResources().getDisplayMetrics().heightPixels * 0.56f);
            LinearLayout.LayoutParams scrollLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, Math.min(maxListH, UiChrome.dp(activity, 440)));
            scroll.setLayoutParams(scrollLp);

            mListContainer = new LinearLayout(activity);
            mListContainer.setOrientation(LinearLayout.VERTICAL);
            mListContainer.setPadding(UiChrome.dp(activity, 14), UiChrome.dp(activity, 4), UiChrome.dp(activity, 14), UiChrome.dp(activity, 8));
            scroll.addView(mListContainer);
            sheet.addView(scroll);

            // Bottom footer bar
            View footerDiv = UiChrome.makeRowDivider(activity, mPalette);
            sheet.addView(footerDiv);

            LinearLayout footer = new LinearLayout(activity);
            footer.setOrientation(LinearLayout.HORIZONTAL);
            footer.setGravity(Gravity.CENTER_VERTICAL);
            footer.setPadding(UiChrome.dp(activity, 18), UiChrome.dp(activity, 12), UiChrome.dp(activity, 18), UiChrome.dp(activity, 4));

            mCountLabel = new TextView(activity);
            mCountLabel.setTextColor(mPalette.textSecondary);
            mCountLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            mCountLabel.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            footer.addView(mCountLabel);

            mDeleteBtn = new TextView(activity);
            mDeleteBtn.setContentDescription("conv_delete_confirm_multi");
            mDeleteBtn.setTextColor(Color.WHITE);
            mDeleteBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f);
            mDeleteBtn.setTypeface(Typeface.DEFAULT_BOLD);
            mDeleteBtn.setGravity(Gravity.CENTER);
            mDeleteBtn.setPadding(UiChrome.dp(activity, 18), UiChrome.dp(activity, 10), UiChrome.dp(activity, 18), UiChrome.dp(activity, 10));
            mDeleteBtn.setBackground(UiChrome.roundRect(mPalette.danger, UiChrome.dp(activity, 999), 0, 0));
            mDeleteBtn.setOnClickListener(v -> onConfirmBatchDelete());
            footer.addView(mDeleteBtn);
            sheet.addView(footer);

            FrameLayout.LayoutParams sheetLp = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            sheetLp.gravity = Gravity.BOTTOM;
            root.addView(sheet, sheetLp);
            applyBottomInsets(activity, root, sheet, UiChrome.dp(activity, 14));
            setContentView(root);

            renderRows();
            updateFooter();
        }

        private List<ConversationDeleteHelper.AgentEntry> visibleAgents() {
            if (mFilter.isEmpty()) return mAllAgents;
            List<ConversationDeleteHelper.AgentEntry> out = new ArrayList<>();
            for (ConversationDeleteHelper.AgentEntry a : mAllAgents) {
                if (a.name.toLowerCase(Locale.US).contains(mFilter)
                        || a.preview.toLowerCase(Locale.US).contains(mFilter)) {
                    out.add(a);
                }
            }
            return out;
        }

        private void toggleSelectAll() {
            if (mBusy) return;
            List<ConversationDeleteHelper.AgentEntry> vis = visibleAgents();
            boolean allSelected = !vis.isEmpty();
            for (ConversationDeleteHelper.AgentEntry a : vis) {
                if (!mSelected.contains(a.id)) {
                    allSelected = false;
                    break;
                }
            }
            if (allSelected) {
                for (ConversationDeleteHelper.AgentEntry a : vis) mSelected.remove(a.id);
            } else {
                for (ConversationDeleteHelper.AgentEntry a : vis) mSelected.add(a.id);
            }
            renderRows();
            updateFooter();
        }

        private void renderRows() {
            mListContainer.removeAllViews();
            List<ConversationDeleteHelper.AgentEntry> vis = visibleAgents();
            for (int i = 0; i < vis.size(); i++) {
                final ConversationDeleteHelper.AgentEntry entry = vis.get(i);
                final boolean checked = mSelected.contains(entry.id);

                LinearLayout row = new LinearLayout(mActivity);
                row.setOrientation(LinearLayout.HORIZONTAL);
                row.setGravity(Gravity.CENTER_VERTICAL);
                row.setPadding(UiChrome.dp(mActivity, 12), UiChrome.dp(mActivity, 10), UiChrome.dp(mActivity, 12), UiChrome.dp(mActivity, 10));
                LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                rlp.bottomMargin = UiChrome.dp(mActivity, 6);
                row.setLayoutParams(rlp);
                int bg = checked
                        ? (mPalette.dark ? 0x26F87171 : 0x16DC2626)
                        : mPalette.bgSurface2;
                int stroke = checked ? mPalette.danger : mPalette.border;
                row.setBackground(UiChrome.roundRect(bg, UiChrome.dp(mActivity, 14), stroke, Math.max(1, UiChrome.dp(mActivity, 0.7f))));
                row.setOnClickListener(v -> {
                    if (mBusy) return;
                    if (mSelected.contains(entry.id)) mSelected.remove(entry.id);
                    else mSelected.add(entry.id);
                    renderRows();
                    updateFooter();
                });

                ImageView checkView = new ImageView(mActivity);
                int cbSize = UiChrome.dp(mActivity, 22);
                LinearLayout.LayoutParams cblp = new LinearLayout.LayoutParams(cbSize, cbSize);
                cblp.rightMargin = UiChrome.dp(mActivity, 12);
                checkView.setLayoutParams(cblp);
                checkView.setImageDrawable(new CheckboxDrawable(checked, mPalette));
                row.addView(checkView);

                LinearLayout col = new LinearLayout(mActivity);
                col.setOrientation(LinearLayout.VERTICAL);
                col.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

                LinearLayout titleLine = new LinearLayout(mActivity);
                titleLine.setOrientation(LinearLayout.HORIZONTAL);
                titleLine.setGravity(Gravity.CENTER_VERTICAL);

                TextView nameTv = new TextView(mActivity);
                nameTv.setText(entry.name);
                nameTv.setTextColor(mPalette.textPrimary);
                nameTv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
                nameTv.setTypeface(Typeface.DEFAULT_BOLD);
                nameTv.setSingleLine(true);
                nameTv.setEllipsize(TextUtils.TruncateAt.END);
                nameTv.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
                titleLine.addView(nameTv);

                if (entry.isGroup) {
                    TextView gBadge = new TextView(mActivity);
                    gBadge.setText(Localize.t(mActivity, "群组", "Group"));
                    gBadge.setTextColor(mPalette.textSecondary);
                    gBadge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f);
                    gBadge.setPadding(UiChrome.dp(mActivity, 6), UiChrome.dp(mActivity, 2), UiChrome.dp(mActivity, 6), UiChrome.dp(mActivity, 2));
                    gBadge.setBackground(UiChrome.roundRect(mPalette.bgCard, UiChrome.dp(mActivity, 999), mPalette.border, Math.max(1, UiChrome.dp(mActivity, 0.5f))));
                    titleLine.addView(gBadge);
                }
                col.addView(titleLine);

                if (!entry.preview.isEmpty()) {
                    TextView prevTv = new TextView(mActivity);
                    prevTv.setText(entry.preview);
                    prevTv.setTextColor(mPalette.textSecondary);
                    prevTv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
                    prevTv.setSingleLine(true);
                    prevTv.setEllipsize(TextUtils.TruncateAt.END);
                    prevTv.setPadding(0, UiChrome.dp(mActivity, 2), 0, 0);
                    col.addView(prevTv);
                }

                row.addView(col);
                mListContainer.addView(row);
            }
        }

        private void updateFooter() {
            int n = mSelected.size();
            mCountLabel.setText(Localize.t(mActivity, "已选 " + n + " 个对话", n + " selected"));
            mDeleteBtn.setText(n > 0
                    ? Localize.t(mActivity, "删除 (" + n + ")", "Delete (" + n + ")")
                    : Localize.t(mActivity, "删除", "Delete"));
            mDeleteBtn.setEnabled(n > 0 && !mBusy);
            mDeleteBtn.setAlpha(n > 0 && !mBusy ? 1f : 0.45f);

            List<ConversationDeleteHelper.AgentEntry> vis = visibleAgents();
            boolean allSelected = !vis.isEmpty();
            for (ConversationDeleteHelper.AgentEntry a : vis) {
                if (!mSelected.contains(a.id)) {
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
            new AlertDialog.Builder(mActivity)
                    .setTitle(n == 1
                            ? Localize.t(mActivity, "删除已选对话？", "Delete selected conversation?")
                            : Localize.t(mActivity, "删除已选的 " + n + " 个对话？", "Delete " + n + " conversations?"))
                    .setMessage(Localize.t(mActivity,
                            "所选对话及其聊天记录将被永久删除，此操作无法撤销。",
                            "Selected conversations and their chat history will be permanently deleted. This cannot be undone."))
                    .setNegativeButton(Localize.t(mActivity, "取消", "Cancel"), null)
                    .setPositiveButton(Localize.t(mActivity, "删除", "Delete"), (d, w) -> executeBatchDelete(ids))
                    .show();
        }

        private void executeBatchDelete(List<String> ids) {
            mBusy = true;
            mDeleteBtn.setEnabled(false);
            mDeleteBtn.setAlpha(0.6f);
            mDeleteBtn.setText(Localize.t(mActivity, "正在删除…", "Deleting…"));
            final Context appCtx = mActivity.getApplicationContext();
            IO.execute(() -> {
                boolean ok = false;
                int deletedCount = ids.size();
                String errMsg = null;
                try {
                    JSONObject res = HostApiClient.deleteAgents(appCtx, ids);
                    if (res != null && res.has("deletedIds")) {
                        JSONArray arr = res.optJSONArray("deletedIds");
                        if (arr != null) deletedCount = arr.length();
                    }
                    invalidateCache();
                    ok = true;
                } catch (Throwable t) {
                    errMsg = t.getMessage();
                }
                final boolean finalOk = ok;
                final int finalCount = deletedCount;
                final String finalErr = errMsg;
                mActivity.runOnUiThread(() -> {
                    if (mActivity.isFinishing() || mActivity.isDestroyed()) return;
                    mBusy = false;
                    if (finalOk) {
                        Toast.makeText(mActivity,
                                finalCount == 1
                                        ? Localize.t(mActivity, "已删除对话", "Conversation deleted")
                                        : Localize.t(mActivity, "已删除 " + finalCount + " 个对话", "Deleted " + finalCount + " conversations"),
                                Toast.LENGTH_SHORT).show();
                        dismiss();
                    } else {
                        updateFooter();
                        Toast.makeText(mActivity,
                                finalErr != null && !finalErr.isEmpty()
                                        ? finalErr
                                        : Localize.t(mActivity, "删除失败，请稍后重试", "Could not delete. Try again."),
                                Toast.LENGTH_SHORT).show();
                    }
                });
            });
        }
    }

    private static final class CheckboxDrawable extends Drawable {
        private final boolean mChecked;
        private final UiChrome.Palette mPalette;
        private final Paint mPaint = new Paint(Paint.ANTI_ALIAS_FLAG);

        CheckboxDrawable(boolean checked, UiChrome.Palette palette) {
            mChecked = checked;
            mPalette = palette;
        }

        @Override
        public void draw(Canvas canvas) {
            android.graphics.Rect b = getBounds();
            float cx = b.exactCenterX();
            float cy = b.exactCenterY();
            float r = Math.min(b.width(), b.height()) * 0.44f;
            if (mChecked) {
                mPaint.setStyle(Paint.Style.FILL);
                mPaint.setColor(mPalette.danger);
                canvas.drawCircle(cx, cy, r, mPaint);

                mPaint.setStyle(Paint.Style.STROKE);
                mPaint.setStrokeWidth(Math.max(2f, r * 0.22f));
                mPaint.setStrokeCap(Paint.Cap.ROUND);
                mPaint.setStrokeJoin(Paint.Join.ROUND);
                mPaint.setColor(Color.WHITE);
                Path check = new Path();
                check.moveTo(cx - r * 0.42f, cy + r * 0.02f);
                check.lineTo(cx - r * 0.1f, cy + r * 0.34f);
                check.lineTo(cx + r * 0.44f, cy - r * 0.3f);
                canvas.drawPath(check, mPaint);
            } else {
                mPaint.setStyle(Paint.Style.STROKE);
                mPaint.setStrokeWidth(Math.max(1.5f, r * 0.16f));
                mPaint.setColor(mPalette.textMuted);
                canvas.drawCircle(cx, cy, r, mPaint);
            }
        }

        @Override public void setAlpha(int alpha) {}
        @Override public void setColorFilter(ColorFilter colorFilter) {}
        @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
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
            android.graphics.Rect b = getBounds();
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
                canvas.drawLine(10f, 10f, 10f, 16f, mPaint);
                canvas.drawLine(14f, 10f, 14f, 16f, mPaint);
            } else {
                canvas.drawRoundRect(3f, 4f, 9f, 10f, 1.5f, 1.5f, mPaint);
                canvas.drawLine(13f, 7f, 21f, 7f, mPaint);
                canvas.drawRoundRect(3f, 14f, 9f, 20f, 1.5f, 1.5f, mPaint);
                canvas.drawLine(13f, 17f, 21f, 17f, mPaint);
            }
            canvas.restore();
        }

        @Override public void setAlpha(int alpha) { mPaint.setAlpha(alpha); }
        @Override public void setColorFilter(ColorFilter colorFilter) { mPaint.setColorFilter(colorFilter); }
        @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
    }
}
