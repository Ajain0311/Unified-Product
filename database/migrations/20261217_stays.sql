BEGIN;
CREATE TABLE IF NOT EXISTS stay_rooms (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 owner_id bigint NOT NULL REFERENCES users(id),
 hotel_name varchar(120) NOT NULL, city varchar(80) NOT NULL, address varchar(250) NOT NULL,
 room_name varchar(80) NOT NULL, nightly_rate numeric(12,2) NOT NULL CHECK(nightly_rate > 0),
 capacity integer NOT NULL CHECK(capacity BETWEEN 1 AND 20),
 inventory integer NOT NULL CHECK(inventory BETWEEN 1 AND 500),
 active boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS stay_bookings (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 room_id bigint NOT NULL REFERENCES stay_rooms(id),
 user_id bigint NOT NULL REFERENCES users(id),
 request_id uuid NOT NULL, UNIQUE(user_id,request_id),
 arrival date NOT NULL, departure date NOT NULL CHECK(departure > arrival),
 guests integer NOT NULL CHECK(guests > 0), guest_name varchar(100) NOT NULL,
 total numeric(14,2) NOT NULL CHECK(total > 0),
 status varchar(24) NOT NULL CHECK(status IN ('CONFIRMED','CHECKED_IN','COMPLETED','CANCELLED'))
);
CREATE INDEX IF NOT EXISTS ix_stay_dates ON stay_bookings(room_id,arrival,departure) WHERE status IN ('CONFIRMED','CHECKED_IN');
CREATE INDEX IF NOT EXISTS ix_stay_guests ON stay_bookings(user_id,id);
CREATE INDEX IF NOT EXISTS ix_stay_owners ON stay_rooms(owner_id);
COMMIT;
