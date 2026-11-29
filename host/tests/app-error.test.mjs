import assert from 'node:assert/strict';
import test from 'node:test';

import { APP_ERROR_CODES, appErrorMessage, requestLanguage, sendAppError } from '../server/app-error.mjs';

// The Android companion shows `x-rokbot-error`'s copy (and `error.error` on a page snackbar) instead
// of its English retry line: every failure the phone can hit needs a sentence in both languages.

test('every app error code has Chinese and English copy', () => {
  for (const code of APP_ERROR_CODES) {
    const zh = appErrorMessage(code, 'zh-CN,zh;q=0.9');
    const en = appErrorMessage(code, 'en-US,en;q=0.9');
    assert.ok(zh && en && zh !== en, code);
    assert.match(zh, /[\u4e00-\u9fff]/, `${code} is not Chinese`);
    assert.doesNotMatch(en, /[\u4e00-\u9fff]/, `${code} is not English`);
  }
  assert.equal(appErrorMessage('not-a-code', 'en'), appErrorMessage('failed', 'en'));
});

test('the client language wins; the Host default is Chinese', () => {
  assert.equal(requestLanguage('en-US'), 'en');
  assert.equal(requestLanguage('EN'), 'en');
  assert.equal(requestLanguage('zh-CN,zh;q=0.9,en;q=0.8'), 'zh');
  assert.equal(requestLanguage(undefined), 'zh');
  assert.equal(requestLanguage('*'), 'zh');
});

test('sendAppError answers the legacy { error: { error, code } } body with the copy headers', () => {
  const response = () => {
    const out = { status: null, headers: {}, body: '' };
    return Object.assign(out, {
      setHeader: (name, value) => { out.headers[name] = value; },
      writeHead: (status, headers) => { out.status = status; Object.assign(out.headers, headers); },
      end: body => { out.body = JSON.parse(body); },
    });
  };
  const request = { headers: { 'accept-language': 'en-GB' } };
  const notFound = response();
  sendAppError(request, notFound, Object.assign(new Error('别的说明'), { status: 404 }));
  assert.equal(notFound.status, 404);
  assert.equal(notFound.headers['x-rokbot-error'], 'not-found');
  assert.equal(notFound.body.error.code, 'not-found');
  assert.equal(notFound.body.error.error, '别的说明', 'the Host reason is kept');

  // An avatar rejection keeps its own code and answers with the localized copy when it has no text.
  const limited = response();
  sendAppError({ headers: { 'accept-language': 'zh-CN' } }, limited, Object.assign(new Error(''), { status: 400, appCode: 'avatar-not-configured' }));
  assert.equal(limited.headers['x-rokbot-error'], 'avatar-not-configured');
  assert.match(limited.body.error.error, /媒体服务/);

  const crashed = response();
  sendAppError(request, crashed, new Error('boom'));
  assert.equal(crashed.status, 500);
  assert.equal(crashed.headers['x-rokbot-error'], 'failed');
});
