-- LocalConnect Database Schema
-- Run this in your Supabase SQL editor

-- Enable PostGIS for location queries
create extension if not exists postgis;

-- VENDORS table
create table vendors (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  phone text not null unique,
  phone_verified boolean default false,
  whatsapp_phone text,
  services text[] not null, -- e.g. ['plumber', 'electrician']
  area text not null,        -- e.g. 'Umuahia North'
  city text not null,
  state text not null,
  location geography(point, 4326), -- GPS coordinates
  photo_url text,
  voice_note_url text,
  video_url text,
  nin text,
  nin_verified boolean default false,
  device_info jsonb,         -- user agent, IP, device metadata from registration
  registration_ip text,
  registration_metadata jsonb, -- anything else captured at registration
  is_active boolean default true,
  is_available boolean default true, -- online/offline toggle
  rating numeric(3,2) default 0,
  total_jobs integer default 0,
  total_reviews integer default 0,
  verified_badge boolean default false, -- true when NIN is verified
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- BUYERS table
create table buyers (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique,
  phone_verified boolean default false,
  full_name text,
  rating numeric(3,2) default 0,
  total_bookings integer default 0,
  is_blocked boolean default false,
  created_at timestamptz default now()
);

-- SERVICE REQUESTS table
create table service_requests (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid references buyers(id),
  service_type text not null,        -- what they need
  description text,                  -- extra details
  location geography(point, 4326),   -- buyer's location
  location_address text,             -- human readable address
  status text default 'pending',     -- pending | matched | accepted | in_progress | completed | cancelled
  connection_fee_paid boolean default false,
  connection_fee_amount integer default 500, -- in kobo or naira
  paystack_reference text,
  matched_vendor_id uuid references vendors(id),
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- DISPATCH LOG — tracks which vendors were notified and their responses
create table dispatch_log (
  id uuid primary key default gen_random_uuid(),
  request_id uuid references service_requests(id),
  vendor_id uuid references vendors(id),
  notified_at timestamptz default now(),
  response text,              -- 'accepted' | 'declined' | 'timeout'
  responded_at timestamptz,
  distance_km numeric(10,2)   -- how far the vendor was from buyer
);

-- JOBS table — created when vendor accepts and buyer pays connection fee
create table jobs (
  id uuid primary key default gen_random_uuid(),
  request_id uuid references service_requests(id),
  vendor_id uuid references vendors(id),
  buyer_id uuid references buyers(id),
  status text default 'confirmed', -- confirmed | vendor_arrived | completed | disputed
  vendor_arrived_at timestamptz,
  completed_at timestamptz,
  buyer_rating integer,       -- 1-5
  vendor_rating integer,      -- 1-5
  buyer_review text,
  vendor_review text,
  created_at timestamptz default now()
);

-- VENDOR SERVICES lookup (normalised list of what we support)
create table service_types (
  id serial primary key,
  name text not null unique,      -- 'plumber'
  display_name text not null,     -- 'Plumber / Pipe Work'
  category text not null,         -- 'Home Services'
  is_active boolean default true
);

insert into service_types (name, display_name, category) values
  ('plumber', 'Plumber / Pipe Work', 'Home Services'),
  ('electrician', 'Electrician', 'Home Services'),
  ('cleaner', 'House / Office Cleaner', 'Home Services'),
  ('painter', 'Painter', 'Home Services'),
  ('ac_technician', 'AC Technician', 'Home Services'),
  ('carpenter', 'Carpenter / Furniture', 'Home Services'),
  ('welder', 'Welder', 'Home Services'),
  ('generator_repair', 'Generator Repair', 'Home Services'),
  ('catering', 'Catering / Cook', 'Food & Events'),
  ('event_decoration', 'Event Decoration', 'Food & Events'),
  ('photographer', 'Photographer / Videographer', 'Creative'),
  ('tailor', 'Tailor / Fashion Designer', 'Creative'),
  ('barber', 'Barber', 'Beauty'),
  ('makeup_artist', 'Makeup Artist', 'Beauty'),
  ('dispatch_rider', 'Dispatch / Delivery', 'Logistics'),
  ('lesson_teacher', 'Lesson Teacher / Tutor', 'Education'),
  ('phone_repair', 'Phone / Laptop Repair', 'Tech'),
  ('laundry', 'Laundry / Dry Cleaning', 'Home Services');

-- PAYMENTS table
create table payments (
  id uuid primary key default gen_random_uuid(),
  request_id uuid references service_requests(id),
  buyer_id uuid references buyers(id),
  amount integer not null,        -- in kobo
  currency text default 'NGN',
  paystack_reference text unique,
  paystack_status text,           -- success | failed | pending
  paid_at timestamptz,
  created_at timestamptz default now()
);

-- RLS Policies (basic — tighten later)
alter table vendors enable row level security;
alter table buyers enable row level security;
alter table service_requests enable row level security;
alter table jobs enable row level security;

-- Index for location queries
create index vendors_location_idx on vendors using gist(location);
create index requests_location_idx on service_requests using gist(location);
create index vendors_services_idx on vendors using gin(services);
