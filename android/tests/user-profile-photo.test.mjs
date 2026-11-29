import assert from 'node:assert/strict';
import cp from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Account avatar, Android 1.27 avatar page's Done (Hermes 1.27: setGrokBotUserProfileSelfie ->
// GetGrokBotUserProfile / SetGrokBotUserProfilePhoto; the side panel behind Generate). No interceptor
// mapped these RPCs, so they reached the Host unchanged and were answered 404: the profile read left
// the avatar page's selfie state "unreadable", and Done closed the panel without saving anything and
// without a word. Each interceptor now forwards them to the Host profile (/local/profile), which is
// the same record the web/desktop profile edits, so the avatar really is saved.
const NATIVE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIR = path.join(NATIVE_ROOT, 'companion/src/main/java/dev/rokbot/nativeapp');
const GET_RPC = '/aiserver.v1.GrokBotService/GetGrokBotUserProfile';
const SET_RPC = '/aiserver.v1.GrokBotService/SetGrokBotUserProfilePhoto';

const INTERCEPTORS = {
  'R8OkHttpInterceptor127.java': { body: 'request.a()', method: 'g' },
  'R8OkHttpInterceptor126.java': { body: 'request.a()', method: 'g' },
  'R8OkHttpInterceptor.java': { body: 'request.a()', method: 'g' },
  'NetworkInterceptor.java': { body: 'request.body()', method: 'method' },
};

for (const [name, interceptor] of Object.entries(INTERCEPTORS)) {
  test(`${name} forwards the account avatar RPCs to the Host profile`, () => {
    const source = fs.readFileSync(path.join(SOURCE_DIR, name), 'utf8');
    assert.match(source, /boolean isUserProfile = GatewayEndpointRouter\.rewriteUserProfilePath\(path\) != null;/);
    // Unpaired: answered on the device, never sent to the cloud.
    const flags = source.match(/\(isVoiceMint \|\| [^)]*\)/g) ?? [];
    assert.equal(flags.filter(list => list.includes('isUserProfile')).length, 2,
      'token check and no-Host fallback both cover the avatar RPCs');
    assert.match(source, /String rewrittenPath = GatewayEndpointRouter\.rewriteUserProfilePath\(path\);/);
    const branch = source.indexOf('} else if (isUserProfile) {');
    assert.ok(branch > 0, 'maps the RPCs onto the Host profile');
    const block = source.slice(branch, source.indexOf('} else if (observedRaw', branch));
    // Reading the profile is a GET; saving the avatar is a POST of the selfie the panel rendered.
    assert.match(block, new RegExp(`${interceptor.method}\\("GET", null\\)`));
    assert.match(block, /GatewayEndpointRouter\.userProfilePhotoBody\(\s*readRequestBodyBytes\(/);
    assert.match(block, /MAX_PROFILE_PHOTO_BYTES/);
    assert.match(block, /createJsonRequestBody\(new String\(photoBody, StandardCharsets\.UTF_8\)\)/);
    assert.match(block, /jsonErrorResponse\(request, 400,/);
    assert.ok(source.indexOf('rewriteUserProfilePath(path)') < branch, 'uses the rewritten Host path');
  });
}

test('GatewayEndpointRouter maps the avatar RPCs onto /local/profile', () => {
  const source = fs.readFileSync(path.join(SOURCE_DIR, 'GatewayEndpointRouter.java'), 'utf8');
  assert.match(source, new RegExp(`USER_PROFILE_RPC = "${GET_RPC.replace(/[./]/g, '\\$&')}"`));
  assert.match(source, new RegExp(`USER_PROFILE_PHOTO_RPC = "${SET_RPC.replace(/[./]/g, '\\$&')}"`));
  assert.match(source, /if \(USER_PROFILE_RPC\.equals\(path\)\) return "\/local\/profile";/);
  assert.match(source, /if \(USER_PROFILE_PHOTO_RPC\.equals\(path\)\) return "\/local\/profile\/photo";/);
  assert.match(source, /USER_PROFILE_SELFIE_KIND = "GROK_BOT_USER_PROFILE_PHOTO_KIND_SELFIE"/);
});

test('the committed companion dex contains the avatar RPC mapping', () => {
  const dex = fs.readFileSync(path.join(NATIVE_ROOT, 'bin/classes2.dex'));
  assert.ok(dex.includes(Buffer.from(GET_RPC)), 'GetGrokBotUserProfile path');
  assert.ok(dex.includes(Buffer.from(SET_RPC)), 'SetGrokBotUserProfilePhoto path');
  assert.ok(dex.includes(Buffer.from('/local/profile')), 'Host path');
  assert.ok(dex.includes(Buffer.from('userProfilePhotoBody')), 'photo body reader');
});

test('rewriteUserProfilePath and the photo body (JVM)', t => {
  const sdk = [process.env.ANDROID_HOME, path.join(os.homedir(), 'Library/Android/sdk')]
    .find(dir => dir && fs.existsSync(path.join(dir, 'platforms/android-36/android.jar')));
  const javac = ['javac', '/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/javac']
    .find(bin => { try { return cp.spawnSync(bin, ['-version']).status === 0; } catch { return false; } });
  if (!sdk || !javac) return t.skip('Android SDK (android-36) and a JDK are required');
  const java = javac.endsWith('javac') ? javac.slice(0, -1) : 'java';
  const androidJar = path.join(sdk, 'platforms/android-36/android.jar');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-user-profile-rpc-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const files = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.java')) files.push(full);
    }
  };
  walk(path.join(NATIVE_ROOT, 'companion/compile-stubs/src/main/java'));
  walk(path.join(NATIVE_ROOT, 'companion/src/main/java'));
  // android.jar's org.json only throws "Stub!": run the harness on the platform's own org.json
  // (AOSP libcore sources, stamped with the API 36 android.jar), the parser the device uses.
  const jsonSrc = path.join(tmp, 'aosp-json/src');
  const ok = cp.spawnSync('git', ['clone', '--depth', '1', '--filter=blob:none', '--sparse', 'https://android.googlesource.com/platform/libcore', jsonSrc], { stdio: 'ignore' });
  if (ok.status !== 0) return t.skip('AOSP libcore sources are required for the JVM org.json harness');
  cp.execFileSync('git', ['-C', jsonSrc, 'sparse-checkout', 'set', 'json/src/main/java'], { stdio: 'ignore' });
  const jsonSources = fs.readdirSync(path.join(jsonSrc, 'json/src/main/java/org/json'))
    .filter(name => name.endsWith('.java')).map(name => path.join(jsonSrc, 'json/src/main/java/org/json', name));
  for (const file of jsonSources) {
    const source = fs.readFileSync(file, 'utf8')
      .replace(/^import (static )?android\.[^\n]*\n/gm, '')
      .replace(/^import libcore\.[^\n]*\n/gm, '')
      .replace(/@(NonNull|Nullable|SystemApi\([^)]*\)|UnsupportedAppUsage|FlaggedApi\([^)]*\)|SystemApi)/g, '')
      .replace(/<@(NonNull|Nullable) /g, '<');
    fs.writeFileSync(file, source);
  }
  // AOSP's libcore helper (org.json.JSON in the platform build), kept minimal for this harness.
  fs.writeFileSync(path.join(jsonSrc, 'json/src/main/java/org/json/JSON.java'), `package org.json;
class JSON {
    static double checkDouble(double d) { return d; }
    static Boolean toBoolean(Object v) { return v instanceof Boolean ? (Boolean) v : null; }
    static Double toDouble(Object v) { return v instanceof Number ? ((Number) v).doubleValue() : null; }
    static Integer toInteger(Object v) { Double d = toDouble(v); return d == null || d != d.doubleValue() ? null : d.intValue(); }
    static Long toLong(Object v) { Double d = toDouble(v); return d == null || d != d.doubleValue() ? null : d.longValue(); }
    static String toString(Object v) { return v instanceof String ? (String) v : null; }
    static JSONException typeMismatch(Object actual, String requiredType) { return new JSONException("Value cannot be converted to " + requiredType); }
    static JSONException typeMismatch(Object name, Object actual, String requiredType) { return typeMismatch(actual, requiredType); }
}
`);

  cp.execFileSync(javac, ['--release', '17', '-encoding', 'UTF-8', '-cp', androidJar, '-d', path.join(tmp, 'json-classes'), ...jsonSources], { stdio: 'pipe' });
  const harnessDir = path.join(tmp, 'src/dev/rokbot/nativeapp');
  fs.mkdirSync(harnessDir, { recursive: true });
  const harness = path.join(harnessDir, 'UserProfilePhotoHarness.java');
  fs.writeFileSync(harness, `package dev.rokbot.nativeapp;

import java.nio.charset.StandardCharsets;

public class UserProfilePhotoHarness {
    static void check(boolean c, String m) { if (!c) throw new AssertionError(m); }
    static byte[] json(String s) { return s.getBytes(StandardCharsets.UTF_8); }
    static String body(String kind, String imageDataUrl) { return "{\\"kind\\":\\"" + kind + "\\",\\"imageDataUrl\\":\\"" + imageDataUrl + "\\"}"; }
    public static void main(String[] a) throws Exception {
        check("/local/profile".equals(GatewayEndpointRouter.rewriteUserProfilePath("${GET_RPC}")), "GET profile");
        check("/local/profile/photo".equals(GatewayEndpointRouter.rewriteUserProfilePath("${SET_RPC}")), "save photo");
        check(GatewayEndpointRouter.rewriteUserProfilePath("/aiserver.v1.AiService/RunGenerateImage") == null, "other RPCs untouched");

        String png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
        byte[] photo = json(body(GatewayEndpointRouter.USER_PROFILE_SELFIE_KIND, png));
        check(java.util.Arrays.equals(photo, GatewayEndpointRouter.userProfilePhotoBody(photo)), "the selfie reaches the Host unchanged");
        check(java.util.Arrays.equals(json(body(GatewayEndpointRouter.USER_PROFILE_SELFIE_KIND, "")),
                GatewayEndpointRouter.userProfilePhotoBody(json(body(GatewayEndpointRouter.USER_PROFILE_SELFIE_KIND, "")))), "empty clears");
        check(GatewayEndpointRouter.userProfilePhotoBody(json(body("OTHER", png))) == null, "other kinds are rejected");
        check(GatewayEndpointRouter.userProfilePhotoBody(json(body(GatewayEndpointRouter.USER_PROFILE_SELFIE_KIND, "https://x/a.png"))) == null, "only data URLs");
        check(GatewayEndpointRouter.userProfilePhotoBody(json("{\\"kind\\":\\"" + GatewayEndpointRouter.USER_PROFILE_SELFIE_KIND + "\\"}")) == null, "missing photo");
        check(GatewayEndpointRouter.userProfilePhotoBody(json("not json")) == null, "unreadable body");
        check(GatewayEndpointRouter.userProfilePhotoBody(null) == null, "empty body");
        System.out.println("USER_PROFILE_PHOTO_OK");
    }
}
`);
  cp.execFileSync(javac, ['--release', '17', '-encoding', 'UTF-8', '-cp', androidJar, '-d', path.join(tmp, 'classes'), ...files, harness], { stdio: 'pipe' });
  const result = cp.execFileSync(java, ['-cp', `${path.join(tmp, 'classes')}:${path.join(tmp, 'json-classes')}:${androidJar}`,
    'dev.rokbot.nativeapp.UserProfilePhotoHarness'], { encoding: 'utf8' });
  assert.match(result, /USER_PROFILE_PHOTO_OK/);
});
