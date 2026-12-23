import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

// Exercise the actual typed request client and display policy without a live
// provider, production credentials, browser storage, or deployed backend.
async function importSource(path) {
  const code = await readFile(new URL(path, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}

const values = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  setItem: (key, value) => values.set(key, String(value)),
  getItem: key => values.get(key) ?? null,
  removeItem: key => values.delete(key),
} });
const { api, setTokens } = await importSource('../src/api.ts');
const display = await importSource('../src/components/transcription-display.ts');
const requests = [];
globalThis.fetch = async (url, options) => {
  requests.push({ url, options });
  return new Response(JSON.stringify({ text: 'Synthetic fixture', configured: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
setTokens('fixture-access', 'fixture-refresh', 'fixture-tenant');

test('employee pairing requests are authenticated, scoped and never cached', async () => {
  await api.createEnrollmentCode('employee-fixture');
  const { url, options } = requests.at(-1);
  assert.equal(url, '/v1/devices/enrollment-code');
  assert.equal(options.method, 'POST');
  assert.equal(options.cache, 'no-store');
  assert.equal(options.headers.get('Authorization'), 'Bearer fixture-access');
  assert.equal(options.headers.get('X-Tenant-Id'), 'fixture-tenant');
  assert.deepEqual(JSON.parse(options.body), { employeeId: 'employee-fixture' });
});

test('device revocation targets one ID and retains the authenticated tenant', async () => {
  await api.revokeDevice('device-fixture');
  const { url, options } = requests.at(-1);
  assert.equal(url, '/v1/devices/device-fixture');
  assert.equal(options.method, 'DELETE');
  assert.equal(options.headers.get('X-Tenant-Id'), 'fixture-tenant');
  assert.equal(options.cache, 'no-store');
});

test('transcription search uses authenticated POST JSON, not URL keyword', async () => {
  const search = 'private synthetic search fixture';
  await api.listTranscriptions({ limit: 25, offset: 0, search, language: 'ur', minDurationSeconds: 181 });
  const { url, options } = requests.at(-1);
  assert.equal(url, '/v1/transcriptions/query');
  assert.equal(options.method, 'POST');
  assert.equal(options.cache, 'no-store');
  assert.equal(options.headers.get('Authorization'), 'Bearer fixture-access');
  assert.equal(options.headers.get('X-Tenant-Id'), 'fixture-tenant');
  assert.equal(JSON.parse(options.body).search, search);
  assert.equal(JSON.parse(options.body).minDurationSeconds, 181);
});

test('replacement key is only in a secure settings request body, not storage or URL', async () => {
  const key = 'synthetic-do-not-store-test-key';
  await api.saveTranscriptionSettings({ apiKey: key });
  const { url, options } = requests.at(-1);
  assert.equal(url, '/v1/transcriptions/settings');
  assert.equal(options.method, 'PUT');
  assert.equal(JSON.parse(options.body).apiKey, key);
  assert.ok(![...values.values()].some(value => value.includes(key)));
});

test('manual provider requests require an explicit acknowledgment', async () => {
  await api.queueCallTranscription('call-fixture');
  assert.equal(requests.at(-1).url, '/v1/transcriptions/call/call-fixture');
  assert.deepEqual(JSON.parse(requests.at(-1).options.body), { acknowledgeProviderRequest: true });
  await api.testTranscriptionConnection();
  assert.deepEqual(JSON.parse(requests.at(-1).options.body), { acknowledgeProviderRequest: true });
  await api.retryTranscriptionJob('job-fixture');
  assert.equal(requests.at(-1).url, '/v1/transcriptions/jobs/job-fixture/retry');
  assert.deepEqual(JSON.parse(requests.at(-1).options.body), { acknowledgeProviderRequest: true });
});

test('recording and export use scoped call URLs and exact job version', async () => {
  await api.getCallRecordingBlob('call-fixture');
  assert.equal(requests.at(-1).url, '/v1/transcriptions/call/call-fixture/recording');
  assert.equal(requests.at(-1).options.cache, 'no-store');
  await api.getCallTranscription('call-fixture', undefined, 'job-fixture');
  assert.equal(requests.at(-1).url, '/v1/transcriptions/call/call-fixture?jobId=job-fixture');
  await api.exportCallTranscript('call-fixture', 'job-fixture');
  assert.equal(requests.at(-1).url, '/v1/transcriptions/call/call-fixture/export?jobId=job-fixture');
});

test('manual corrections use explicit acknowledgement, version, replay ID and a no-store request body', async () => {
  const text = 'Synthetic human-corrected fixture متن';
  const input = { jobId: 'job-fixture', requestId: 'request-fixture', expectedVersion: 2, text };
  await api.correctTranscript('call-fixture', input);
  const { url, options } = requests.at(-1);
  assert.equal(url, '/v1/transcriptions/call/call-fixture/corrections');
  assert.equal(options.cache, 'no-store');
  assert.equal(options.method, 'POST');
  assert.deepEqual(JSON.parse(options.body), {...input,acknowledgeCorrection:true});
  assert.ok(!url.includes(text));
  assert.ok(![...values.values()].some(value => value.includes(text)));
});

test('correction history and export select the exact revision without transcript text in URLs', async () => {
  await api.listTranscriptCorrections('call-fixture','job-fixture',10);
  assert.equal(requests.at(-1).url,'/v1/transcriptions/call/call-fixture/corrections?jobId=job-fixture&limit=10&offset=10');
  await api.getTranscriptCorrection('call-fixture','job-fixture','correction-fixture');
  assert.equal(requests.at(-1).url,'/v1/transcriptions/call/call-fixture/corrections/correction-fixture?jobId=job-fixture');
  assert.equal(requests.at(-1).options.cache,'no-store');
  await api.exportCallTranscript('call-fixture','job-fixture',{correctionId:'correction-fixture'});
  assert.equal(requests.at(-1).url,'/v1/transcriptions/call/call-fixture/export?jobId=job-fixture&correctionId=correction-fixture');
  await api.exportCallTranscript('call-fixture','job-fixture',{source:'original'});
  assert.equal(requests.at(-1).url,'/v1/transcriptions/call/call-fixture/export?jobId=job-fixture&source=original');
});

test('display policy is fail-closed for unknown roles or error diagnostics', () => {
  assert.equal(display.canManageTranscriptions('agent'), false);
  assert.equal(display.canManageTranscriptions('owner'), true);
  assert.equal(display.canViewTranscriptions('manager'), true);
  assert.equal(display.canViewTranscriptions('viewer'), false);
  const providerDiagnostic = 'provider error: confidential synthetic diagnostic';
  assert.ok(!display.reasonLabel(providerDiagnostic).includes(providerDiagnostic));
  assert.equal(display.displayDuration(181), '3:01');
  assert.equal(display.displayDuration(180), '3:00');
  assert.equal(display.displayDuration(3601), '1:00:01');
  assert.equal(display.displayDuration(undefined), '—');
});
