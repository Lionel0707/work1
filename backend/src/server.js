import bcrypt from "bcryptjs";
import cors from "cors";
import express from "express";
import "express-async-errors";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import jwt from "jsonwebtoken";
import morgan from "morgan";
import path from "path";
import pg from "pg";
import { fileURLToPath } from "url";

const { Pool } = pg;

const app = express();
const PORT = process.env.PORT || 4000;
const SERVE_FRONTEND = process.env.SERVE_FRONTEND === "true";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "../public");
const AUTO_REJECT_LIMIT = 50;
const JWT_SECRET = process.env.JWT_SECRET || (process.env.NODE_ENV === "production" ? undefined : "change-this-dev-secret-before-production");
const JWT_EXPIRES_IN = "8h";
const AUTH_COOKIE_NAME = "expenseApprovalSession";
const DATABASE_URL =
  process.env.DATABASE_URL || "postgres://expense:expense@localhost:5432/expense_approval";

if (!JWT_SECRET) {
  throw new Error("JWT_SECRET must be set in production.");
}

const pool = new Pool({ connectionString: DATABASE_URL });

app.disable("x-powered-by");
app.use(helmet());
app.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        return callback(null, true);
      }

      const allowed = /^http:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|192\.168\.\d+\.\d+):5173$/.test(origin);
      if (allowed) {
        return callback(null, true);
      }

      return callback(new Error("Origin not allowed by CORS"), false);
    },
    credentials: true
  })
);
app.use(express.json({ limit: "20kb" }));
app.use(morgan("dev"));

app.use(
  "/api/auth/login",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false
  })
);

const rolesThatCanReview = new Set(["admin", "manager"]);
const allRoles = new Set(["admin", "manager", "employee"]);

async function query(text, params = []) {
  return pool.query(text, params);
}

async function waitForDatabase() {
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    try {
      await query("select 1");
      return;
    } catch (error) {
      if (attempt === 30) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}

function publicUser(row) {
  if (!row) {
    return null;
  }

  return {
    id: String(row.id),
    username: row.username,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    fullName: `${row.first_name} ${row.last_name}`,
    role: row.role,
    createdAt: row.created_at
  };
}

function requestView(row) {
  return {
    id: String(row.id),
    amount: Number(row.amount),
    description: row.description,
    category: row.category,
    date: row.expense_date instanceof Date ? row.expense_date.toISOString().slice(0, 10) : row.expense_date,
    employeeName: row.employee_name,
    employeeEmail: row.employee_email,
    status: row.status,
    rejectionReason: row.rejection_reason,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function accountTicketView(row) {
  return {
    id: String(row.id),
    targetRole: row.target_role,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    requestedBy: row.requested_by,
    status: row.status,
    reviewReason: row.review_reason,
    reviewedBy: row.reviewed_by,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at
  };
}

function normalizeStatus(status) {
  const upper = String(status || "").toUpperCase();
  return ["PENDING", "APPROVED", "REJECTED"].includes(upper) ? upper : null;
}

function normalizeRole(role) {
  const lower = String(role || "").toLowerCase();
  return allRoles.has(lower) ? lower : null;
}

function isValidDate(value) {
  if (!value || Number.isNaN(Date.parse(value))) {
    return false;
  }

  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}

function validatePassword(password) {
  const value = String(password || "");
  if (value.length < 6) {
    return "Password must be at least 6 characters.";
  }
  if (/\s/.test(value)) {
    return "Password cannot contain spaces.";
  }
  return null;
}

function getBearerToken(req) {
  const header = String(req.header("authorization") || "");
  if (header.toLowerCase().startsWith("bearer ")) {
    return header.slice(7).trim();
  }

  const cookieHeader = String(req.headers.cookie || "");
  const cookieMatch = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${AUTH_COOKIE_NAME}=`));

  if (!cookieMatch) {
    return null;
  }

  return decodeURIComponent(cookieMatch.slice(AUTH_COOKIE_NAME.length + 1));
}

async function authenticate(req, res, next) {
  const token = getBearerToken(req);

  if (!token) {
    return res.status(401).json({ message: "Authentication is required." });
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const result = await query(
      "select id, username, email, first_name, last_name, role, created_at from users where id = $1",
      [payload.sub]
    );

    if (result.rowCount === 0) {
      return res.status(401).json({ message: "User no longer exists." });
    }

    req.user = result.rows[0];
    return next();
  } catch (_error) {
    return res.status(401).json({ message: "Session is invalid or expired." });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ message: "You do not have permission for this action." });
    }
    return next();
  };
}

async function createUser({ username = null, email, firstName, lastName, password, role, createdBy = null }) {
  const passwordHash = await bcrypt.hash(password, 12);
  const result = await query(
    `insert into users (username, email, first_name, last_name, password_hash, role, created_by)
     values ($1, lower($2), $3, $4, $5, $6, $7)
     returning id, username, email, first_name, last_name, role, created_at`,
    [username, email, firstName, lastName, passwordHash, role, createdBy]
  );

  return result.rows[0];
}

function parseAccountInput(body, allowedRoles) {
  const role = normalizeRole(body.role || body.targetRole);
  const email = String(body.email || "").trim().toLowerCase();
  const firstName = String(body.firstName || "").trim();
  const lastName = String(body.lastName || "").trim();
  const password = String(body.password || "");
  const errors = {};

  if (!role || !allowedRoles.includes(role)) {
    errors.role = `Role must be ${allowedRoles.join(" or ")}.`;
  }
  if (!isValidEmail(email)) {
    errors.email = "A valid email address is required.";
  }
  if (!firstName) {
    errors.firstName = "First name is required.";
  }
  if (!lastName) {
    errors.lastName = "Last name is required.";
  }

  const passwordError = validatePassword(password);
  if (passwordError) {
    errors.password = passwordError;
  }

  return { role, email, firstName, lastName, password, errors };
}

async function initializeDatabase() {
  await query(`
    create table if not exists users (
      id serial primary key,
      username text unique,
      email text not null unique,
      first_name text not null,
      last_name text not null,
      password_hash text not null,
      role text not null check (role in ('admin', 'manager', 'employee')),
      created_by integer references users(id) on delete set null,
      created_at timestamptz not null default now()
    )
  `);

  await query(`
    create table if not exists expense_requests (
      id serial primary key,
      amount numeric(10, 2) not null check (amount > 0),
      description text not null,
      category text not null,
      expense_date date not null,
      employee_id integer not null references users(id) on delete cascade,
      status text not null check (status in ('PENDING', 'APPROVED', 'REJECTED')),
      rejection_reason text,
      reviewed_by integer references users(id) on delete set null,
      reviewed_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  `);

  await query(`
    create table if not exists account_requests (
      id serial primary key,
      target_role text not null check (target_role in ('manager', 'employee')),
      email text not null,
      first_name text not null,
      last_name text not null,
      password_hash text not null,
      requested_by integer not null references users(id) on delete cascade,
      status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
      reviewed_by integer references users(id) on delete set null,
      review_reason text,
      reviewed_at timestamptz,
      created_at timestamptz not null default now()
    )
  `);

  const admin = await query("select id from users where username = $1", ["admin123"]);
  if (admin.rowCount === 0) {
    await createUser({
      username: "admin123",
      email: "admin123@local.test",
      firstName: "System",
      lastName: "Admin",
      password: "Admin123!123",
      role: "admin"
    });
    console.log("Seeded admin login admin123 / Admin123!123");
  }
}

app.get("/api/health", async (_req, res) => {
  await query("select 1");
  res.json({ ok: true });
});

app.post("/api/auth/login", async (req, res) => {
  const identifier = String(req.body.identifier || req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");

  if (!identifier || !password) {
    return res.status(400).json({ message: "Login and password are required." });
  }

  const result = await query(
    `select id, username, email, first_name, last_name, password_hash, role, created_at
     from users
     where lower(email) = $1 or lower(username) = $1`,
    [identifier]
  );

  if (result.rowCount === 0) {
    return res.status(401).json({ message: "Invalid login or password." });
  }

  const user = result.rows[0];
  const isValid = await bcrypt.compare(password, user.password_hash);
  if (!isValid) {
    return res.status(401).json({ message: "Invalid login or password." });
  }

  const token = signToken(user);
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 8 * 60 * 60 * 1000
  });

  return res.json({ token, user: publicUser(user) });
});

app.post("/api/auth/logout", (_req, res) => {
  res.clearCookie(AUTH_COOKIE_NAME, { path: "/" });
  return res.json({ ok: true });
});

app.get("/api/auth/me", authenticate, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

app.get("/api/requests", authenticate, async (req, res) => {
  const statusFilter = normalizeStatus(req.query.status);
  const q = String(req.query.q || "").trim();
  const category = String(req.query.category || "").trim();
  const sortBy = ["createdAt", "amount", "date", "status", "category"].includes(req.query.sortBy)
    ? req.query.sortBy
    : "createdAt";
  const sortDir = String(req.query.sortDir || "desc").toLowerCase() === "asc" ? "asc" : "desc";
  const sortColumns = {
    createdAt: "er.created_at",
    amount: "er.amount",
    date: "er.expense_date",
    status: "er.status",
    category: "er.category"
  };

  const clauses = [];
  const values = [];

  if (!rolesThatCanReview.has(req.user.role)) {
    values.push(req.user.id);
    clauses.push(`er.employee_id = $${values.length}`);
  }

  if (statusFilter) {
    values.push(statusFilter);
    clauses.push(`er.status = $${values.length}`);
  }

  if (category) {
    values.push(category);
    clauses.push(`er.category = $${values.length}`);
  }

  if (q) {
    values.push(`%${q.toLowerCase()}%`);
    clauses.push(
      `(lower(er.description) like $${values.length} or lower(er.category) like $${values.length} or lower(u.email) like $${values.length} or lower(u.first_name || ' ' || u.last_name) like $${values.length})`
    );
  }

  const where = clauses.length > 0 ? `where ${clauses.join(" and ")}` : "";
  const result = await query(
    `select er.*, u.email as employee_email, u.first_name || ' ' || u.last_name as employee_name,
            reviewer.first_name || ' ' || reviewer.last_name as reviewed_by
     from expense_requests er
     join users u on u.id = er.employee_id
     left join users reviewer on reviewer.id = er.reviewed_by
     ${where}
     order by ${sortColumns[sortBy]} ${sortDir}, er.id desc`,
    values
  );

  res.json(result.rows.map(requestView));
});

app.post("/api/requests", authenticate, requireRole("employee"), async (req, res) => {
  const amount = Number(req.body.amount);
  const description = String(req.body.description || "").trim();
  const category = String(req.body.category || "").trim();
  const date = String(req.body.date || "").trim();
  const errors = {};

  if (!Number.isFinite(amount) || amount <= 0) {
    errors.amount = "Amount must be a positive number.";
  }
  if (!description) {
    errors.description = "Description is required.";
  }
  if (!category) {
    errors.category = "Category is required.";
  }
  if (!isValidDate(date)) {
    errors.date = "Date must use YYYY-MM-DD format.";
  }
  if (Object.keys(errors).length > 0) {
    return res.status(400).json({ message: "Expense request is invalid.", errors });
  }

  const shouldAutoReject = amount > AUTO_REJECT_LIMIT;
  const result = await query(
    `insert into expense_requests
       (amount, description, category, expense_date, employee_id, status, rejection_reason, reviewed_by, reviewed_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, case when $8::integer is null then null else now() end)
     returning *`,
    [
      amount,
      description,
      category,
      date,
      req.user.id,
      shouldAutoReject ? "REJECTED" : "PENDING",
      shouldAutoReject ? `Automatically rejected because the amount is over EUR ${AUTO_REJECT_LIMIT}.` : null,
      shouldAutoReject ? req.user.id : null
    ]
  );

  const enriched = await query(
    `select er.*, u.email as employee_email, u.first_name || ' ' || u.last_name as employee_name,
            case when er.reviewed_by = er.employee_id and er.status = 'REJECTED' then 'System' else reviewer.first_name || ' ' || reviewer.last_name end as reviewed_by
     from expense_requests er
     join users u on u.id = er.employee_id
     left join users reviewer on reviewer.id = er.reviewed_by
     where er.id = $1`,
    [result.rows[0].id]
  );

  return res.status(201).json(requestView(enriched.rows[0]));
});

app.patch("/api/requests/:id/decision", authenticate, requireRole("admin", "manager"), async (req, res) => {
  const decision = String(req.body.decision || "").toUpperCase();
  const reason = String(req.body.reason || "").trim();

  if (!["APPROVED", "REJECTED"].includes(decision)) {
    return res.status(400).json({ message: "Decision must be APPROVED or REJECTED." });
  }
  if (decision === "REJECTED" && !reason) {
    return res.status(400).json({ message: "A rejection reason is required." });
  }

  const result = await query(
    `update expense_requests
     set status = $1,
         rejection_reason = $2,
         reviewed_by = $3,
         reviewed_at = now(),
         updated_at = now()
     where id = $4 and status = 'PENDING'
     returning *`,
    [decision, decision === "REJECTED" ? reason : null, req.user.id, req.params.id]
  );

  if (result.rowCount === 0) {
    return res.status(404).json({ message: "Pending expense request was not found." });
  }

  const enriched = await query(
    `select er.*, u.email as employee_email, u.first_name || ' ' || u.last_name as employee_name,
            reviewer.first_name || ' ' || reviewer.last_name as reviewed_by
     from expense_requests er
     join users u on u.id = er.employee_id
     left join users reviewer on reviewer.id = er.reviewed_by
     where er.id = $1`,
    [result.rows[0].id]
  );

  return res.json(requestView(enriched.rows[0]));
});

app.get("/api/users", authenticate, requireRole("admin"), async (_req, res) => {
  const result = await query(
    `select id, username, email, first_name, last_name, role, created_at
     from users
     order by role, first_name, last_name`
  );
  res.json(result.rows.map(publicUser));
});

app.post("/api/users", authenticate, requireRole("admin"), async (req, res) => {
  const input = parseAccountInput(req.body, ["employee", "manager", "admin"]);
  if (Object.keys(input.errors).length > 0) {
    return res.status(400).json({ message: "Account is invalid.", errors: input.errors });
  }

  try {
    const user = await createUser({
      email: input.email,
      firstName: input.firstName,
      lastName: input.lastName,
      password: input.password,
      role: input.role,
      createdBy: req.user.id
    });
    return res.status(201).json(publicUser(user));
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ message: "An account with that email already exists." });
    }
    throw error;
  }
});

app.delete("/api/users/:id", authenticate, requireRole("admin"), async (req, res) => {
  if (String(req.user.id) === String(req.params.id)) {
    return res.status(400).json({ message: "You cannot delete your own account." });
  }

  const result = await query(
    "delete from users where id = $1 and role in ('employee', 'manager') returning id",
    [req.params.id]
  );

  if (result.rowCount === 0) {
    return res.status(404).json({ message: "Account was not found." });
  }

  return res.status(204).send();
});

app.get("/api/account-requests", authenticate, async (req, res) => {
  const status = normalizeStatus(req.query.status);
  const values = [];
  const clauses = [];

  if (req.user.role === "employee") {
    return res.status(403).json({ message: "Employees cannot view account tickets." });
  }

  if (req.user.role === "manager") {
    values.push(req.user.id);
    clauses.push(`ar.requested_by = $${values.length}`);
  }

  if (status) {
    values.push(status);
    clauses.push(`ar.status = $${values.length}`);
  }

  const where = clauses.length > 0 ? `where ${clauses.join(" and ")}` : "";
  const result = await query(
    `select ar.*, requester.first_name || ' ' || requester.last_name as requested_by,
            reviewer.first_name || ' ' || reviewer.last_name as reviewed_by
     from account_requests ar
     join users requester on requester.id = ar.requested_by
     left join users reviewer on reviewer.id = ar.reviewed_by
     ${where}
     order by ar.created_at desc`,
    values
  );

  return res.json(result.rows.map(accountTicketView));
});

app.post("/api/account-requests", authenticate, requireRole("manager"), async (req, res) => {
  const input = parseAccountInput({ ...req.body, role: "employee" }, ["employee"]);
  if (Object.keys(input.errors).length > 0) {
    return res.status(400).json({ message: "Account request is invalid.", errors: input.errors });
  }

  const existing = await query("select id from users where email = lower($1)", [input.email]);
  if (existing.rowCount > 0) {
    return res.status(409).json({ message: "An account with that email already exists." });
  }

  const passwordHash = await bcrypt.hash(input.password, 12);
  const result = await query(
    `insert into account_requests (target_role, email, first_name, last_name, password_hash, requested_by)
     values ('employee', lower($1), $2, $3, $4, $5)
     returning *`,
    [input.email, input.firstName, input.lastName, passwordHash, req.user.id]
  );

  const enriched = await query(
    `select ar.*, requester.first_name || ' ' || requester.last_name as requested_by,
            reviewer.first_name || ' ' || reviewer.last_name as reviewed_by
     from account_requests ar
     join users requester on requester.id = ar.requested_by
     left join users reviewer on reviewer.id = ar.reviewed_by
     where ar.id = $1`,
    [result.rows[0].id]
  );

  return res.status(201).json(accountTicketView(enriched.rows[0]));
});

app.patch("/api/account-requests/:id/decision", authenticate, requireRole("admin"), async (req, res) => {
  const decision = String(req.body.decision || "").toUpperCase();
  const reason = String(req.body.reason || "").trim();

  if (!["APPROVED", "REJECTED"].includes(decision)) {
    return res.status(400).json({ message: "Decision must be APPROVED or REJECTED." });
  }
  if (decision === "REJECTED" && !reason) {
    return res.status(400).json({ message: "A rejection reason is required." });
  }

  const client = await pool.connect();
  try {
    await client.query("begin");
    const ticket = await client.query(
      "select * from account_requests where id = $1 and status = 'PENDING' for update",
      [req.params.id]
    );

    if (ticket.rowCount === 0) {
      await client.query("rollback");
      return res.status(404).json({ message: "Pending account ticket was not found." });
    }

    if (decision === "APPROVED") {
      const exists = await client.query("select id from users where email = $1", [ticket.rows[0].email]);
      if (exists.rowCount > 0) {
        await client.query("rollback");
        return res.status(409).json({ message: "An account with that email already exists." });
      }

      await client.query(
        `insert into users (email, first_name, last_name, password_hash, role, created_by)
         values ($1, $2, $3, $4, $5, $6)`,
        [
          ticket.rows[0].email,
          ticket.rows[0].first_name,
          ticket.rows[0].last_name,
          ticket.rows[0].password_hash,
          ticket.rows[0].target_role,
          req.user.id
        ]
      );
    }

    await client.query(
      `update account_requests
       set status = $1, review_reason = $2, reviewed_by = $3, reviewed_at = now()
       where id = $4`,
      [decision, decision === "REJECTED" ? reason : null, req.user.id, req.params.id]
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }

  const result = await query(
    `select ar.*, requester.first_name || ' ' || requester.last_name as requested_by,
            reviewer.first_name || ' ' || reviewer.last_name as reviewed_by
     from account_requests ar
     join users requester on requester.id = ar.requested_by
     left join users reviewer on reviewer.id = ar.reviewed_by
     where ar.id = $1`,
    [req.params.id]
  );

  return res.json(accountTicketView(result.rows[0]));
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ message: "Unexpected server error." });
});

if (SERVE_FRONTEND) {
  app.use(express.static(publicDir));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(publicDir, "index.html"));
  });
} else {
  app.use((_req, res) => {
    res.status(404).json({ message: "Route not found." });
  });
}

await waitForDatabase();
await initializeDatabase();

app.listen(PORT, () => {
  console.log(`Expense approval API listening on port ${PORT}`);
});
