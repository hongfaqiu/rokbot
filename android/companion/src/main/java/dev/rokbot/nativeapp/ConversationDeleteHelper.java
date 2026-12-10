package dev.rokbot.nativeapp;

import android.app.Activity;
import android.content.Context;
import android.graphics.Rect;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/**
 * Pure parsing, matching, and Bots List row hit-testing helpers for Android conversation deletion.
 */
final class ConversationDeleteHelper {
    static final class AgentEntry {
        final String id;
        final String name;
        final String preview;
        final boolean isGroup;
        final boolean isHidden;
        final long lastActivityMs;

        AgentEntry(String id, String name, String preview, boolean isGroup, boolean isHidden, long lastActivityMs) {
            this.id = id != null ? id : "";
            this.name = name != null ? name : "";
            this.preview = preview != null ? preview : "";
            this.isGroup = isGroup;
            this.isHidden = isHidden;
            this.lastActivityMs = lastActivityMs;
        }
    }

    static final class BotsListRowHit {
        final String rowTitle;
        final String rowPreview;
        final String testIdHint;
        final Rect rowRect;

        BotsListRowHit(String rowTitle, String rowPreview, String testIdHint, Rect rowRect) {
            this.rowTitle = rowTitle != null ? rowTitle : "";
            this.rowPreview = rowPreview != null ? rowPreview : "";
            this.testIdHint = testIdHint != null ? testIdHint : "";
            this.rowRect = rowRect;
        }
    }

    private ConversationDeleteHelper() {}

    static List<AgentEntry> parseAgents(JSONArray arr) {
        if (arr == null || arr.length() == 0) return Collections.emptyList();
        List<AgentEntry> out = new ArrayList<>();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject obj = arr.optJSONObject(i);
            if (obj == null) continue;
            String id = obj.optString("id", "").trim();
            if (id.isEmpty()) continue;
            boolean hidden = obj.optBoolean("isHiddenFromSidebar", false);
            if (hidden) continue;
            String name = obj.optString("name", "").trim();
            if (name.isEmpty()) name = obj.optString("title", "").trim();
            if (name.isEmpty()) name = id;
            String preview = obj.optString("lastMessagePreview", "").trim();
            if (preview.isEmpty()) preview = obj.optString("description", "").trim();
            if (preview.isEmpty()) preview = obj.optString("title", "").trim();
            JSONArray members = obj.optJSONArray("memberIds");
            boolean isGroup = obj.optBoolean("isGroup", false) || (members != null && members.length() > 0);
            long ts = Math.max(
                    parseTimestampMs(obj.opt("lastMessageAt")),
                    Math.max(parseTimestampMs(obj.opt("lastActivityAt")), parseTimestampMs(obj.opt("createdAt")))
            );
            out.add(new AgentEntry(id, name, preview, isGroup, false, ts));
        }
        Collections.sort(out, (a, b) -> Long.compare(b.lastActivityMs, a.lastActivityMs));
        return out;
    }

    private static long parseTimestampMs(Object val) {
        if (val instanceof Number) {
            long v = ((Number) val).longValue();
            return v > 0 ? v : 0L;
        }
        if (val instanceof String) {
            String s = ((String) val).trim();
            if (s.isEmpty()) return 0L;
            try {
                return Long.parseLong(s);
            } catch (Throwable ignored) {}
            try {
                return java.time.Instant.parse(s).toEpochMilli();
            } catch (Throwable ignored) {}
        }
        return 0L;
    }

    static AgentEntry matchRowAgent(List<AgentEntry> agents, String rowTitle, String rowPreview, String testIdHint) {
        if (agents == null || agents.isEmpty()) return null;
        String hint = testIdHint != null ? testIdHint.trim() : "";
        if (!hint.isEmpty()) {
            for (AgentEntry entry : agents) {
                if (!entry.id.isEmpty() && (hint.equals(entry.id) || hint.contains(entry.id))) {
                    return entry;
                }
            }
        }
        String title = normalizeText(rowTitle);
        if (title.isEmpty()) return null;
        String preview = normalizeText(rowPreview);

        List<AgentEntry> exactMatches = new ArrayList<>();
        for (AgentEntry entry : agents) {
            if (normalizeText(entry.name).equals(title)) {
                exactMatches.add(entry);
            }
        }
        if (exactMatches.size() == 1) return exactMatches.get(0);
        if (exactMatches.size() > 1) {
            AgentEntry disambiguated = disambiguateByPreview(exactMatches, preview);
            return disambiguated != null ? disambiguated : null;
        }

        List<AgentEntry> caseMatches = new ArrayList<>();
        String lowTitle = title.toLowerCase(Locale.US);
        for (AgentEntry entry : agents) {
            if (normalizeText(entry.name).toLowerCase(Locale.US).equals(lowTitle)) {
                caseMatches.add(entry);
            }
        }
        if (caseMatches.size() == 1) return caseMatches.get(0);
        if (caseMatches.size() > 1) {
            AgentEntry disambiguated = disambiguateByPreview(caseMatches, preview);
            return disambiguated != null ? disambiguated : null;
        }

        String stripped = title;
        if (stripped.endsWith("\u2026")) {
            stripped = stripped.substring(0, stripped.length() - 1).trim();
        } else if (stripped.endsWith("...")) {
            stripped = stripped.substring(0, stripped.length() - 3).trim();
        }
        if (stripped.length() >= 2) {
            String lowPrefix = stripped.toLowerCase(Locale.US);
            List<AgentEntry> prefixMatches = new ArrayList<>();
            for (AgentEntry entry : agents) {
                String lowName = normalizeText(entry.name).toLowerCase(Locale.US);
                if (lowName.startsWith(lowPrefix)) {
                    prefixMatches.add(entry);
                }
            }
            if (prefixMatches.size() == 1) return prefixMatches.get(0);
            if (prefixMatches.size() > 1) {
                return disambiguateByPreview(prefixMatches, preview);
            }
        }
        return null;
    }

    private static AgentEntry disambiguateByPreview(List<AgentEntry> candidates, String preview) {
        if (preview.isEmpty()) return null;
        String lowPreview = preview.toLowerCase(Locale.US);
        if (lowPreview.endsWith("\u2026")) {
            lowPreview = lowPreview.substring(0, lowPreview.length() - 1).trim();
        } else if (lowPreview.endsWith("...")) {
            lowPreview = lowPreview.substring(0, lowPreview.length() - 3).trim();
        }
        if (lowPreview.length() < 2) return null;
        AgentEntry matched = null;
        for (AgentEntry entry : candidates) {
            String candPrev = normalizeText(entry.preview).toLowerCase(Locale.US);
            if (!candPrev.isEmpty() && (candPrev.contains(lowPreview) || lowPreview.contains(candPrev))) {
                if (matched != null) return null;
                matched = entry;
            }
        }
        return matched;
    }

    private static String normalizeText(String s) {
        if (s == null) return "";
        return s.replaceAll("\\s+", " ").trim();
    }

    static boolean isBotsListScreen(Activity activity, View decor) {
        if (activity == null || decor == null) return false;
        if (RokBotBootstrap.findSingleChatComposerInput(activity, decor) != null) return false;
        float density = RokBotBootstrap.resolveDensity(decor);
        boolean[] flags = new boolean[2]; // [0]=hasHeaderNewBtn, [1]=hasSettingsOrProfileMarker
        scanScreenFlags(decor, density, 0, new int[1], flags);
        return flags[0] && !flags[1];
    }

    private static void scanScreenFlags(View v, float density, int depth, int[] visited, boolean[] flags) {
        if (v == null || depth > 18 || visited[0] >= 320 || flags[1]) return;
        if (v.getVisibility() != View.VISIBLE) return;
        visited[0]++;
        String txt = RokBotBootstrap.extractViewText(v);
        if (txt != null && !txt.isEmpty()) {
            String trimmed = txt.trim();
            String low = trimmed.toLowerCase(Locale.US);
            if ("外观".equals(trimmed) || "外觀".equals(trimmed) || "appearance".equals(low)
                    || "软件更新".equals(trimmed) || "应用更新".equals(trimmed) || "app updates".equals(low)
                    || "software update".equals(low) || "退出登录".equals(trimmed) || "sign out".equals(low)
                    || "模型配置".equals(trimmed) || "model settings".equals(low)
                    || "定时任务".equals(trimmed) || "routines".equals(low)
                    || "上下文窗口".equals(trimmed) || "context window".equals(low)) {
                flags[1] = true;
                return;
            }
            if (!flags[0] && RokBotBootstrap.matchesNewChatButtonLabel(trimmed)) {
                Rect r = RokBotBootstrap.getScreenRect(v);
                if (r != null && r.top < Math.round(140f * density)
                        && r.width() <= Math.round(96f * density)
                        && r.height() <= Math.round(96f * density)) {
                    flags[0] = true;
                }
            }
        }
        if (v instanceof ViewGroup && depth < 18) {
            ViewGroup vg = (ViewGroup) v;
            for (int i = 0; i < vg.getChildCount(); i++) {
                scanScreenFlags(vg.getChildAt(i), density, depth + 1, visited, flags);
                if (flags[1]) return;
            }
        }
    }

    static BotsListRowHit findBotsListRowAtPoint(Activity activity, View decor, float rawX, float rawY) {
        if (activity == null || decor == null) return null;
        if (!isBotsListScreen(activity, decor)) return null;
        float density = RokBotBootstrap.resolveDensity(decor);
        View hitRow = findRowRecursive(activity, decor, rawX, rawY, density, false, 0);
        if (hitRow == null) return null;
        if (RokBotBootstrap.isInBotProfileScreen(activity, hitRow)) return null;
        Rect rowRect = RokBotBootstrap.getScreenRect(hitRow);
        if (rowRect == null) return null;

        List<TextNode> textNodes = new ArrayList<>();
        collectVisibleTexts(hitRow, textNodes, 0, new int[1]);
        if (textNodes.isEmpty()) return null;

        Collections.sort(textNodes, Comparator.<TextNode>comparingInt(n -> n.rect.top).thenComparingInt(n -> n.rect.left));
        String title = "";
        String preview = "";
        int titleLimitX = rowRect.left + Math.round(rowRect.width() * 0.76f);
        TextNode titleNode = null;
        for (TextNode node : textNodes) {
            if (node.rect.left <= titleLimitX && !looksLikeShortTimeOrCount(node.text)) {
                titleNode = node;
                title = node.text;
                break;
            }
        }
        if (titleNode == null) {
            titleNode = textNodes.get(0);
            title = titleNode.text;
        }
        for (TextNode node : textNodes) {
            if (node == titleNode) continue;
            if (node.rect.top >= titleNode.rect.top && !node.text.equals(title)
                    && !looksLikeShortTimeOrCount(node.text)) {
                preview = node.text;
                break;
            }
        }
        if (title.isEmpty()) return null;
        String testId = findTestIdHint(activity, hitRow);
        return new BotsListRowHit(title, preview, testId, rowRect);
    }

    private static View findRowRecursive(Context ctx, View v, float rawX, float rawY, float density,
                                         boolean insideScroll, int depth) {
        if (v == null || depth > 24 || v.getVisibility() != View.VISIBLE || !v.isShown()) return null;
        Rect r = RokBotBootstrap.getScreenRect(v);
        if (r == null || !r.contains((int) rawX, (int) rawY)) return null;

        boolean nowInsideScroll = insideScroll || isVerticalScrollable(v);
        if (v instanceof ViewGroup && depth < 24) {
            ViewGroup vg = (ViewGroup) v;
            for (int i = vg.getChildCount() - 1; i >= 0; i--) {
                View child = vg.getChildAt(i);
                View found = findRowRecursive(ctx, child, rawX, rawY, density, nowInsideScroll, depth + 1);
                if (found != null) return found;
            }
        }

        if (nowInsideScroll && (v.isClickable() || v.hasOnClickListeners())) {
            float dpW = r.width() / density;
            float dpH = r.height() / density;
            float dpTop = r.top / density;
            if (dpTop >= 68f && dpW >= 80f && dpH >= 48f && dpH <= 180f) {
                List<TextNode> texts = new ArrayList<>();
                collectVisibleTexts(v, texts, 0, new int[1]);
                if (!texts.isEmpty()) {
                    return v;
                }
            }
        }
        return null;
    }

    private static boolean isVerticalScrollable(View v) {
        if (RokBotBootstrap.isScrollableContainer(v) && !(v instanceof android.widget.HorizontalScrollView)) {
            return true;
        }
        String cls = v.getClass().getName();
        return cls.contains("RecyclerView");
    }

    private static final class TextNode {
        final String text;
        final Rect rect;

        TextNode(String text, Rect rect) {
            this.text = text;
            this.rect = rect;
        }
    }

    private static void collectVisibleTexts(View v, List<TextNode> out, int depth, int[] visited) {
        if (v == null || depth > 8 || visited[0] >= 48 || v.getVisibility() != View.VISIBLE) return;
        visited[0]++;
        if (v instanceof TextView) {
            CharSequence cs = ((TextView) v).getText();
            if (cs != null) {
                String txt = cs.toString().trim();
                if (!txt.isEmpty()) {
                    Rect r = RokBotBootstrap.getScreenRect(v);
                    if (r != null) out.add(new TextNode(txt, r));
                }
            }
        }
        if (v instanceof ViewGroup && depth < 8) {
            ViewGroup vg = (ViewGroup) v;
            for (int i = 0; i < vg.getChildCount(); i++) {
                collectVisibleTexts(vg.getChildAt(i), out, depth + 1, visited);
            }
        }
    }

    private static String findTestIdHint(Context ctx, View row) {
        String id = RokBotAvatarManager.testIdOf(ctx, row);
        if (id != null && !id.isEmpty()) return id;
        if (row instanceof ViewGroup) {
            ViewGroup vg = (ViewGroup) row;
            for (int i = 0; i < vg.getChildCount(); i++) {
                String childId = RokBotAvatarManager.testIdOf(ctx, vg.getChildAt(i));
                if (childId != null && !childId.isEmpty()) return childId;
            }
        }
        return "";
    }

    private static boolean looksLikeShortTimeOrCount(String s) {
        if (s == null) return true;
        String t = s.trim();
        if (t.isEmpty()) return true;
        if (t.matches("^\\d{1,2}:\\d{2}(\\s?[APap][Mm])?$")) return true;
        if (t.matches("^\\d{1,3}$")) return true;
        return false;
    }
}
