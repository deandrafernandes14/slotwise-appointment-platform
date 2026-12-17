# SlotWise — Appointment Booking & Business Analytics Platform
Customers browse businesses, see live slots and book/cancel/reschedule. Owners manage services, hours, appointments and see analytics computed from real DB data.

**Stack:** Node.js, Express, PostgreSQL, JWT, bcrypt, Chart.js, vanilla JS UI, Docker, Python/Pandas.

## Run
```
docker compose up -d --build
docker compose exec app node database/seed.js
```
Open http://localhost:3000. Demo (password `password123`): `owner@slotwise.demo`, `customer@slotwise.demo`.

Without Docker: start Postgres, `export DATABASE_URL=postgres://...`, `npm install && npm start && npm run seed`.

## Double-booking prevention
A PostgreSQL `EXCLUDE USING gist` constraint on `(business_id, tstzrange(start,end))` rejects overlapping non-cancelled appointments, so simultaneous requests cannot both succeed (API returns 409).

## Analytics
Owner dashboard → Export CSV → `python analytics/analyze.py appointments.csv` → import output CSVs into Power BI.

## Limitations
Business-level slots (no per-staff scheduling), no admin dashboard, no automated tests yet, times shown in UTC.
