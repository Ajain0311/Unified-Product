import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import './dispdata.css';

// Use same-origin /api so Nginx proxies directly without cross-origin CORS preflights.
const API_ORIGIN = '';
const API_BASE = `${API_ORIGIN}/api`;
const TOKEN_KEY = 'rj09_dispdata_jwt';
const THEME_KEY = 'rj09_dispdata_theme';

const HIGH_RISK_TABLES = new Set([
  'users',
  'payments',
  'food_orders',
  'rides',
  'user_roles',
  'roles',
  'hotel_settlement_batches',
  'marketplace_commission_ledgers',
]);

interface AuthUser {
  id?: number;
  userId?: number;
  fullName?: string;
  email?: string;
  mobileNumber?: string;
  roles?: string[];
  isTotpEnabled?: boolean;
}

interface TotpSetup {
  secretKey: string;
  qrCodeUri: string;
  recoveryCodes: string[];
  accountLabel: string;
  issuer: string;
}

interface TableMeta {
  name: string;
  group: string;
  rowCount: number;
  primaryKey: string | null;
  readOnly: boolean;
  compositePrimaryKey: boolean;
}

interface ColumnMeta {
  name: string;
  dataType: string;
  udtName: string;
  isNullable: boolean;
  isPrimaryKey: boolean;
  hasDefault: boolean;
  isIdentity: boolean;
  isGenerated: boolean;
  maxLength: number | null;
  isSensitiveHidden: boolean;
  isReadOnly: boolean;
}

interface RowsResponse {
  table: string;
  readOnly: boolean;
  primaryKey: string | null;
  columns: ColumnMeta[];
  hiddenColumns: string[];
  rows: Record<string, unknown>[];
  totalCount: number;
  page: number;
  pageSize: number;
  sortBy: string;
  sortDir: 'asc' | 'desc';
}

interface OverviewData {
  database: string;
  databaseSize: string;
  tableCount: number;
  environment: string;
  version: string;
  counts: Record<string, number>;
}

interface ToastItem {
  id: number;
  kind: 'ok' | 'bad' | 'info';
  text: string;
}

const GROUP_ORDER = [
  'Marketplace',
  'Food & Bars',
  'Rides & Drivers',
  'Finance',
  'Users & Auth',
  'Other Modules',
  'Content & Config',
  'System',
];

function prettyLabel(name: string): string {
  return name
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function isDocImageUrl(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  const m = trimmed.match(/^(?:https?:\/\/[^/]+)?(\/api\/documents\/[^/?#]+\/(?:image|thumb))$/i);
  if (m) return `${API_ORIGIN}${m[1]}`;
  if (/^https?:\/\/.+\.(?:jpg|jpeg|png|webp|gif)(?:\?.*)?$/i.test(trimmed)) return trimmed;
  return null;
}

function toThumbUrl(url: string): string {
  return url.replace(/(\/api\/documents\/[^/?#]+)\/image(?=$|[?#])/i, '$1/thumb');
}

function isCurrencyCol(colName: string): boolean {
  return /(price|fare|amount|total|fee|proceeds|rate|sales|discount|subtotal|tip)/i.test(colName) &&
    !/percent|count|id/i.test(colName);
}

function formatDateTime(val: string): string {
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

function statusTone(val: string): 'ok' | 'warn' | 'bad' | 'accent' {
  const u = val.toUpperCase();
  if (['ACTIVE', 'COMPLETED', 'DELIVERED', 'PAID', 'APPROVED', 'ACCEPTED', 'CONFIRMED', 'SETTLED', 'READY', 'CLEAR'].includes(u)) return 'ok';
  if (['PENDING', 'PENDING_DUES', 'IN_PROGRESS', 'PREPARING', 'ASSIGNED', 'ARRIVING', 'USED', 'LIKE_NEW'].includes(u)) return 'warn';
  if (['CANCELLED', 'REJECTED', 'FAILED', 'REMOVED', 'FLAGGED', 'EXPIRED', 'DELETED', 'BLOCKED'].includes(u)) return 'bad';
  return 'accent';
}

function csvEscape(v: unknown): string {
  if (v == null) return '';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export const DispDataPage: React.FC = () => {
  const [lightMode, setLightMode] = useState<boolean>(() => localStorage.getItem(THEME_KEY) === 'light');
  const [token, setToken] = useState<string>(() => sessionStorage.getItem(TOKEN_KEY) || '');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(() => Boolean(sessionStorage.getItem(TOKEN_KEY)));

  // Login / MFA Enrollment
  const [identifier, setIdentifier] = useState('aditya@zupify.app');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [recoveryInput, setRecoveryInput] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  const [enrollmentToken, setEnrollmentToken] = useState('');
  const [totpSetup, setTotpSetup] = useState<TotpSetup | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [confirmOtp, setConfirmOtp] = useState('');
  const [savedCodesAck, setSavedCodesAck] = useState(false);

  // Studio State
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [tables, setTables] = useState<TableMeta[]>([]);
  const [tableFilter, setTableFilter] = useState('');
  const [activeTable, setActiveTable] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [rowsData, setRowsData] = useState<RowsResponse | null>(null);
  const [loadingRows, setLoadingRows] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [searchDraft, setSearchDraft] = useState('');
  const [searchApplied, setSearchApplied] = useState('');
  const [sortBy, setSortBy] = useState('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Drawer / Modal / Lightbox
  const [editorMode, setEditorMode] = useState<'create' | 'edit' | null>(null);
  const [editingPk, setEditingPk] = useState<string | null>(null);
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [nullFlags, setNullFlags] = useState<Record<string, boolean>>({});
  const [savingRow, setSavingRow] = useState(false);
  const [editorError, setEditorError] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<{ pk: string; preview: Record<string, unknown> } | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingRow, setDeletingRow] = useState(false);

  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastIdRef = useRef(1);

  const pushToast = useCallback((kind: 'ok' | 'bad' | 'info', text: string) => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const toggleTheme = () => {
    setLightMode((prev) => {
      const next = !prev;
      localStorage.setItem(THEME_KEY, next ? 'light' : 'dark');
      return next;
    });
  };

  const logout = useCallback((msg?: string) => {
    sessionStorage.removeItem(TOKEN_KEY);
    setToken('');
    setUser(null);
    setOverview(null);
    setTables([]);
    setRowsData(null);
    setActiveTable(null);
    setEnrollmentToken('');
    setTotpSetup(null);
    setQrDataUrl('');
    setTotpCode('');
    setPassword('');
    if (msg) setAuthError(msg);
  }, []);

  const apiFetch = useCallback(
    async <T = unknown,>(path: string, init: RequestInit = {}): Promise<T> => {
      const headers = new Headers(init.headers);
      if (token) headers.set('Authorization', `Bearer ${token}`);
      if (init.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(`${API_BASE}${path}`, {
        ...init,
        headers,
        cache: 'no-store',
      });
      if (res.status === 401) {
        logout('Session expired. Please sign in with Password + Authenticator MFA.');
        throw new Error('Session expired');
      }
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || payload?.success === false) {
        throw new Error(payload?.message || `Request failed (HTTP ${res.status})`);
      }
      return payload as T;
    },
    [token, logout],
  );

  const loadWorkspaceMeta = useCallback(async () => {
    const [ovRes, tblRes] = await Promise.all([
      apiFetch<{ data: OverviewData }>('/dispdata/overview'),
      apiFetch<{ data: TableMeta[] }>('/dispdata/tables'),
    ]);
    setOverview(ovRes.data);
    setTables(Array.isArray(tblRes.data) ? tblRes.data : []);
  }, [apiFetch]);

  // Validate existing session token on mount
  useEffect(() => {
    if (!token) {
      setAuthChecking(false);
      return;
    }
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/master-admin/auth/status`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
        if (!res.ok) throw new Error('Invalid session');
        const json = await res.json();
        if (!alive) return;
        setUser(json?.data || null);
      } catch {
        if (alive) logout();
      } finally {
        if (alive) setAuthChecking(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [token, logout]);

  // Load tables + overview once authenticated
  useEffect(() => {
    if (!token || authChecking || !user) return;
    loadWorkspaceMeta().catch((err: Error) => {
      pushToast('bad', err.message || 'Could not load database metadata');
    });
  }, [token, authChecking, user, loadWorkspaceMeta, pushToast]);

  // Debounce table search
  useEffect(() => {
    const t = window.setTimeout(() => {
      setPage(1);
      setSearchApplied(searchDraft);
    }, 260);
    return () => window.clearTimeout(t);
  }, [searchDraft]);

  const loadTableRows = useCallback(
    async (tbl: string, p: number, ps: number, q: string, sb: string, sd: 'asc' | 'desc') => {
      setLoadingRows(true);
      try {
        const params = new URLSearchParams({
          page: String(p),
          pageSize: String(ps),
          sortDir: sd,
        });
        if (q.trim()) params.set('search', q.trim());
        if (sb) params.set('sortBy', sb);
        const res = await apiFetch<{ data: RowsResponse }>(
          `/dispdata/tables/${encodeURIComponent(tbl)}/rows?${params.toString()}`,
        );
        setRowsData(res.data);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load rows';
        if (msg !== 'Session expired') pushToast('bad', msg);
      } finally {
        setLoadingRows(false);
      }
    },
    [apiFetch, pushToast],
  );

  useEffect(() => {
    if (!token || !user || !activeTable) return;
    void loadTableRows(activeTable, page, pageSize, searchApplied, sortBy, sortDir);
  }, [token, user, activeTable, page, pageSize, searchApplied, sortBy, sortDir, loadTableRows]);

  // Login submit
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthBusy(true);
    try {
      const body: Record<string, string> = {
        identifier: identifier.trim(),
        password,
      };
      if (useRecovery && recoveryInput.trim()) {
        body.recoveryCode = recoveryInput.trim();
      } else if (totpCode.trim()) {
        body.totpCode = totpCode.replace(/\s+/g, '');
      }

      const res = await fetch(`${API_BASE}/master-admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || 'Authentication failed');
      }

      if (data.requiresMfaEnrollment && data.tempEnrollmentToken) {
        setEnrollmentToken(data.tempEnrollmentToken);
        const setupRes = await fetch(`${API_BASE}/master-admin/auth/setup-totp`, {
          method: 'POST',
          headers: { 'X-MFA-Token': data.tempEnrollmentToken },
        });
        const setupJson = await setupRes.json().catch(() => ({}));
        if (!setupRes.ok || !setupJson?.success) {
          throw new Error(setupJson?.message || 'Could not start Authenticator setup');
        }
        const setup: TotpSetup = setupJson.data;
        const qr = await QRCode.toDataURL(setup.qrCodeUri, {
          width: 220,
          margin: 1,
          errorCorrectionLevel: 'M',
        });
        setTotpSetup(setup);
        setQrDataUrl(qr);
        setConfirmOtp('');
        setSavedCodesAck(false);
        return;
      }

      if (!data.token) throw new Error('Server did not return a session token.');
      sessionStorage.setItem(TOKEN_KEY, data.token);
      setToken(data.token);
      setUser(data.user || { email: identifier.trim(), isTotpEnabled: true });
      setPassword('');
      setTotpCode('');
      setRecoveryInput('');
      pushToast('ok', 'Signed in with Authenticator MFA');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setAuthBusy(false);
    }
  };

  // Complete first-time MFA enrollment
  const handleConfirmTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!totpSetup || !enrollmentToken) return;
    if (!savedCodesAck) {
      setAuthError('Please save your recovery codes and tick the confirmation box first.');
      return;
    }
    setAuthError('');
    setAuthBusy(true);
    try {
      const res = await fetch(`${API_BASE}/master-admin/auth/confirm-totp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-MFA-Token': enrollmentToken,
        },
        body: JSON.stringify({
          secretKey: totpSetup.secretKey,
          totpCode: confirmOtp.replace(/\s+/g, ''),
          recoveryCodes: totpSetup.recoveryCodes,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.token) {
        throw new Error(data?.message || 'Invalid 6-digit code');
      }
      sessionStorage.setItem(TOKEN_KEY, data.token);
      setToken(data.token);
      setUser(data.user || { email: identifier.trim(), isTotpEnabled: true });
      setEnrollmentToken('');
      setTotpSetup(null);
      setQrDataUrl('');
      setConfirmOtp('');
      setPassword('');
      pushToast('ok', 'Authenticator MFA activated!');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not verify code');
    } finally {
      setAuthBusy(false);
    }
  };

  const selectTable = (name: string) => {
    setActiveTable(name);
    setPage(1);
    setSearchDraft('');
    setSearchApplied('');
    setSortBy('');
    setSortDir('desc');
    setSidebarOpen(false);
  };

  const handleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
  };

  const openCreateDrawer = () => {
    if (!rowsData) return;
    const initVals: Record<string, string> = {};
    const initNulls: Record<string, boolean> = {};
    for (const col of rowsData.columns) {
      if (col.isReadOnly) continue;
      if (col.udtName === 'bool') {
        initVals[col.name] = 'true';
        initNulls[col.name] = false;
      } else {
        initVals[col.name] = '';
        initNulls[col.name] = col.isNullable || col.hasDefault;
      }
    }
    setFormValues(initVals);
    setNullFlags(initNulls);
    setEditingPk(null);
    setEditorError('');
    setEditorMode('create');
  };

  const openEditDrawer = (row: Record<string, unknown>) => {
    if (!rowsData || !rowsData.primaryKey) return;
    const pkVal = row[rowsData.primaryKey];
    if (pkVal == null) return;
    const initVals: Record<string, string> = {};
    const initNulls: Record<string, boolean> = {};
    for (const col of rowsData.columns) {
      const val = row[col.name];
      if (val == null) {
        initVals[col.name] = '';
        initNulls[col.name] = true;
      } else if (typeof val === 'object') {
        initVals[col.name] = JSON.stringify(val, null, 2);
        initNulls[col.name] = false;
      } else {
        initVals[col.name] = String(val);
        initNulls[col.name] = false;
      }
    }
    setFormValues(initVals);
    setNullFlags(initNulls);
    setEditingPk(String(pkVal));
    setEditorError('');
    setEditorMode('edit');
  };

  const handleSaveRow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rowsData || !activeTable) return;
    setEditorError('');
    setSavingRow(true);

    try {
      const payload: Record<string, unknown> = {};
      for (const col of rowsData.columns) {
        if (col.isReadOnly) continue;
        if (editorMode === 'edit' && col.isPrimaryKey) continue;

        const isNull = Boolean(nullFlags[col.name]);
        const raw = formValues[col.name] ?? '';

        if (editorMode === 'create' && col.hasDefault && isNull && raw === '') {
          continue;
        }
        if (isNull) {
          payload[col.name] = null;
          continue;
        }
        if (col.udtName === 'bool') {
          payload[col.name] = raw === 'true';
        } else if (col.udtName === 'json' || col.udtName === 'jsonb') {
          try {
            payload[col.name] = JSON.parse(raw);
          } catch {
            throw new Error(`Invalid JSON in column '${col.name}'`);
          }
        } else {
          payload[col.name] = raw;
        }
      }

      if (editorMode === 'create') {
        await apiFetch(`/dispdata/tables/${encodeURIComponent(activeTable)}/rows`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        pushToast('ok', `Created row in ${activeTable}`);
      } else if (editorMode === 'edit' && editingPk != null) {
        await apiFetch(
          `/dispdata/tables/${encodeURIComponent(activeTable)}/rows/${encodeURIComponent(editingPk)}`,
          {
            method: 'PUT',
            body: JSON.stringify(payload),
          },
        );
        pushToast('ok', `Updated #${editingPk} in ${activeTable}`);
      }

      setEditorMode(null);
      await Promise.all([
        loadTableRows(activeTable, page, pageSize, searchApplied, sortBy, sortDir),
        loadWorkspaceMeta(),
      ]);
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingRow(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !activeTable) return;
    setDeletingRow(true);
    try {
      await apiFetch(
        `/dispdata/tables/${encodeURIComponent(activeTable)}/rows/${encodeURIComponent(deleteTarget.pk)}`,
        { method: 'DELETE' },
      );
      pushToast('ok', `Deleted #${deleteTarget.pk} from ${activeTable}`);
      setDeleteTarget(null);
      setDeleteConfirmText('');
      await Promise.all([
        loadTableRows(activeTable, page, pageSize, searchApplied, sortBy, sortDir),
        loadWorkspaceMeta(),
      ]);
    } catch (err) {
      pushToast('bad', err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeletingRow(false);
    }
  };

  const handleExportCsv = () => {
    if (!rowsData || !rowsData.rows.length) return;
    const cols = rowsData.columns.map((c) => c.name);
    const lines = [
      cols.map(csvEscape).join(','),
      ...rowsData.rows.map((r) => cols.map((c) => csvEscape(r[c])).join(',')),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${rowsData.table}_page${rowsData.page}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast('info', `Exported ${rowsData.rows.length} rows to CSV`);
  };

  const groupedTables = useMemo(() => {
    const q = tableFilter.trim().toLowerCase();
    const filtered = tables.filter(
      (t) => !q || t.name.toLowerCase().includes(q) || t.group.toLowerCase().includes(q),
    );
    const groups = new Map<string, TableMeta[]>();
    for (const g of GROUP_ORDER) groups.set(g, []);
    for (const t of filtered) {
      if (!groups.has(t.group)) groups.set(t.group, []);
      groups.get(t.group)!.push(t);
    }
    return Array.from(groups.entries()).filter(([, list]) => list.length > 0);
  }, [tables, tableFilter]);

  const activeMeta = useMemo(
    () => tables.find((t) => t.name === activeTable) || null,
    [tables, activeTable],
  );

  const totalPages = rowsData ? Math.max(1, Math.ceil(rowsData.totalCount / rowsData.pageSize)) : 1;
  const isHighRiskDelete = Boolean(activeTable && HIGH_RISK_TABLES.has(activeTable));

  const renderCell = (col: ColumnMeta, val: unknown) => {
    if (val == null) return <span className="dd-null">NULL</span>;
    if (col.udtName === 'bool') {
      const truthy = Boolean(val);
      return <span className={`dd-pill ${truthy ? 'ok' : ''}`}>{truthy ? 'true' : 'false'}</span>;
    }
    const imgUrl = isDocImageUrl(val);
    if (imgUrl) {
      return (
        <img
          src={toThumbUrl(imgUrl)}
          alt={col.name}
          className="dd-thumb"
          loading="lazy"
          onClick={() => setLightboxUrl(imgUrl)}
        />
      );
    }
    if (typeof val === 'object') {
      const str = JSON.stringify(val);
      return <span className="dd-mono" title={str}>{str}</span>;
    }
    const str = String(val);
    if (/status|condition|role/i.test(col.name) && str.length <= 24) {
      return <span className={`dd-pill ${statusTone(str)}`}>{str}</span>;
    }
    if (typeof val === 'number' && isCurrencyCol(col.name)) {
      return (
        <span className="dd-mono">
          {val.toLocaleString('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })}
        </span>
      );
    }
    if (col.udtName.includes('timestamp') || col.name.endsWith('_at')) {
      return <span title={str}>{formatDateTime(str)}</span>;
    }
    if (col.isPrimaryKey || col.udtName === 'uuid') {
      return <span className="dd-mono" title={str}>{str}</span>;
    }
    return <span title={str}>{str}</span>;
  };

  if (authChecking) {
    return (
      <div className={`dd-root ${lightMode ? 'dd-light' : ''}`}>
        <div className="dd-auth-wrap">
          <div className="dd-auth-card" style={{ textAlign: 'center' }}>
            <div className="dd-spinner" style={{ margin: '0 auto 12px', width: 22, height: 22 }} />
            <div className="dd-auth-sub">Verifying MFA session...</div>
          </div>
        </div>
      </div>
    );
  }

  // First-time Authenticator QR Enrollment
  if (!token && totpSetup) {
    const downloadCodes = () => {
      const blob = new Blob(
        [
          `RJ09 Sewa DispData Recovery Codes (${totpSetup.accountLabel})\n`,
          'Store these offline. Each code works once.\n\n',
          totpSetup.recoveryCodes.join('\n'),
          '\n',
        ],
        { type: 'text/plain' },
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'rj09-dispdata-recovery-codes.txt';
      a.click();
      URL.revokeObjectURL(url);
    };

    return (
      <div className={`dd-root ${lightMode ? 'dd-light' : ''}`}>
        <div className="dd-auth-wrap">
          <form className="dd-auth-card dd-auth-wide" onSubmit={handleConfirmTotp}>
            <div className="dd-brand-row">
              <div className="dd-brand-mark">RJ</div>
              <div>
                <h1 className="dd-auth-title">Set up Authenticator MFA</h1>
                <p className="dd-auth-sub">
                  Scan with Google Authenticator, Authy, or Microsoft Authenticator
                </p>
              </div>
            </div>

            <div className="dd-sec-pills">
              <span className="dd-pill ok">AES-GCM Encrypted</span>
              <span className="dd-pill accent">Issuer: {totpSetup.issuer}</span>
              <span className="dd-pill warn">One-time Setup</span>
            </div>

            {authError && <div className="dd-alert">{authError}</div>}

            <div className="dd-qr-layout">
              <div className="dd-qr-box">
                {qrDataUrl ? <img src={qrDataUrl} alt="Authenticator QR Code" /> : null}
              </div>
              <div>
                <div style={{ fontWeight: 700, marginBottom: 4 }}>Account: {totpSetup.accountLabel}</div>
                <div className="dd-auth-sub">
                  QR code is generated locally in your browser — the secret never leaves this device.
                </div>
                <div className="dd-secret-box">{totpSetup.secretKey}</div>
                <button
                  type="button"
                  className="dd-btn dd-btn-sm"
                  onClick={() => {
                    void navigator.clipboard.writeText(totpSetup.secretKey);
                    pushToast('info', 'Secret key copied');
                  }}
                >
                  Copy Manual Key
                </button>
              </div>
            </div>

            <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 4 }}>
              8 One-Time Recovery Codes (Save Offline)
            </div>
            <div className="dd-codes-grid">
              {totpSetup.recoveryCodes.map((c) => (
                <div key={c} className="dd-code-chip">{c}</div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="dd-btn dd-btn-sm"
                onClick={() => {
                  void navigator.clipboard.writeText(totpSetup.recoveryCodes.join('\n'));
                  pushToast('info', 'Recovery codes copied');
                }}
              >
                Copy All Codes
              </button>
              <button type="button" className="dd-btn dd-btn-sm" onClick={downloadCodes}>
                Download .txt
              </button>
            </div>

            <label className="dd-switch-row" style={{ marginBottom: 14, width: '100%' }}>
              <input
                type="checkbox"
                checked={savedCodesAck}
                onChange={(e) => setSavedCodesAck(e.target.checked)}
              />
              <span style={{ fontSize: 12.5 }}>I have saved my recovery codes securely</span>
            </label>

            <div className="dd-field">
              <label htmlFor="dd-confirm-otp">Enter 6-digit code from your Authenticator app</label>
              <input
                id="dd-confirm-otp"
                className="dd-input dd-input-otp"
                inputMode="numeric"
                maxLength={6}
                placeholder="000000"
                value={confirmOtp}
                onChange={(e) => setConfirmOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                required
              />
            </div>

            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                className="dd-btn"
                onClick={() => {
                  setTotpSetup(null);
                  setEnrollmentToken('');
                  setQrDataUrl('');
                  setAuthError('');
                }}
              >
                Back
              </button>
              <button
                type="submit"
                className="dd-btn dd-btn-primary"
                style={{ flex: 1 }}
                disabled={authBusy || confirmOtp.length !== 6}
              >
                {authBusy ? <span className="dd-spinner" /> : null}
                Activate MFA & Open Studio
              </button>
            </div>
          </form>
        </div>
        <div className="dd-toast-stack">
          {toasts.map((t) => (
            <div key={t.id} className={`dd-toast ${t.kind}`}>{t.text}</div>
          ))}
        </div>
      </div>
    );
  }

  // Login Gate
  if (!token || !user) {
    return (
      <div className={`dd-root ${lightMode ? 'dd-light' : ''}`}>
        <div className="dd-auth-wrap">
          <form className="dd-auth-card" onSubmit={handleLogin}>
            <div className="dd-brand-row" style={{ justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div className="dd-brand-mark">RJ</div>
                <div>
                  <h1 className="dd-auth-title">RJ09 Data Studio</h1>
                  <p className="dd-auth-sub">Read / Write Database Console · /dispdata</p>
                </div>
              </div>
              <button type="button" className="dd-btn dd-btn-sm dd-btn-ghost" onClick={toggleTheme}>
                {lightMode ? 'Dark' : 'Light'}
              </button>
            </div>

            <div className="dd-sec-pills">
              <span className="dd-pill accent">MASTER_ADMIN</span>
              <span className="dd-pill ok">TOTP MFA</span>
              <span className="dd-pill warn">Audit Logged</span>
            </div>

            {authError && <div className="dd-alert">{authError}</div>}

            <div className="dd-field">
              <label htmlFor="dd-id">Email or Mobile</label>
              <input
                id="dd-id"
                className="dd-input"
                autoComplete="username"
                placeholder="aditya@zupify.app or 7412091447"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                required
              />
            </div>

            <div className="dd-field">
              <label htmlFor="dd-pw">Password</label>
              <div className="dd-input-wrap">
                <input
                  id="dd-pw"
                  className="dd-input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Enter Master Admin password"
                  style={{ paddingRight: 58 }}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="dd-input-eye"
                  onClick={() => setShowPassword((s) => !s)}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            {!useRecovery ? (
              <div className="dd-field">
                <label htmlFor="dd-otp">
                  <span>Authenticator 6-digit Code</span>
                  <button
                    type="button"
                    className="dd-link-btn"
                    onClick={() => {
                      setUseRecovery(true);
                      setTotpCode('');
                    }}
                  >
                    Use Recovery Code
                  </button>
                </label>
                <input
                  id="dd-otp"
                  className="dd-input dd-input-otp"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="••••••"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                />
              </div>
            ) : (
              <div className="dd-field">
                <label htmlFor="dd-rec">
                  <span>Recovery Code</span>
                  <button
                    type="button"
                    className="dd-link-btn"
                    onClick={() => {
                      setUseRecovery(false);
                      setRecoveryInput('');
                    }}
                  >
                    Use Authenticator
                  </button>
                </label>
                <input
                  id="dd-rec"
                  className="dd-input dd-mono"
                  placeholder="xxxx-xxxx"
                  value={recoveryInput}
                  onChange={(e) => setRecoveryInput(e.target.value.trim())}
                />
              </div>
            )}

            <button
              type="submit"
              className="dd-btn dd-btn-primary dd-btn-block"
              disabled={authBusy}
            >
              {authBusy ? <span className="dd-spinner" /> : null}
              Verify & Enter Data Studio
            </button>

            <div style={{ marginTop: 14, textAlign: 'center', fontSize: 11.5, color: 'var(--dd-text-dim)' }}>
              First login automatically opens QR setup for your Authenticator app.
              <br />
              5 failed attempts lock access for 15 minutes.
            </div>
          </form>
        </div>
      </div>
    );
  }

  // Authenticated Studio
  return (
    <div className={`dd-root ${lightMode ? 'dd-light' : ''}`}>
      <div className="dd-shell">
        <header className="dd-topbar">
          <div className="dd-topbar-left">
            <button
              type="button"
              className="dd-btn dd-btn-sm dd-mobile-menu-btn"
              onClick={() => setSidebarOpen((o) => !o)}
            >
              Tables
            </button>
            <div className="dd-brand-mark" style={{ width: 32, height: 32, fontSize: 13 }}>RJ</div>
            <span className="dd-studio-title">Data Studio</span>
            {overview && (
              <>
                <span className="dd-pill warn">{overview.environment}</span>
                <span className="dd-pill">{overview.databaseSize}</span>
              </>
            )}
          </div>

          <div className="dd-topbar-right">
            <button
              type="button"
              className={`dd-btn dd-btn-sm ${activeTable === null ? 'dd-btn-primary' : ''}`}
              onClick={() => setActiveTable(null)}
            >
              Overview
            </button>
            <span className="dd-pill ok" title="TOTP MFA verified session">
              MFA · {user.fullName || user.email || 'Master Admin'}
            </span>
            <button type="button" className="dd-btn dd-btn-sm" onClick={toggleTheme}>
              {lightMode ? 'Dark' : 'Light'}
            </button>
            <button type="button" className="dd-btn dd-btn-sm dd-btn-danger" onClick={() => logout()}>
              Lock
            </button>
          </div>
        </header>

        <div className="dd-body">
          <aside className={`dd-sidebar ${sidebarOpen ? 'open' : ''}`}>
            <div className="dd-sidebar-search">
              <input
                className="dd-input"
                type="search"
                placeholder={`Search ${tables.length} tables...`}
                value={tableFilter}
                onChange={(e) => setTableFilter(e.target.value)}
                style={{ padding: '7px 10px', fontSize: 12.5 }}
              />
            </div>
            <div className="dd-sidebar-scroll">
              <button
                type="button"
                className={`dd-nav-item ${activeTable === null ? 'active' : ''}`}
                onClick={() => {
                  setActiveTable(null);
                  setSidebarOpen(false);
                }}
              >
                <span className="dd-nav-name">Overview Dashboard</span>
                <span className="dd-nav-count">{tables.length}</span>
              </button>

              {groupedTables.map(([group, list]) => (
                <div key={group}>
                  <div className="dd-nav-group-label">{group}</div>
                  {list.map((t) => (
                    <button
                      key={t.name}
                      type="button"
                      className={`dd-nav-item ${activeTable === t.name ? 'active' : ''}`}
                      onClick={() => selectTable(t.name)}
                    >
                      <span className="dd-nav-name" title={t.name}>
                        {t.readOnly ? '🔒' : '▪'} {t.name}
                      </span>
                      <span className="dd-nav-count">{t.rowCount}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </aside>

          <main className="dd-main">
            {activeTable === null ? (
              <div className="dd-overview-scroll">
                <div className="dd-overview-hero">
                  <div>
                    <h1>RJ09 Sewa Live Database</h1>
                    <p>
                      Read/Write console protected by Master Admin BCrypt + TOTP Authenticator MFA.
                      All edits are parameterized and audit-logged.
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {overview && (
                      <>
                        <span className="dd-pill accent">DB: {overview.database}</span>
                        <span className="dd-pill ok">{overview.tableCount} tables</span>
                        <span className="dd-pill">v{overview.version.slice(0, 7)}</span>
                      </>
                    )}
                    <button
                      type="button"
                      className="dd-btn dd-btn-sm"
                      onClick={() => void loadWorkspaceMeta()}
                    >
                      Refresh
                    </button>
                  </div>
                </div>

                <div className="dd-kpi-grid">
                  {overview &&
                    Object.entries(overview.counts).map(([tbl, count]) => (
                      <button
                        key={tbl}
                        type="button"
                        className="dd-kpi-card"
                        onClick={() => selectTable(tbl)}
                      >
                        <div className="dd-kpi-label">{prettyLabel(tbl)}</div>
                        <div className="dd-kpi-value">{count.toLocaleString('en-IN')}</div>
                        <div className="dd-kpi-sub dd-mono">{tbl} →</div>
                      </button>
                    ))}
                </div>

                <div className="dd-alert info">
                  <strong>Safety Guardrails Active:</strong> Sensitive columns (
                  <code>password_hash</code>, <code>totp_secret</code>, <code>totp_recovery_codes</code>,
                  and binary blobs) are hidden and immutable. High-risk deletes require typing{' '}
                  <code>DELETE</code>.
                </div>
              </div>
            ) : (
              <>
                <div className="dd-table-header">
                  <div className="dd-table-title-row">
                    <h2 className="dd-table-title">{activeTable}</h2>
                    {activeMeta && <span className="dd-pill">{activeMeta.group}</span>}
                    {rowsData && (
                      <span className="dd-pill accent">
                        {rowsData.totalCount.toLocaleString('en-IN')} rows
                      </span>
                    )}
                    {rowsData?.readOnly && <span className="dd-pill warn">Read-Only</span>}
                    {rowsData?.hiddenColumns && rowsData.hiddenColumns.length > 0 && (
                      <span
                        className="dd-pill"
                        title={`Hidden sensitive columns: ${rowsData.hiddenColumns.join(', ')}`}
                      >
                        🔒 {rowsData.hiddenColumns.length} hidden
                      </span>
                    )}
                  </div>

                  <div className="dd-table-actions">
                    <input
                      className="dd-input dd-search-input"
                      type="search"
                      placeholder="Search rows..."
                      value={searchDraft}
                      onChange={(e) => setSearchDraft(e.target.value)}
                    />
                    <button
                      type="button"
                      className="dd-btn dd-btn-sm"
                      onClick={handleExportCsv}
                      disabled={!rowsData?.rows.length}
                    >
                      CSV
                    </button>
                    <button
                      type="button"
                      className="dd-btn dd-btn-sm"
                      onClick={() =>
                        void loadTableRows(activeTable, page, pageSize, searchApplied, sortBy, sortDir)
                      }
                    >
                      Refresh
                    </button>
                    {!rowsData?.readOnly && (
                      <button
                        type="button"
                        className="dd-btn dd-btn-sm dd-btn-primary"
                        onClick={openCreateDrawer}
                      >
                        + New Row
                      </button>
                    )}
                  </div>
                </div>

                <div className="dd-grid-wrap">
                  {loadingRows && !rowsData ? (
                    <div className="dd-empty-state">
                      <div className="dd-spinner" style={{ margin: '0 auto 10px', width: 22, height: 22 }} />
                      Loading {activeTable}...
                    </div>
                  ) : !rowsData || rowsData.rows.length === 0 ? (
                    <div className="dd-empty-state">
                      No matching rows in <strong>{activeTable}</strong>.
                    </div>
                  ) : (
                    <table className="dd-table">
                      <thead>
                        <tr>
                          {rowsData.columns.map((col) => {
                            const sorted = sortBy === col.name;
                            return (
                              <th key={col.name} onClick={() => handleSort(col.name)}>
                                <span className="dd-th-inner">
                                  <span>{col.isPrimaryKey ? '🔑 ' : ''}{col.name}</span>
                                  <span className="dd-th-type">{col.udtName}</span>
                                  {sorted ? <span>{sortDir === 'asc' ? '▲' : '▼'}</span> : null}
                                </span>
                              </th>
                            );
                          })}
                          {!rowsData.readOnly && <th className="dd-actions-col">Actions</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {rowsData.rows.map((row, rIdx) => {
                          const pkVal = rowsData.primaryKey ? row[rowsData.primaryKey] : rIdx;
                          return (
                            <tr key={String(pkVal ?? rIdx)}>
                              {rowsData.columns.map((col) => (
                                <td key={col.name}>{renderCell(col, row[col.name])}</td>
                              ))}
                              {!rowsData.readOnly && (
                                <td className="dd-actions-cell">
                                  <div style={{ display: 'flex', gap: 6 }}>
                                    <button
                                      type="button"
                                      className="dd-btn dd-btn-sm"
                                      onClick={() => openEditDrawer(row)}
                                    >
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      className="dd-btn dd-btn-sm dd-btn-danger"
                                      onClick={() => {
                                        setDeleteTarget({ pk: String(pkVal), preview: row });
                                        setDeleteConfirmText('');
                                      }}
                                    >
                                      Del
                                    </button>
                                  </div>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="dd-pagination">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--dd-text-muted)', fontSize: 12 }}>
                    <span>
                      {rowsData && rowsData.totalCount > 0
                        ? `Showing ${(rowsData.page - 1) * rowsData.pageSize + 1}–${Math.min(
                            rowsData.page * rowsData.pageSize,
                            rowsData.totalCount,
                          )} of ${rowsData.totalCount.toLocaleString('en-IN')}`
                        : '0 rows'}
                    </span>
                    <select
                      className="dd-select"
                      style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
                      value={pageSize}
                      onChange={(e) => {
                        setPage(1);
                        setPageSize(Number(e.target.value));
                      }}
                    >
                      {[15, 25, 50, 100].map((sz) => (
                        <option key={sz} value={sz}>
                          {sz} / page
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                      type="button"
                      className="dd-btn dd-btn-sm"
                      disabled={page <= 1 || loadingRows}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      ← Prev
                    </button>
                    <span className="dd-pill">
                      Page {page} / {totalPages}
                    </span>
                    <button
                      type="button"
                      className="dd-btn dd-btn-sm"
                      disabled={page >= totalPages || loadingRows}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    >
                      Next →
                    </button>
                  </div>
                </div>
              </>
            )}
          </main>
        </div>
      </div>

      {/* Create / Edit Slide-Over Drawer */}
      {editorMode && rowsData && (
        <div className="dd-overlay" onClick={() => !savingRow && setEditorMode(null)}>
          <form
            className="dd-drawer"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveRow}
          >
            <div className="dd-drawer-head">
              <div>
                <div style={{ fontWeight: 800, fontSize: 16 }}>
                  {editorMode === 'create' ? `New row in ${activeTable}` : `Edit #${editingPk}`}
                </div>
                <div className="dd-auth-sub dd-mono">{activeTable}</div>
              </div>
              <button
                type="button"
                className="dd-btn dd-btn-sm"
                onClick={() => setEditorMode(null)}
              >
                Close
              </button>
            </div>

            <div className="dd-drawer-body">
              {editorError && <div className="dd-alert">{editorError}</div>}
              {rowsData.columns.map((col) => {
                const disabled = col.isReadOnly || (editorMode === 'edit' && col.isPrimaryKey);
                const isNull = Boolean(nullFlags[col.name]);
                const val = formValues[col.name] ?? '';
                const isLongText =
                  col.udtName === 'text' ||
                  col.udtName === 'json' ||
                  col.udtName === 'jsonb' ||
                  (col.maxLength != null && col.maxLength > 180);

                return (
                  <div className="dd-field" key={col.name}>
                    <label>
                      <span>
                        <strong style={{ color: 'var(--dd-text)' }}>{col.name}</strong>{' '}
                        <span className="dd-th-type">({col.udtName})</span>
                        {col.isPrimaryKey && <span className="dd-pill accent" style={{ marginLeft: 6 }}>PK</span>}
                        {!col.isNullable && !col.hasDefault && !col.isReadOnly && (
                          <span className="dd-pill warn" style={{ marginLeft: 6 }}>required</span>
                        )}
                      </span>
                      {col.isNullable && !disabled && (
                        <span className="dd-null-toggle">
                          <input
                            type="checkbox"
                            checked={isNull}
                            onChange={(e) =>
                              setNullFlags((prev) => ({ ...prev, [col.name]: e.target.checked }))
                            }
                          />
                          NULL
                        </span>
                      )}
                    </label>

                    {col.udtName === 'bool' ? (
                      <label className="dd-switch-row">
                        <input
                          type="checkbox"
                          disabled={disabled || isNull}
                          checked={val === 'true'}
                          onChange={(e) => {
                            setNullFlags((p) => ({ ...p, [col.name]: false }));
                            setFormValues((p) => ({ ...p, [col.name]: e.target.checked ? 'true' : 'false' }));
                          }}
                        />
                        <span>{isNull ? 'NULL' : val === 'true' ? 'true' : 'false'}</span>
                      </label>
                    ) : isLongText ? (
                      <textarea
                        className="dd-textarea dd-mono"
                        rows={col.udtName.includes('json') ? 5 : 3}
                        disabled={disabled || isNull}
                        placeholder={col.hasDefault && editorMode === 'create' ? '(default)' : ''}
                        value={isNull ? '' : val}
                        onChange={(e) => {
                          setNullFlags((p) => ({ ...p, [col.name]: false }));
                          setFormValues((p) => ({ ...p, [col.name]: e.target.value }));
                        }}
                      />
                    ) : (
                      <input
                        className="dd-input"
                        disabled={disabled || isNull}
                        type={
                          ['int2', 'int4', 'int8', 'numeric', 'decimal', 'float4', 'float8'].includes(
                            col.udtName,
                          )
                            ? 'number'
                            : 'text'
                        }
                        step="any"
                        placeholder={
                          disabled
                            ? 'auto'
                            : col.hasDefault && editorMode === 'create'
                              ? '(auto default)'
                              : ''
                        }
                        value={isNull ? '' : val}
                        onChange={(e) => {
                          setNullFlags((p) => ({ ...p, [col.name]: false }));
                          setFormValues((p) => ({ ...p, [col.name]: e.target.value }));
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>

            <div className="dd-drawer-foot">
              <button
                type="button"
                className="dd-btn"
                disabled={savingRow}
                onClick={() => setEditorMode(null)}
              >
                Cancel
              </button>
              <button type="submit" className="dd-btn dd-btn-primary" disabled={savingRow}>
                {savingRow ? <span className="dd-spinner" /> : null}
                {editorMode === 'create' ? 'Create Row' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="dd-overlay center" onClick={() => !deletingRow && setDeleteTarget(null)}>
          <div className="dd-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Delete row #{deleteTarget.pk}?</h3>
            <p className="dd-auth-sub" style={{ marginBottom: 12 }}>
              Permanently deleting from <strong className="dd-mono">{activeTable}</strong>. This
              cannot be undone.
            </p>
            <pre
              className="dd-secret-box"
              style={{ maxHeight: 150, overflow: 'auto', marginBottom: 14, whiteSpace: 'pre-wrap' }}
            >
              {JSON.stringify(deleteTarget.preview, null, 2)}
            </pre>

            {isHighRiskDelete && (
              <div className="dd-field">
                <label>Type DELETE to confirm high-risk removal</label>
                <input
                  className="dd-input dd-mono"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="DELETE"
                />
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="dd-btn"
                disabled={deletingRow}
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="dd-btn dd-btn-danger"
                disabled={deletingRow || (isHighRiskDelete && deleteConfirmText !== 'DELETE')}
                onClick={() => void handleConfirmDelete()}
              >
                {deletingRow ? <span className="dd-spinner" /> : null}
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Image Lightbox */}
      {lightboxUrl && (
        <div className="dd-overlay center" onClick={() => setLightboxUrl(null)}>
          <img
            src={lightboxUrl}
            alt="Document preview"
            className="dd-lightbox-img"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      <div className="dd-toast-stack">
        {toasts.map((t) => (
          <div key={t.id} className={`dd-toast ${t.kind}`}>{t.text}</div>
        ))}
      </div>
    </div>
  );
};
