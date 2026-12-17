import React, { useState, useEffect, useRef } from 'react';
import './admin.css';
const views = {
  Overview: [
    'admin/dashboard',
    'totalUsers activeDrivers totalRestaurants totalFoodOrders totalRides activeListings pendingRoleApplications grossFoodSales grossRideFares',
  ],
  Food: [
    'admin/food-orders',
    'orderNumber restaurantName grandTotal status paymentStatus',
  ],
  Rides: [
    'admin/rides',
    'rideNumber vehicleType estimatedFare actualFare status paymentStatus',
  ],
  Bazaar: ['admin/marketplace/listings', 'title categoryName price status'],
  Finance: ['admin/reconciliation', ''],
  Settlements: [
    'admin/settlement-batches',
    'batchNumber restaurantId orderCount totalCommissionAmount totalSettledAmount',
  ],
  Health: ['monitoring/metrics', 'environment upTime threads workingSetMb'],
  Rooms: ['stays/rooms', ''],
};
type Section = keyof typeof views;
const numbers = ['ownerId', 'inventoryCount', 'capacity', 'nightlyRate'];
const fields = ['hotelName', 'roomName', 'city', 'address', ...numbers];
const label = (k: string) =>
  k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
const show = (k: string, v: unknown) =>
  v == null
    ? '—'
    : typeof v === 'number' &&
        /amount|fare|sales|price|gross|vendorNet|commission|grandTotal/i.test(k)
      ? v.toLocaleString('en-IN', { style: 'currency', currency: 'INR' })
      : String(v);
function Table({
  rows,
  columns,
}: {
  rows: Record<string, unknown>[];
  columns: string;
}) {
  const keys = columns.split(' ');
  if (!Array.isArray(rows))
    return <p>Unexpected response. Refresh and retry.</p>;
  if (!rows.length) return <p>No records found.</p>;
  return (
    <div className="ops-scroll">
      <table>
        <thead>
          <tr>
            {keys.map((k) => (
              <th key={k}>{label(k)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {keys.map((k) => (
                <td key={k}>{show(k, row[k])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function AdminPage() {
  const [token, setToken] = useState('');
  const [mobileNumber, setPhone] = useState('');
  const [section, setSection] = useState<Section>('Overview');
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef<AbortController | null>(null);
  function logout() {
    pending.current?.abort();
    setToken('');
    setPhone('');
    setSection('Overview');
    setData(null);
    setBusy(false);
    setMessage('');
  }
  useEffect(() => {
    const timer = token ? window.setTimeout(logout, 900000) : undefined;
    return () => {
      window.clearTimeout(timer);
      pending.current?.abort();
    };
  }, [token]);
  async function call(path: string, body?: object) {
    if (busy) return;
    const controller = new AbortController();
    pending.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 20000);
    setBusy(true);
    setMessage('');
    try {
      const res = await fetch('https://api.rj09sewasuperapp.in/api/' + path, {
        signal: controller.signal,
        method: body ? 'POST' : 'GET',
        cache: 'no-store',
        headers: {
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const result = await res.json().catch(() => null);
      if (res.status === 401 || res.status === 403) logout();
      if (!res.ok || !result || result.success === false)
        throw Error(result?.message || 'Request failed (' + res.status + ')');
      return result;
    } catch (e: any) {
      setMessage(
        controller.signal.aborted
          ? 'Request interrupted. Verify the result before retrying.'
          : e.message,
      );
    } finally {
      window.clearTimeout(timer);
      setBusy(false);
    }
  }
  async function open(key: Section) {
    setSection(key);
    setData(null);
    setMessage('');
    if (key === 'Rooms') return;
    const result = await call(views[key][0]);
    if (result) setData(result.data ?? result);
  }
  useEffect(() => {
    if (token) void open('Overview');
  }, [token]);
  const columns = views[section][1];
  return (
    <main className="ops">
      <header>
        <strong>Zupify / Operations</strong>
        {token && <button onClick={logout}>Sign out</button>}
      </header>
      {!token ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const values = new FormData(e.currentTarget);
            const result = await call('auth/admin-login', {
              mobileNumber,
              password: values.get('password'),
              otpCode: values.get('otpCode'),
            });
            if (result?.token) setToken(result.token);
          }}
        >
          <h1>Admin sign in</h1>
          <label>
            Mobile number
            <input
              required
              pattern="[0-9]{10}"
              inputMode="numeric"
              autoComplete="username"
              value={mobileNumber}
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>
          <button
            type="button"
            disabled={busy || !/^\d{10}$/.test(mobileNumber)}
            onClick={async () => {
              const result = await call('auth/send-otp', { mobileNumber });
              if (result)
                setMessage(
                  result.isMasterAdmin
                    ? 'Use the app for Master Admin sign in.'
                    : 'Check your phone for the verification code.',
                );
            }}
          >
            Send OTP
          </button>
          <label>
            Password
            <input
              required
              name="password"
              type="password"
              autoComplete="current-password"
            />
          </label>
          <label>
            Verification code
            <input
              required
              name="otpCode"
              autoComplete="one-time-code"
              inputMode="numeric"
            />
          </label>
          <button disabled={busy}>Sign in</button>
        </form>
      ) : (
        <>
          <nav>
            {(Object.keys(views) as Section[]).map((k) => (
              <button
                disabled={busy}
                aria-pressed={section === k}
                key={k}
                onClick={() => open(k)}
              >
                {k}
              </button>
            ))}
          </nav>
          <header>
            <h1>{section}</h1>
            {section !== 'Rooms' && (
              <button disabled={busy} onClick={() => open(section)}>
                Refresh
              </button>
            )}
          </header>
          {section === 'Rooms' && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                if (
                  !window.confirm(
                    'Publish this inventory for the selected owner?',
                  )
                )
                  return;
                const values = new FormData(form);
                const result = await call(
                  'stays/rooms',
                  Object.fromEntries(
                    fields.map((k) => [
                      k,
                      numbers.includes(k)
                        ? Number(values.get(k))
                        : values.get(k),
                    ]),
                  ),
                );
                if (result?.id) {
                  form.reset();
                  setMessage('Room inventory saved. ID ' + result.id);
                }
              }}
            >
              <h2>Add room inventory</h2>
              <p>
                Enter available rooms, guests per room and nightly rate in INR.
              </p>
              {fields.map((k) => (
                <label key={k}>
                  {label(k)}
                  <input
                    required
                    name={k}
                    type={numbers.includes(k) ? 'number' : 'text'}
                    min={1}
                    step={k === 'nightlyRate' ? 0.01 : 1}
                  />
                </label>
              ))}
              <button disabled={busy}>Save inventory</button>
            </form>
          )}
          {data &&
            (section === 'Overview' || section === 'Health' ? (
              <div className="ops-grid">
                {columns.split(' ').map((k) => (
                  <article key={k}>
                    {label(k)}
                    <strong>{show(k, data[k])}</strong>
                  </article>
                ))}
              </div>
            ) : section === 'Finance' ? (
              <>
                <h2>Restaurant commissions</h2>
                <Table
                  rows={data.ledger}
                  columns="status orders commissions vendorNet"
                />
                <h2>Refund review</h2>
                <p>
                  Check paid cancellations and pending refunds against the
                  payment provider. Gross values are for reference only.
                </p>
                <Table
                  rows={data.refunds}
                  columns="module reference paymentStatus gross"
                />
              </>
            ) : (
              <Table columns={columns} rows={data} />
            ))}
        </>
      )}
      <p role="status">{busy ? 'Loading…' : message}</p>
    </main>
  );
}
