

- Real login with JWT sessions.
- Passwords are hashed with bcrypt before storage.
- Seeded admin login:

```text
login: admin123
password: Admin123!123
```

- Employees can submit expense requests with amount, description, category, and date.
- Requests over EUR 50 are automatically rejected by the backend.
- Requests at EUR 50 or below become `PENDING`.
- Managers and admins can approve or reject pending expense requests.
- All roles can search, filter, and sort their visible expense requests.
- Admins can create employee and manager accounts directly.
- Admins can delete employee accounts.
- Managers can request new employee accounts.
- Admins approve or reject manager-created employee account tickets.
- PostgreSQL stores users, account tickets, and expense requests persistently through a Docker volume.

## Run on Localhost

### Prerequisites

- Node.js 20+
- npm
- Docker Desktop (to run PostgreSQL locally)

### Start the database

From the project root:

```bash
docker compose up -d database
```

### Start the backend

In one terminal:

```bash
cd backend
npm install
npm run dev
```

The backend API will be available at:

```text
http://localhost:4000
```

### Start the frontend

In a second terminal:

```bash
cd frontend
npm install
npm run dev
```

The frontend will be available at:

```text
http://localhost:5173
```

### Seeded admin account

Use the seeded admin account first:

```text
login: admin123
password: Admin123!123
```

## Run With Docker

From the project root:

```bash
docker compose up --build
```

Open the frontend at:

```text
http://localhost:5173
```

The backend API runs at:

```text
http://localhost:4000
```

PostgreSQL is exposed locally at:

```text
localhost:5432
```

Use the seeded admin account first:

```text
admin123
Admin123!123
```

Then create employee and manager accounts from the admin dashboard.



### Employee

- Submit expense requests.
- View only their own requests.
- Search, filter by status/category, and sort their request list.

### Manager

- View all expense requests.
- Approve or reject pending expenses.
- Request creation of employee accounts.
- View their own account creation tickets.

### Admin

- View all expense requests.
- Approve or reject pending expenses.
- Create employee and manager accounts directly.
- Delete employee accounts.
- Review manager-submitted employee account tickets.

## Account Creation Rules

- Admin-created accounts are active immediately.
- Manager-created employee accounts are not active immediately.
- A manager request creates an account ticket.
- An admin must approve the ticket before the employee account is created.
- Rejected account tickets require a reason.

## API Summary

Authenticated endpoints require:

```text
Authorization: Bearer <x-x>
```

### `POST /api/auth/login`

```json
{
  "identifier": "admin123",
  "password": "Admin123!123"
}
```

`identifier` can be a username or email address.

### `GET /api/requests`

Query parameters:

```text
q=taxi
status=PENDING | APPROVED | REJECTED
category=Travel
sortBy=createdAt | amount | date | status | category
sortDir=asc | desc
```

Employees see only their own requests. Managers and admins see all requests.

### `POST /api/requests`

Employee only.

```json
{
  "amount": 35,
  "description": "Taxi to airport",
  "category": "Travel",
  "date": "2026-07-06"
}
```

If `amount > 50`, the backend immediately stores the request as `REJECTED`.

### `PATCH /api/requests/:id/decision`

Manager or admin only.

```json
{
  "decision": "REJECTED",
  "reason": "Missing receipt"
}
```

### `GET /api/users`

Admin only. Lists accounts without password hashes.

### `POST /api/users`

Admin only. Creates an employee or manager account.

```json
{
  "role": "manager",
  "email": "manager@example.com",
  "firstName": "Morgan",
  "lastName": "Manager",
  "password": "StrongPass!123"
}
```

### `DELETE /api/users/:id`

Admin only. Deletes employee accounts.

### `POST /api/account-requests`

Manager only. Creates an employee account request for admin approval.

```json
{
  "email": "employee@example.com",
  "firstName": "Alex",
  "lastName": "Employee",
  "password": "StrongPass!123"
}
```

### `PATCH /api/account-requests/:id/decision`

Admin only.

```json
{
  "decision": "APPROVED"
}
```

or:

```json
{
  "decision": "REJECTED",
  "reason": "Duplicate request"
}
```

## Security Notes

- Role switching was removed. Access is based on a signed JWT issued after login.
- Passwords are never returned by the API and are stored only as bcrypt hashes.
- Login attempts are rate-limited.
- The backend uses role-based authorization on every protected route.
- The default `JWT_SECRET` in `docker-compose.yml` is for local development only. Use a strong secret in production.
- This demo uses bearer tokens in local storage for simplicity. A production deployment should consider secure, HTTP-only cookies, HTTPS-only transport, CSRF protections if cookie-based auth is used, audit logging, and password reset flows.

