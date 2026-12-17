CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE IF NOT EXISTS users(id SERIAL PRIMARY KEY,name TEXT NOT NULL,email TEXT UNIQUE NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN('customer','owner','admin')),created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS businesses(id SERIAL PRIMARY KEY,owner_id INT UNIQUE REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,category TEXT DEFAULT 'General',open_hour INT DEFAULT 9,close_hour INT DEFAULT 17);
CREATE TABLE IF NOT EXISTS services(id SERIAL PRIMARY KEY,business_id INT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,name TEXT NOT NULL,price NUMERIC(10,2) NOT NULL,duration_min INT NOT NULL CHECK(duration_min>0));
CREATE TABLE IF NOT EXISTS appointments(id SERIAL PRIMARY KEY,business_id INT NOT NULL REFERENCES businesses(id),service_id INT NOT NULL REFERENCES services(id),customer_id INT NOT NULL REFERENCES users(id),starts_at TIMESTAMPTZ NOT NULL,ends_at TIMESTAMPTZ NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','confirmed','completed','cancelled')),price NUMERIC(10,2) NOT NULL,created_at TIMESTAMPTZ DEFAULT now(),
 EXCLUDE USING gist (business_id WITH =, tstzrange(starts_at,ends_at) WITH &&) WHERE (status<>'cancelled'));
CREATE INDEX IF NOT EXISTS idx_appt_business_start ON appointments(business_id,starts_at);
CREATE INDEX IF NOT EXISTS idx_appt_customer ON appointments(customer_id);
