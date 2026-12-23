const BASE = '/v1';

export type TranscriptionLanguage = 'ur' | 'en' | 'pa';
export type TranscriptionStatus = 'queued' | 'processing' | 'completed' | 'retryable_failure' | 'permanent_failure' | 'needs_review' | 'cancelled' | 'skipped' | 'disabled' | 'quota_exceeded';
export type TranscriptionSettings = {
  provider: 'cartesia'; model: 'ink-whisper'; language: TranscriptionLanguage;
  enabled: boolean; automaticEnabled: boolean; consentConfirmed: boolean;
  thresholdSeconds: number; monthlyLimitSeconds: number; configured: boolean; verified: boolean;
  verifiedAt: string | null; configuredAt: string | null; automaticSince: string | null;
  usedSeconds: number; reservedSeconds: number;
  featureEnabled?: boolean;
};
export type TranscriptionSettingsUpdate = Partial<Pick<TranscriptionSettings, 'language' | 'enabled' | 'automaticEnabled' | 'consentConfirmed' | 'thresholdSeconds' | 'monthlyLimitSeconds'>> & { apiKey?: string; acknowledgeAutomaticPilot?: boolean };
export type TranscriptWord = { word: string; start: number; end: number };
export type TranscriptionRow = {
  id: string; callId: string; recordingId: string | null; status: TranscriptionStatus; reason: string | null;
  language: TranscriptionLanguage; model: string; revision?: number; durationSeconds: number; createdAt: string; updatedAt: string;
  callOccurredAt?: string; remoteNumberLast4?: string | null; employeeName?: string | null; employeeId?: string | null; teamId?: string | null;
};
export type TranscriptJob = Pick<TranscriptionRow, 'id' | 'callId' | 'recordingId' | 'status' | 'reason' | 'language' | 'model' | 'revision' | 'createdAt' | 'updatedAt'> & { text?: string | null; originalText?: string | null; correctionVersion?: number; correctionId?: string | null; correctedAt?: string | null; words?: TranscriptWord[] | null; providerRequestId?: string | null; canRetry?: boolean };
export type TranscriptCorrection = { id: string; version: number; createdAt: string; correctedBy: string; correctedByName?: string | null; text: string };
export type TranscriptCorrectionMetadata = Omit<TranscriptCorrection, 'text'>;
export type CallTranscription = { eligible: boolean; reason: string | null; job: TranscriptJob | null; hasRecording: boolean; featureEnabled: boolean };
export type TranscriptionList = { data: TranscriptionRow[]; total: number; limit: number; offset: number; summary: { queued: number; processing: number; completed: number; failed: number; skipped: number }; employeeOptions?: { id: string; name: string }[]; teamOptions?: { id: string; name: string }[] };
export type TranscriptionFilters = { limit: number; offset: number; status?: string; search?: string; from?: string; to?: string; employeeId?: string; teamId?: string; language?: TranscriptionLanguage; minDurationSeconds?: number; maxDurationSeconds?: number };

let accessToken: string | null = localStorage.getItem('access_token');
let refreshToken: string | null = localStorage.getItem('refresh_token');
let tenantId: string | null = localStorage.getItem('tenant_id');
let refreshInFlight: Promise<boolean> | null = null;

export function setTokens(access: string, refresh: string, tenant: string) {
  if (!access || !refresh || !tenant) throw new Error('Incomplete authentication response');
  accessToken = access;
  refreshToken = refresh;
  tenantId = tenant;
  localStorage.setItem('access_token', access);
  localStorage.setItem('refresh_token', refresh);
  localStorage.setItem('tenant_id', tenant);
}

export function clearTokens() {
  accessToken = refreshToken = tenantId = null;
  localStorage.removeItem('access_token');
  localStorage.removeItem('refresh_token');
  localStorage.removeItem('tenant_id');
  localStorage.removeItem('user_role');
}

export function isLoggedIn() {
  return !!accessToken && !!tenantId;
}

async function refreshSession(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  const originalRefresh = refreshToken;
  const originalTenant = tenantId;
  if (!originalRefresh || !originalTenant) return false;
  refreshInFlight = (async () => {
    const rr = await fetch(`${BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: originalRefresh }),
    });
    if (refreshToken !== originalRefresh || tenantId !== originalTenant || !rr.ok) return false;
    const data = await rr.json();
    const refreshedTenant = data.tenant?.id ?? data.membership?.tenantId ?? data.tenantId ?? originalTenant;
    if (refreshedTenant !== originalTenant) return false;
    setTokens(data.accessToken, data.refreshToken, originalTenant);
    if (data.membership?.role) localStorage.setItem('user_role', data.membership.role);
    return true;
  })().finally(() => { refreshInFlight = null; });
  return refreshInFlight;
}

async function requestResponse(path: string, opts: RequestInit = {}, authenticated = true): Promise<Response> {
  const send = () => {
    const headers = new Headers(opts.headers);
    if (opts.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    if (authenticated && accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
    if (authenticated && tenantId) headers.set('X-Tenant-Id', tenantId);
    return fetch(`${BASE}${path}`, { ...opts, headers });
  };
  const sentAccess = accessToken;
  const sentTenant = tenantId;
  let res = await send();
  if (authenticated && res.status === 401 && refreshToken && sentTenant === tenantId) {
    if (sentAccess !== accessToken || await refreshSession()) {
      if (tenantId !== sentTenant) throw new Error('Session changed');
      res = await send();
    } else {
      clearTokens();
      window.location.href = '/login';
      throw new Error('Session expired');
    }
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(Array.isArray(body.message) ? body.message.join(', ') : body.message || `HTTP ${res.status}`);
  }
  return res;
}

async function request<T = any>(path: string, opts: RequestInit = {}, authenticated = true): Promise<T> {
  const res = await requestResponse(path, opts, authenticated);
  if (res.status === 204) return undefined as T;
  return res.json();
}

export const api = {
  login: (email: string, password: string) =>
    request<any>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }, false),

  getAnalytics: (range: string = '7d') =>
    request<any>(`/analytics/summary?range=${range}`),

  getCalls: (page = 1, limit = 50) =>
    request<any>(`/calls?page=${page}&limit=${limit}`),

  getCallDetail: (id: string) =>
    request<any>(`/calls/${id}`),

  getTranscriptionSettings: () => request<TranscriptionSettings>('/transcriptions/settings', { cache: 'no-store' }),

  saveTranscriptionSettings: (settings: TranscriptionSettingsUpdate) =>
    request<TranscriptionSettings>('/transcriptions/settings', { method: 'PUT', body: JSON.stringify(settings) }),

  testTranscriptionConnection: () => request<unknown>('/transcriptions/settings/test', { method: 'POST', body: JSON.stringify({ acknowledgeProviderRequest: true }) }),

  disconnectTranscriptionKey: () => request<unknown>('/transcriptions/settings/key', { method: 'DELETE' }),

  listTranscriptions: (filters: TranscriptionFilters, signal?: AbortSignal) =>
    // Search terms may contain confidential transcript content; never put them in URLs.
    request<TranscriptionList>('/transcriptions/query', { method: 'POST', body: JSON.stringify(filters), signal, cache: 'no-store' }),

  getCallTranscription: (callId: string, signal?: AbortSignal, jobId?: string) =>
    request<CallTranscription>(`/transcriptions/call/${encodeURIComponent(callId)}${jobId ? `?jobId=${encodeURIComponent(jobId)}` : ''}`, { signal, cache: 'no-store' }),

  queueCallTranscription: (callId: string) => request<unknown>(`/transcriptions/call/${encodeURIComponent(callId)}`, {
    method: 'POST', body: JSON.stringify({ acknowledgeProviderRequest: true }),
  }),

  retryTranscriptionJob: (jobId: string) => request<unknown>(`/transcriptions/jobs/${encodeURIComponent(jobId)}/retry`, {
    method: 'POST', body: JSON.stringify({ acknowledgeProviderRequest: true }),
  }),

  getCallRecordingBlob: async (callId: string, signal?: AbortSignal) =>
    (await requestResponse(`/transcriptions/call/${encodeURIComponent(callId)}/recording`, { signal, cache: 'no-store' })).blob(),

  exportCallTranscript: (callId: string, jobId?: string, revision?: { correctionId: string } | { source: 'original' }) => {
    const params = new URLSearchParams(jobId ? {jobId} : {});
    if (revision && 'correctionId' in revision) params.set('correctionId', revision.correctionId);
    if (revision && 'source' in revision) params.set('source', revision.source);
    return request<{ text: string }>(`/transcriptions/call/${encodeURIComponent(callId)}/export?${params}`, { cache: 'no-store' });
  },

  listTranscriptCorrections: (callId: string, jobId: string, offset: number, signal?: AbortSignal) =>
    request<{ data: TranscriptCorrectionMetadata[]; total: number; limit: number; offset: number }>(`/transcriptions/call/${encodeURIComponent(callId)}/corrections?${new URLSearchParams({jobId,limit:'10',offset:String(offset)})}`, { signal, cache: 'no-store' }),

  getTranscriptCorrection: (callId: string, jobId: string, correctionId: string, signal?: AbortSignal) =>
    request<TranscriptCorrection>(`/transcriptions/call/${encodeURIComponent(callId)}/corrections/${encodeURIComponent(correctionId)}?${new URLSearchParams({jobId})}`, { signal, cache: 'no-store' }),

  correctTranscript: (callId: string, input: {jobId: string; requestId: string; expectedVersion: number; text: string}) =>
    request<TranscriptCorrectionMetadata>(`/transcriptions/call/${encodeURIComponent(callId)}/corrections`, { method:'POST', body:JSON.stringify({...input,acknowledgeCorrection:true}), cache:'no-store' }),

  getEmployees: (limit = 50, offset = 0, teamId?: string) => {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (teamId) params.set('teamId', teamId);
    return request<any>(`/employees?${params.toString()}`);
  },

  createEmployee: (data: any) =>
    request<any>('/employees/invite', { method: 'POST', body: JSON.stringify(data), cache: 'no-store' }),

  updateEmployee: (id: string, data: any) =>
    request<any>(`/employees/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),

  getTeams: () =>
    request<any>('/teams'),

  createTeam: (data: any) =>
    request<any>('/teams', { method: 'POST', body: JSON.stringify(data) }),

  getDevices: (limit = 50, offset = 0) =>
    request<any>(`/devices?limit=${limit}&offset=${offset}`),

  createEnrollmentCode: (employeeId: string) =>
    request<{ code: string; expiresAt: string }>('/devices/enrollment-code', {
      method: 'POST', body: JSON.stringify({ employeeId }), cache: 'no-store',
    }),

  revokeDevice: (deviceId: string) => request<{ deviceId: string; status: string }>(`/devices/${encodeURIComponent(deviceId)}`, {
    method: 'DELETE', cache: 'no-store',
  }),

  getWebhooks: () =>
    request<any>('/webhooks'),

  createWebhook: (data: any) =>
    request<any>('/webhooks', { method: 'POST', body: JSON.stringify(data) }),

  deleteWebhook: (id: string) =>
    request<any>(`/webhooks/${id}`, { method: 'DELETE' }),

  getApiKeys: () =>
    request<any>('/api-keys'),

  getDispositions: () =>
    request<any>('/dispositions'),

  getRecordingBlob: async (recordingId: string, signal?: AbortSignal) =>
    (await requestResponse(`/recordings/${encodeURIComponent(recordingId)}/stream`, { signal })).blob(),

  getPlans: () =>
    request<any>('/billing/plans'),

  getSubscription: async () => {
    const payload = await (await requestResponse('/billing/subscription')).text();
    return payload.trim() ? JSON.parse(payload) : null;
  },

  getTenants: () =>
    request<any>('/tenants'),

  getContacts: (search?: string, limit = 50, offset = 0) => {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (search) params.set('search', search);
    return request<any>(`/contacts?${params.toString()}`);
  },

  createContact: (data: { displayName: string; phoneE164: string; company?: string }) =>
    request<any>('/contacts', { method: 'POST', body: JSON.stringify(data) }),

  exportCallsCsv: async (from?: string, to?: string) => {
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const qs = params.toString();
    return (await requestResponse(`/calls/export/csv${qs ? `?${qs}` : ''}`)).blob();
  },

  getTeamDrilldown: (teamId: string, from?: string, to?: string) => {
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const qs = params.toString();
    return request<any>(`/reports/team/${teamId}${qs ? `?${qs}` : ''}`);
  },

  getEmployeeReport: (employeeId: string, from?: string, to?: string) => {
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const qs = params.toString();
    return request<any>(`/reports/employee/${employeeId}${qs ? `?${qs}` : ''}`);
  },

  getWebhookDeliveries: (endpointId: string, limit = 50, offset = 0) =>
    request<any>(`/webhooks/${endpointId}/deliveries?limit=${limit}&offset=${offset}`),

  retryWebhookDelivery: (endpointId: string, deliveryId: string) =>
    request<any>(`/webhooks/${endpointId}/deliveries/${deliveryId}/retry`, { method: 'POST' }),

  createApiKey: (data: { name: string; scopes: string[] }) =>
    request<any>('/api-keys', { method: 'POST', body: JSON.stringify(data) }),

  listApiKeys: () =>
    request<any>('/api-keys'),

  revokeApiKey: (id: string) =>
    request<any>(`/api-keys/${id}`, { method: 'DELETE' }),

  getUserRole: (): string | null => localStorage.getItem('user_role'),
  setUserRole: (role: string) => localStorage.setItem('user_role', role),
};
