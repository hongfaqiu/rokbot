import assert from 'node:assert/strict';
import cp from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const SRC = path.join(REPO, 'android/companion/src/main/java/dev/rokbot/nativeapp');
const STUBS_SRC = path.join(REPO, 'android/companion/compile-stubs/src/main/java');

function resolveAndroidJar() {
  for (const candidate of [
    process.env.ANDROID_HOME && path.join(process.env.ANDROID_HOME, 'platforms/android-36/android.jar'),
    path.join(os.homedir(), 'Library/Android/sdk/platforms/android-36/android.jar'),
    '/Users/lianqishi/Library/Android/sdk/platforms/android-36/android.jar',
    '/Volumes/ORICO/android/sdk/platforms/android-36/android.jar',
  ]) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function collectJavaFiles(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...collectJavaFiles(full));
    else if (ent.name.endsWith('.java')) out.push(full);
  }
  return out;
}

test('Android ConversationDeleteHelper parses agents and matches rows across duplicates, case, and ellipsis', async () => {
  const androidJar = resolveAndroidJar();
  assert.ok(androidJar, 'android-36 android.jar must be present');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-conv-del-jvm-'));
  try {
    const stubClasses = path.join(tmpDir, 'stub-classes');
    const jsonShimSrc = path.join(tmpDir, 'json-shim-src');
    const jsonShimClasses = path.join(tmpDir, 'json-shim-classes');
    const appClasses = path.join(tmpDir, 'app-classes');
    const testClasses = path.join(tmpDir, 'test-classes');
    fs.mkdirSync(stubClasses, { recursive: true });
    fs.mkdirSync(path.join(jsonShimSrc, 'org/json'), { recursive: true });
    fs.mkdirSync(jsonShimClasses, { recursive: true });
    fs.mkdirSync(appClasses, { recursive: true });
    fs.mkdirSync(testClasses, { recursive: true });

    fs.writeFileSync(path.join(jsonShimSrc, 'org/json/JSONObject.java'), `
package org.json;
import java.util.*;
public class JSONObject {
    public static final Object NULL = new Object();
    final Map<String, Object> map = new LinkedHashMap<>();
    public JSONObject put(String k, Object v) { map.put(k, v); return this; }
    public JSONObject put(String k, long v) { map.put(k, Long.valueOf(v)); return this; }
    public JSONObject put(String k, boolean v) { map.put(k, Boolean.valueOf(v)); return this; }
    public Object opt(String k) { return map.get(k); }
    public boolean isNull(String k) { Object v = map.get(k); return v == null || v == NULL; }
    // Mirror real Android org.json.JSONObject.optString semantics (JSONObject.NULL -> "null")
    public String optString(String k, String d) { Object v = map.get(k); if (v == null) return d; return v == NULL ? "null" : String.valueOf(v); }
    public boolean optBoolean(String k, boolean d) { Object v = map.get(k); return v instanceof Boolean ? (Boolean) v : d; }
    public JSONArray optJSONArray(String k) { Object v = map.get(k); return v instanceof JSONArray ? (JSONArray) v : null; }
}
`);
    fs.writeFileSync(path.join(jsonShimSrc, 'org/json/JSONArray.java'), `
package org.json;
import java.util.*;
public class JSONArray {
    final List<Object> list = new ArrayList<>();
    public JSONArray() {}
    public JSONArray(Collection<?> c) { if (c != null) list.addAll(c); }
    public int length() { return list.size(); }
    public JSONArray put(Object v) { list.add(v); return this; }
    public JSONObject optJSONObject(int i) { Object v = (i >= 0 && i < list.size()) ? list.get(i) : null; return v instanceof JSONObject ? (JSONObject) v : null; }
}
`);
    cp.execFileSync('javac', [
      '--release', '17', '-encoding', 'UTF-8',
      '-d', jsonShimClasses,
      path.join(jsonShimSrc, 'org/json/JSONObject.java'),
      path.join(jsonShimSrc, 'org/json/JSONArray.java'),
    ]);

    cp.execFileSync('javac', [
      '--release', '17', '-encoding', 'UTF-8',
      '-cp', androidJar,
      '-d', stubClasses,
      ...collectJavaFiles(STUBS_SRC),
    ]);

    cp.execFileSync('javac', [
      '--release', '17', '-encoding', 'UTF-8',
      '-cp', `${stubClasses}:${androidJar}`,
      '-d', appClasses,
      ...collectJavaFiles(path.join(REPO, 'android/companion/src/main/java')),
    ]);

    const harnessJava = path.join(tmpDir, 'VerifyConvDelete.java');
    fs.writeFileSync(harnessJava, `
package dev.rokbot.nativeapp;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.List;

public class VerifyConvDelete {
    private static void check(boolean cond, String msg) {
        if (!cond) throw new AssertionError(msg);
    }
    public static void main(String[] args) throws Exception {
        JSONArray arr = new JSONArray();
        arr.put(new JSONObject().put("id", "hidden-1").put("name", "Hidden").put("isHiddenFromSidebar", true).put("lastMessageAt", 9999L));
        arr.put(new JSONObject().put("id", "bot-older").put("name", "Planner").put("lastMessagePreview", "Budget review").put("lastMessageAt", 1000L));
        arr.put(new JSONObject().put("id", "bot-newer").put("name", "Planner").put("lastMessagePreview", "Sprint roadmap").put("lastMessageAt", 3000L));
        arr.put(new JSONObject().put("id", "grp-1").put("name", "Design Squad").put("isGroup", true).put("lastMessagePreview", "Mockups ready").put("lastMessageAt", 2000L));
        arr.put(new JSONObject().put("id", "bot-long").put("name", "Very Long Assistant Name Here").put("lastMessagePreview", "Summary done").put("lastMessageAt", 1500L));
        arr.put(new JSONObject().put("id", "bot-null").put("name", "Null Preview Bot").put("lastMessagePreview", JSONObject.NULL).put("description", JSONObject.NULL).put("title", JSONObject.NULL).put("lastMessageAt", 500L));

        List<ConversationDeleteHelper.AgentEntry> parsed = ConversationDeleteHelper.parseAgents(arr);
        check(parsed.size() == 5, "Hidden agent must be filtered out, got " + parsed.size());
        check("bot-newer".equals(parsed.get(0).id), "Must sort newest-first");
        check("grp-1".equals(parsed.get(1).id) && parsed.get(1).isGroup, "Group flag must be preserved");
        check("bot-null".equals(parsed.get(4).id) && "".equals(parsed.get(4).preview),
                "JSONObject.NULL preview fields must yield empty string, got: " + parsed.get(4).preview);

        ConversationDeleteHelper.AgentEntry byHint = ConversationDeleteHelper.matchRowAgent(parsed, "Wrong Name", "", "agent-row-bot-older");
        check(byHint != null && "bot-older".equals(byHint.id), "testIdHint exact ID match must win");

        ConversationDeleteHelper.AgentEntry dup = ConversationDeleteHelper.matchRowAgent(parsed, "Planner", "Sprint road...", "");
        check(dup != null && "bot-newer".equals(dup.id), "Duplicate name must disambiguate via preview");

        ConversationDeleteHelper.AgentEntry ambig = ConversationDeleteHelper.matchRowAgent(parsed, "Planner", "", "");
        check(ambig == null, "Ambiguous duplicate without preview must return null (falls back to multi-select)");

        ConversationDeleteHelper.AgentEntry ci = ConversationDeleteHelper.matchRowAgent(parsed, "design squad", "", "");
        check(ci != null && "grp-1".equals(ci.id), "Case-insensitive name match must work");

        ConversationDeleteHelper.AgentEntry ellip = ConversationDeleteHelper.matchRowAgent(parsed, "Very Long Assistant\\u2026", "", "");
        check(ellip != null && "bot-long".equals(ellip.id), "Ellipsized prefix match must work");

        check(ConversationDeleteHelper.isCandidateRowGeometry(118f, 411f, 80f), "Realistic Bots List row geometry must match");
        check(!ConversationDeleteHelper.isCandidateRowGeometry(40f, 411f, 80f), "Header region must be rejected");
        check(!ConversationDeleteHelper.isCandidateRowGeometry(120f, 120f, 80f), "Narrow chip/button must be rejected");
        check(!ConversationDeleteHelper.isCandidateRowGeometry(120f, 411f, 220f), "Oversized card must be rejected");

        System.out.println("CONV_DELETE_JVM_OK");
    }
}
`);
    cp.execFileSync('javac', [
      '--release', '17', '-encoding', 'UTF-8',
      '-cp', `${jsonShimClasses}:${appClasses}:${stubClasses}:${androidJar}`,
      '-d', testClasses,
      harnessJava,
    ]);
    const out = cp.execFileSync('java', [
      '-cp', `${jsonShimClasses}:${testClasses}:${appClasses}:${stubClasses}:${androidJar}`,
      'dev.rokbot.nativeapp.VerifyConvDelete',
    ], { encoding: 'utf8' });
    assert.ok(out.includes('CONV_DELETE_JVM_OK'), out);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Android RokBotBootstrap and ConversationDeleteSheet wire long-press delete + multi-select', () => {
  const boot = fs.readFileSync(path.join(SRC, 'RokBotBootstrap.java'), 'utf8');
  const helper = fs.readFileSync(path.join(SRC, 'ConversationDeleteHelper.java'), 'utf8');
  const sheet = fs.readFileSync(path.join(SRC, 'ConversationDeleteSheet.java'), 'utf8');
  assert.match(boot, /ConversationDeleteHelper\.findBotsListRowAtPoint/);
  assert.match(boot, /ConversationDeleteSheet\.showRowActions/);
  assert.match(sheet, /HostApiClient\.deleteAgents/);
  assert.match(sheet, /showMultiSelect/);
  assert.match(boot, /isInBotProfileScreen/);
  // Must traverse deep RN Fabric trees (> 24 levels, > 320 nodes) rather than capping shallowly.
  assert.doesNotMatch(helper, /depth > 18 \|\| visited\[0\] >= 320/);
  assert.doesNotMatch(helper, /depth > 24/);
});
