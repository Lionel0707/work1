import {
  AlertCircle,
  Banknote,
  Check,
  ClipboardList,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
const SESSION_KEY = "expenseApprovalSession";

const categories = ["Travel", "Meals", "Equipment", "Office", "Training", "Other"];

const initialExpenseForm = {
  amount: "",
  description: "",
  category: "Travel",
  date: new Date().toISOString().slice(0, 10)
};

const initialAccountForm = {
  role: "employee",
  email: "",
  firstName: "",
  lastName: "",
  password: ""
};

const initialFilters = {
  q: "",
  status: "",
  category: "",
  sortBy: "createdAt",
  sortDir: "desc"
};

function getStoredSession() {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return JSON.parse(window.sessionStorage.getItem(SESSION_KEY) || "null");
  } catch (_error) {
    return null;
  }
}

function formatCurrency(amount) {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "EUR"
  }).format(amount);
}

function formatDate(value) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  }).format(new Date(value));
}

function statusClass(status) {
  return `status status-${status.toLowerCase()}`;
}

function App() {
  const [session, setSession] = useState(getStoredSession);
  const [requests, setRequests] = useState([]);
  const [users, setUsers] = useState([]);
  const [accountTickets, setAccountTickets] = useState([]);
  const [expenseForm, setExpenseForm] = useState(initialExpenseForm);
  const [accountForm, setAccountForm] = useState(initialAccountForm);
  const [filters, setFilters] = useState(initialFilters);
  const [reviewReasons, setReviewReasons] = useState({});
  const [ticketReasons, setTicketReasons] = useState({});
  const [toast, setToast] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reviewingId, setReviewingId] = useState(null);
  const [ticketReviewingId, setTicketReviewingId] = useState(null);

  const user = session?.user;
  const canReview = user?.role === "manager" || user?.role === "admin";
  const isAdmin = user?.role === "admin";
  const isManager = user?.role === "manager";
  const isEmployee = user?.role === "employee";

  const pendingRequests = useMemo(
    () => requests.filter((request) => request.status === "PENDING"),
    [requests]
  );

  const pendingTickets = useMemo(
    () => accountTickets.filter((ticket) => ticket.status === "PENDING"),
    [accountTickets]
  );

  async function api(path, options = {}) {
    const headers = {
      "Content-Type": "application/json",
      ...(options.headers || {})
    };

    if (session?.token) {
      headers.Authorization = `Bearer ${session.token}`;
    }

    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      credentials: "include",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    });

    const text = await response.text();
    const data = text ? JSON.parse(text) : null;

    if (!response.ok) {
      const error = new Error(data?.message || "Request failed.");
      error.details = data?.errors;
      throw error;
    }

    return data;
  }

  function saveSession(nextSession) {
    setSession(nextSession);
    if (nextSession) {
      window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
    } else {
      window.sessionStorage.removeItem(SESSION_KEY);
    }
  }

  async function logout() {
    saveSession(null);
    setRequests([]);
    setUsers([]);
    setAccountTickets([]);
    setToast(null);

    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch (_error) {
      // ignore logout errors and clear the client session state
    }
  }

  async function login(credentials) {
    setBusy(true);
    setToast(null);
    try {
      const data = await api("/api/auth/login", {
        method: "POST",
        body: credentials
      });
      saveSession(data);
    } catch (error) {
      setToast({ type: "error", message: error.message });
    } finally {
      setBusy(false);
    }
  }

  async function loadRequests() {
    if (!session) {
      return;
    }

    setLoading(true);
    try {
      const params = new URLSearchParams();
      Object.entries(filters).forEach(([key, value]) => {
        if (value) {
          params.set(key, value);
        }
      });
      const data = await api(`/api/requests?${params.toString()}`);
      setRequests(data);
    } catch (error) {
      setToast({ type: "error", message: error.message });
      if (error.message.toLowerCase().includes("session")) {
        logout();
      }
    } finally {
      setLoading(false);
    }
  }

  async function loadAdminData() {
    if (!session || !isAdmin) {
      return;
    }

    const [usersData, ticketsData] = await Promise.all([
      api("/api/users"),
      api("/api/account-requests")
    ]);
    setUsers(usersData);
    setAccountTickets(ticketsData);
  }

  async function loadManagerTickets() {
    if (!session || !isManager) {
      return;
    }

    setAccountTickets(await api("/api/account-requests"));
  }

  async function refreshAll() {
    setToast(null);
    try {
      await loadRequests();
      if (isAdmin) {
        await loadAdminData();
      }
      if (isManager) {
        await loadManagerTickets();
      }
    } catch (error) {
      setToast({ type: "error", message: error.message });
    }
  }

  useEffect(() => {
    if (session) {
      refreshAll();
    }
  }, [session?.token, filters.status, filters.category, filters.sortBy, filters.sortDir]);

  async function submitExpense(event) {
    event.preventDefault();
    setBusy(true);
    setToast(null);

    try {
      const data = await api("/api/requests", {
        method: "POST",
        body: { ...expenseForm, amount: Number(expenseForm.amount) }
      });
      setExpenseForm(initialExpenseForm);
      setToast({
        type: data.status === "REJECTED" ? "warning" : "success",
        message:
          data.status === "REJECTED"
            ? "Request was automatically rejected because it is over EUR 50."
            : "Request submitted for manager review."
      });
      await loadRequests();
    } catch (error) {
      setToast({ type: "error", message: error.message });
    } finally {
      setBusy(false);
    }
  }

  async function decideExpense(requestId, decision) {
    setReviewingId(requestId);
    setToast(null);

    try {
      await api(`/api/requests/${requestId}/decision`, {
        method: "PATCH",
        body: { decision, reason: reviewReasons[requestId] || "" }
      });
      setReviewReasons((current) => {
        const next = { ...current };
        delete next[requestId];
        return next;
      });
      setToast({ type: decision === "APPROVED" ? "success" : "warning", message: "Expense reviewed." });
      await loadRequests();
    } catch (error) {
      setToast({ type: "error", message: error.message });
    } finally {
      setReviewingId(null);
    }
  }

  async function createAccount(event) {
    event.preventDefault();
    setBusy(true);
    setToast(null);

    try {
      if (isAdmin) {
        const createdUser = await api("/api/users", {
          method: "POST",
          body: accountForm
        });
        setUsers((current) => [createdUser, ...current.filter((user) => user.id !== createdUser.id)]);
        setToast({ type: "success", message: "Account created." });
      } else {
        const createdTicket = await api("/api/account-requests", {
          method: "POST",
          body: accountForm
        });
        setAccountTickets((current) =>
          current.some((ticket) => ticket.id === createdTicket.id)
            ? current
            : [createdTicket, ...current]
        );
        setToast({ type: "success", message: "Employee account ticket sent to admin." });
      }

      setAccountForm(initialAccountForm);
      await refreshAll();
    } catch (error) {
      const detailParts = Object.values(error.details || {}).filter(Boolean);
      const detailMessage = detailParts.length > 0 ? ` ${detailParts.join(" ")}` : "";
      setToast({ type: "error", message: `${error.message}${detailMessage}` });
    } finally {
      setBusy(false);
    }
  }

  async function deleteEmployee(userId) {
    setBusy(true);
    setToast(null);
    try {
      await api(`/api/users/${userId}`, { method: "DELETE" });
      setToast({ type: "warning", message: "Employee account deleted." });
      await loadAdminData();
      await loadRequests();
    } catch (error) {
      setToast({ type: "error", message: error.message });
    } finally {
      setBusy(false);
    }
  }

  async function decideTicket(ticketId, decision) {
    setTicketReviewingId(ticketId);
    setToast(null);

    try {
      const updatedTicket = await api(`/api/account-requests/${ticketId}/decision`, {
        method: "PATCH",
        body: { decision, reason: ticketReasons[ticketId] || "" }
      });
      setAccountTickets((current) => current.map((ticket) => (ticket.id === ticketId ? updatedTicket : ticket)));
      setTicketReasons((current) => {
        const next = { ...current };
        delete next[ticketId];
        return next;
      });
      setToast({ type: decision === "APPROVED" ? "success" : "warning", message: "Account ticket reviewed." });
      await refreshAll();
    } catch (error) {
      setToast({ type: "error", message: error.message });
    } finally {
      setTicketReviewingId(null);
    }
  }

  if (!session) {
    return (
      <main className="login-shell">
        <LoginCard onLogin={login} busy={busy} toast={toast} />
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">Approval Workflow</p>
          <h1>Expense Requests</h1>
          <p className="signed-in">
            {user.fullName} · {user.role}
          </p>
        </div>
        <button className="secondary-button" onClick={logout} type="button">
          <LogOut size={18} />
          Sign out
        </button>
      </header>

      {toast ? (
        <div className={`toast toast-${toast.type}`} role="status">
          <AlertCircle size={18} />
          <span>{toast.message}</span>
        </div>
      ) : null}

      <section className="summary-band">
        <Metric label="Pending" value={pendingRequests.length} tone="pending" />
        <Metric
          label="Approved"
          value={requests.filter((request) => request.status === "APPROVED").length}
          tone="approved"
        />
        <Metric
          label="Rejected"
          value={requests.filter((request) => request.status === "REJECTED").length}
          tone="rejected"
        />
        <button className="icon-button refresh-button" onClick={refreshAll} type="button">
          {loading ? <Loader2 className="spin" size={18} /> : <RefreshCw size={18} />}
          Refresh
        </button>
      </section>

      <div className="workspace">
        {isEmployee ? (
          <ExpenseForm
            form={expenseForm}
            busy={busy}
            onSubmit={submitExpense}
            onChange={(field, value) => setExpenseForm((current) => ({ ...current, [field]: value }))}
          />
        ) : (
          <ReviewQueue
            pendingRequests={pendingRequests}
            reviewReasons={reviewReasons}
            reviewingId={reviewingId}
            onReasonChange={(id, value) =>
              setReviewReasons((current) => ({ ...current, [id]: value }))
            }
            onDecide={decideExpense}
          />
        )}

        <section className="panel list-panel">
          <div className="section-heading">
            <ClipboardList size={22} />
            <div>
              <p className="eyebrow">{canReview ? "All expenses" : "My expenses"}</p>
              <h2>Activity</h2>
            </div>
          </div>

          <Filters
            filters={filters}
            onChange={(field, value) => setFilters((current) => ({ ...current, [field]: value }))}
            onSearch={loadRequests}
          />

          {loading ? (
            <div className="empty-state">
              <Loader2 className="spin" size={24} />
              Loading requests
            </div>
          ) : requests.length === 0 ? (
            <div className="empty-state">No expense requests match this view.</div>
          ) : (
            <div className="request-list">
              {requests.map((request) => (
                <RequestItem key={request.id} request={request} />
              ))}
            </div>
          )}
        </section>
      </div>

      {(isAdmin || isManager) && (
        <AccountPanel
          user={user}
          users={users}
          tickets={accountTickets}
          pendingTickets={pendingTickets}
          accountForm={accountForm}
          busy={busy}
          ticketReasons={ticketReasons}
          ticketReviewingId={ticketReviewingId}
          onAccountChange={(field, value) =>
            setAccountForm((current) => ({ ...current, [field]: value }))
          }
          onCreateAccount={createAccount}
          onDeleteEmployee={deleteEmployee}
          onTicketReasonChange={(id, value) =>
            setTicketReasons((current) => ({ ...current, [id]: value }))
          }
          onDecideTicket={decideTicket}
        />
      )}
    </main>
  );
}

function LoginCard({ onLogin, busy, toast }) {
  const [credentials, setCredentials] = useState({ identifier: "", password: "" });

  return (
    <section className="login-card">
      <div className="section-heading">
        <KeyRound size={24} />
        <div>
          <p className="eyebrow">Secure login</p>
          <h1>Expense Approval</h1>
        </div>
      </div>

      {toast ? (
        <div className={`toast toast-${toast.type}`} role="status">
          <AlertCircle size={18} />
          <span>{toast.message}</span>
        </div>
      ) : null}

      <form
        autoComplete="off"
        className="expense-form"
        onSubmit={(event) => {
        event.preventDefault();
        onLogin(credentials);
      }}>
        <label>
          Login or email
          <input
            autoComplete="off"
            name="login-identifier"
            onChange={(event) => setCredentials((current) => ({ ...current, identifier: event.target.value }))}
            onFocus={(event) => event.target.removeAttribute("readOnly")}
            readOnly
            required
            value={credentials.identifier}
          />
        </label>
        <label>
          Password
          <input
            autoComplete="new-password"
            name="login-password"
            onChange={(event) => setCredentials((current) => ({ ...current, password: event.target.value }))}
            onFocus={(event) => event.target.removeAttribute("readOnly")}
            readOnly
            required
            type="password"
            value={credentials.password}
          />
        </label>
        <button className="primary-button" disabled={busy} type="submit">
          {busy ? <Loader2 className="spin" size={18} /> : <KeyRound size={18} />}
          Sign in
        </button>
      </form>
    </section>
  );
}

function Metric({ label, value, tone }) {
  return (
    <div className={`metric metric-${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function ExpenseForm({ form, busy, onChange, onSubmit }) {
  return (
    <section className="panel submit-panel">
      <div className="section-heading">
        <Banknote size={22} />
        <div>
          <p className="eyebrow">Employee</p>
          <h2>Submit expense</h2>
        </div>
      </div>

      <form className="expense-form" onSubmit={onSubmit}>
        <label>
          Amount
          <div className="amount-input">
            <span>EUR</span>
            <input
              min="0.01"
              step="0.01"
              type="number"
              value={form.amount}
              onChange={(event) => onChange("amount", event.target.value)}
              required
            />
          </div>
        </label>
        <label>
          Description
          <input
            maxLength="120"
            value={form.description}
            onChange={(event) => onChange("description", event.target.value)}
            placeholder="Taxi to airport"
            required
          />
        </label>
        <label>
          Category
          <select value={form.category} onChange={(event) => onChange("category", event.target.value)}>
            {categories.map((category) => (
              <option key={category}>{category}</option>
            ))}
          </select>
        </label>
        <label>
          Date
          <input
            type="date"
            value={form.date}
            onChange={(event) => onChange("date", event.target.value)}
            required
          />
        </label>
        <button className="primary-button" disabled={busy} type="submit">
          {busy ? <Loader2 className="spin" size={18} /> : <Send size={18} />}
          Submit
        </button>
      </form>
    </section>
  );
}

function Filters({ filters, onChange, onSearch }) {
  return (
    <form className="filters" onSubmit={(event) => {
      event.preventDefault();
      onSearch();
    }}>
      <label className="search-field">
        Search
        <div className="search-input">
          <Search size={17} />
          <input
            value={filters.q}
            onChange={(event) => onChange("q", event.target.value)}
            placeholder="Description, category, employee"
          />
        </div>
      </label>
      <label>
        Status
        <select value={filters.status} onChange={(event) => onChange("status", event.target.value)}>
          <option value="">All</option>
          <option value="PENDING">Pending</option>
          <option value="APPROVED">Approved</option>
          <option value="REJECTED">Rejected</option>
        </select>
      </label>
      <label>
        Category
        <select value={filters.category} onChange={(event) => onChange("category", event.target.value)}>
          <option value="">All</option>
          {categories.map((category) => (
            <option key={category}>{category}</option>
          ))}
        </select>
      </label>
      <label>
        Sort
        <select value={filters.sortBy} onChange={(event) => onChange("sortBy", event.target.value)}>
          <option value="createdAt">Created</option>
          <option value="amount">Amount</option>
          <option value="date">Expense date</option>
          <option value="status">Status</option>
          <option value="category">Category</option>
        </select>
      </label>
      <button
        className="icon-button direction-button"
        onClick={() => onChange("sortDir", filters.sortDir === "asc" ? "desc" : "asc")}
        type="button"
      >
        {filters.sortDir === "asc" ? "Asc" : "Desc"}
      </button>
      <button className="icon-button refresh-button" type="submit">
        <Search size={17} />
        Search
      </button>
    </form>
  );
}

function ReviewQueue({ pendingRequests, reviewReasons, reviewingId, onReasonChange, onDecide }) {
  return (
    <section className="panel review-panel">
      <div className="section-heading">
        <ShieldCheck size={22} />
        <div>
          <p className="eyebrow">Manager review</p>
          <h2>Pending expenses</h2>
        </div>
      </div>

      {pendingRequests.length === 0 ? (
        <div className="empty-state">No pending expenses need review.</div>
      ) : (
        <div className="review-list">
          {pendingRequests.map((request) => (
            <article className="review-item" key={request.id}>
              <RequestItem compact request={request} />
              <label className="reason-field">
                Rejection reason
                <input
                  value={reviewReasons[request.id] || ""}
                  onChange={(event) => onReasonChange(request.id, event.target.value)}
                  placeholder="Missing receipt"
                />
              </label>
              <div className="review-actions">
                <button
                  className="approve-button"
                  disabled={reviewingId === request.id}
                  onClick={() => onDecide(request.id, "APPROVED")}
                  type="button"
                >
                  <Check size={18} />
                  Approve
                </button>
                <button
                  className="reject-button"
                  disabled={reviewingId === request.id}
                  onClick={() => onDecide(request.id, "REJECTED")}
                  type="button"
                >
                  <X size={18} />
                  Reject
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function AccountPanel({
  user,
  users,
  tickets,
  pendingTickets,
  accountForm,
  busy,
  ticketReasons,
  ticketReviewingId,
  onAccountChange,
  onCreateAccount,
  onDeleteEmployee,
  onTicketReasonChange,
  onDecideTicket
}) {
  const isAdmin = user.role === "admin";

  return (
    <section className="account-grid">
      <div className="panel">
        <div className="section-heading">
          <UserPlus size={22} />
          <div>
            <p className="eyebrow">{isAdmin ? "Admin" : "Manager"}</p>
            <h2>{isAdmin ? "Create account" : "Request employee account"}</h2>
          </div>
        </div>
        <form className="expense-form" onSubmit={onCreateAccount}>
          {isAdmin ? (
            <label>
              Role
              <select value={accountForm.role} onChange={(event) => onAccountChange("role", event.target.value)}>
                <option value="employee">Employee</option>
                <option value="manager">Manager</option>
                <option value="admin">Admin</option>
              </select>
            </label>
          ) : null}
          <label>
            Email
            <input
              type="email"
              value={accountForm.email}
              onChange={(event) => onAccountChange("email", event.target.value)}
              required
            />
          </label>
          <label>
            First name
            <input
              value={accountForm.firstName}
              onChange={(event) => onAccountChange("firstName", event.target.value)}
              required
            />
          </label>
          <label>
            Last name
            <input
              value={accountForm.lastName}
              onChange={(event) => onAccountChange("lastName", event.target.value)}
              required
            />
          </label>
          <label>
            Password
            <input
              type="password"
              value={accountForm.password}
              onChange={(event) => onAccountChange("password", event.target.value)}
              required
            />
          </label>
          <button className="primary-button" disabled={busy} type="submit">
            {busy ? <Loader2 className="spin" size={18} /> : <UserPlus size={18} />}
            {isAdmin ? "Create" : "Send ticket"}
          </button>
        </form>
      </div>

      {isAdmin ? (
        <div className="panel">
          <div className="section-heading">
            <Users size={22} />
            <div>
              <p className="eyebrow">Admin</p>
              <h2>Accounts</h2>
            </div>
          </div>
          <div className="user-list">
            {users.map((item) => (
              <article className="user-item" key={item.id}>
                <div>
                  <h3>{item.fullName}</h3>
                  <p>{item.email} · {item.role}</p>
                </div>
                {item.role !== "admin" ? (
                  <button className="danger-icon-button" onClick={() => onDeleteEmployee(item.id)} type="button">
                    <Trash2 size={17} />
                  </button>
                ) : null}
              </article>
            ))}
          </div>
        </div>
      ) : null}

      <div className="panel">
        <div className="section-heading">
          <ClipboardList size={22} />
          <div>
            <p className="eyebrow">{isAdmin ? "Account tickets" : "My account tickets"}</p>
            <h2>{isAdmin ? `${pendingTickets.length} pending` : "Approval status"}</h2>
          </div>
        </div>
        {tickets.length === 0 ? (
          <div className="empty-state">No account tickets.</div>
        ) : (
          <div className="review-list">
            {tickets.map((ticket) => (
              <article className="review-item" key={ticket.id}>
                <div className="request-main">
                  <div>
                    <h3>{ticket.firstName} {ticket.lastName}</h3>
                    <p>{ticket.email} · {ticket.targetRole} · requested by {ticket.requestedBy}</p>
                  </div>
                  <span className={statusClass(ticket.status)}>{ticket.status}</span>
                </div>
                {ticket.reviewReason ? <p className="muted">{ticket.reviewReason}</p> : null}
                {isAdmin && ticket.status === "PENDING" ? (
                  <>
                    <label className="reason-field">
                      Rejection reason
                      <input
                        value={ticketReasons[ticket.id] || ""}
                        onChange={(event) => onTicketReasonChange(ticket.id, event.target.value)}
                        placeholder="Duplicate request"
                      />
                    </label>
                    <div className="review-actions">
                      <button
                        className="approve-button"
                        disabled={ticketReviewingId === ticket.id}
                        onClick={() => onDecideTicket(ticket.id, "APPROVED")}
                        type="button"
                      >
                        <Check size={18} />
                        Approve
                      </button>
                      <button
                        className="reject-button"
                        disabled={ticketReviewingId === ticket.id}
                        onClick={() => onDecideTicket(ticket.id, "REJECTED")}
                        type="button"
                      >
                        <X size={18} />
                        Reject
                      </button>
                    </div>
                  </>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function RequestItem({ request, compact = false }) {
  return (
    <article className={compact ? "request-item compact" : "request-item"}>
      <div className="request-main">
        <div>
          <h3>{request.description}</h3>
          <p>
            {request.category} · {formatDate(request.date)} · {request.employeeName}
          </p>
        </div>
        <strong>{formatCurrency(request.amount)}</strong>
      </div>
      <div className="request-meta">
        <span className={statusClass(request.status)}>{request.status}</span>
        {request.rejectionReason ? <span>{request.rejectionReason}</span> : null}
        {request.reviewedBy ? <span>Reviewed by {request.reviewedBy}</span> : null}
      </div>
    </article>
  );
}

createRoot(document.getElementById("root")).render(<App />);
