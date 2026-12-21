-- Smart Laundry schema (SRS chapter 10). All DATETIME values are stored in UTC.

-- Identity ------------------------------------------------------------------
CREATE TABLE roles (
  id   TINYINT UNSIGNED PRIMARY KEY,
  name VARCHAR(20) NOT NULL UNIQUE
);
INSERT INTO roles (id, name) VALUES (1, 'client'), (2, 'rider'), (3, 'admin');

CREATE TABLE users (
  id            BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  role_id       TINYINT UNSIGNED NOT NULL,
  name          VARCHAR(120) NOT NULL,
  email         VARCHAR(190) NOT NULL UNIQUE,
  phone         VARCHAR(20)  NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  status        ENUM('active','suspended') NOT NULL DEFAULT 'active',
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at    DATETIME NULL,
  FOREIGN KEY (role_id) REFERENCES roles(id)
);

-- Supporting table: refresh tokens, stored hashed so they can be revoked.
CREATE TABLE refresh_tokens (
  id         BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  user_id    BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at DATETIME NOT NULL,
  revoked_at DATETIME NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE customer_priorities (
  id     TINYINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  name   VARCHAR(40) NOT NULL UNIQUE,
  weight SMALLINT UNSIGNED NOT NULL DEFAULT 0
);
INSERT INTO customer_priorities (id, name, weight) VALUES (1,'Standard',0),(2,'Silver',20),(3,'Gold',40);

CREATE TABLE client_profiles (
  id          BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL UNIQUE,
  priority_id TINYINT UNSIGNED NOT NULL DEFAULT 1,
  notes       VARCHAR(500) NULL,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (priority_id) REFERENCES customer_priorities(id)
);

CREATE TABLE rider_profiles (
  id               BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  user_id          BIGINT UNSIGNED NOT NULL UNIQUE,
  vehicle_type     ENUM('bicycle','motorbike','car','van') NOT NULL DEFAULT 'motorbike',
  vehicle_no       VARCHAR(20) NULL,
  capacity_kg      DECIMAL(6,2) NOT NULL DEFAULT 40,
  max_jobs         TINYINT UNSIGNED NOT NULL DEFAULT 4,
  is_available     BOOLEAN NOT NULL DEFAULT FALSE,
  last_lat         DECIMAL(9,6) NULL,
  last_lng         DECIMAL(9,6) NULL,
  last_location_at DATETIME(3) NULL,
  last_assigned_at DATETIME(3) NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE addresses (
  id         BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  client_id  BIGINT UNSIGNED NOT NULL,
  label      VARCHAR(40)  NOT NULL,
  line1      VARCHAR(200) NOT NULL,
  area       VARCHAR(100) NOT NULL,
  city       VARCHAR(80)  NOT NULL,
  postcode   VARCHAR(12)  NOT NULL,
  lat        DECIMAL(9,6) NOT NULL,
  lng        DECIMAL(9,6) NOT NULL,
  deleted_at DATETIME NULL,
  FOREIGN KEY (client_id) REFERENCES client_profiles(id)
);

-- Services and orders -------------------------------------------------------
CREATE TABLE services (
  id             BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  name           VARCHAR(80) NOT NULL UNIQUE,
  description    VARCHAR(250) NOT NULL DEFAULT '',
  unit           ENUM('kg','piece') NOT NULL DEFAULT 'kg',
  unit_weight_kg DECIMAL(6,2) NOT NULL DEFAULT 1,
  active         BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE service_prices (
  id             BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  service_id     BIGINT UNSIGNED NOT NULL,
  price          DECIMAL(10,2) NOT NULL,
  effective_from DATETIME(3) NOT NULL,
  effective_to   DATETIME(3) NULL,
  FOREIGN KEY (service_id) REFERENCES services(id),
  INDEX idx_price_service (service_id, effective_to)
);

CREATE TABLE promo_codes (
  id         BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  code       VARCHAR(30) NOT NULL UNIQUE,
  type       ENUM('percent','flat') NOT NULL,
  value      DECIMAL(10,2) NOT NULL,
  min_order  DECIMAL(10,2) NOT NULL DEFAULT 0,
  max_uses   INT UNSIGNED NULL,
  used_count INT UNSIGNED NOT NULL DEFAULT 0,
  expires_at DATETIME NULL,
  active     BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE orders (
  id                  BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  order_no            VARCHAR(20) NOT NULL UNIQUE,
  client_id           BIGINT UNSIGNED NOT NULL,
  pickup_address_id   BIGINT UNSIGNED NOT NULL,
  delivery_address_id BIGINT UNSIGNED NOT NULL,
  status ENUM('placed','confirmed','rider_assigned','picked_up','processing','ready',
              'out_for_delivery','delivered','cancelled') NOT NULL DEFAULT 'placed',
  urgency             ENUM('standard','express') NOT NULL DEFAULT 'standard',
  est_weight_kg       DECIMAL(6,2) NOT NULL,
  pickup_slot_start   DATETIME NOT NULL,
  pickup_slot_end     DATETIME NOT NULL,
  notes               VARCHAR(500) NULL,
  promo_code_id       BIGINT UNSIGNED NULL,
  subtotal            DECIMAL(10,2) NOT NULL DEFAULT 0,
  express_fee         DECIMAL(10,2) NOT NULL DEFAULT 0,
  discount            DECIMAL(10,2) NOT NULL DEFAULT 0,
  total_amount        DECIMAL(10,2) NOT NULL DEFAULT 0,
  pickup_otp          CHAR(4) NOT NULL,
  delivery_otp        CHAR(4) NOT NULL,
  otp_failures        TINYINT UNSIGNED NOT NULL DEFAULT 0,
  -- Allocation state lives in the database so a restart never loses an offer.
  dispatch_state      ENUM('none','queued','offered','assigned','escalated') NOT NULL DEFAULT 'none',
  dispatch_round      INT UNSIGNED NOT NULL DEFAULT 1,
  created_at          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at          DATETIME NULL,
  FOREIGN KEY (client_id) REFERENCES client_profiles(id),
  FOREIGN KEY (pickup_address_id) REFERENCES addresses(id),
  FOREIGN KEY (delivery_address_id) REFERENCES addresses(id),
  FOREIGN KEY (promo_code_id) REFERENCES promo_codes(id),
  INDEX idx_orders_client (client_id, created_at),
  INDEX idx_orders_status (status, pickup_slot_start),
  INDEX idx_orders_dispatch (dispatch_state),
  INDEX idx_orders_created (created_at)
);

CREATE TABLE order_items (
  id         BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  order_id   BIGINT UNSIGNED NOT NULL,
  service_id BIGINT UNSIGNED NOT NULL,
  quantity   DECIMAL(8,2) NOT NULL,
  unit_price DECIMAL(10,2) NOT NULL,
  line_total DECIMAL(10,2) NOT NULL,
  FOREIGN KEY (order_id) REFERENCES orders(id),
  FOREIGN KEY (service_id) REFERENCES services(id)
);

CREATE TABLE order_status_history (
  id         BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  order_id   BIGINT UNSIGNED NOT NULL,
  status     VARCHAR(20) NOT NULL,
  actor_id   BIGINT UNSIGNED NULL COMMENT 'NULL means the system',
  note       VARCHAR(250) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (order_id) REFERENCES orders(id),
  FOREIGN KEY (actor_id) REFERENCES users(id)
);

-- Reserved for recurring plans. The SRS has no functional requirement for it in v1.
CREATE TABLE subscriptions (
  id         BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  client_id  BIGINT UNSIGNED NOT NULL,
  plan_name  VARCHAR(80) NOT NULL,
  frequency  ENUM('weekly','fortnightly','monthly') NOT NULL,
  price      DECIMAL(10,2) NOT NULL,
  next_run   DATE NOT NULL,
  status     ENUM('active','paused','cancelled') NOT NULL DEFAULT 'active',
  FOREIGN KEY (client_id) REFERENCES client_profiles(id)
);

-- Riders and allocation -----------------------------------------------------
CREATE TABLE order_assignments (
  id           BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  order_id     BIGINT UNSIGNED NOT NULL,
  rider_id     BIGINT UNSIGNED NOT NULL,
  leg          ENUM('pickup','delivery') NOT NULL,
  round        INT UNSIGNED NOT NULL DEFAULT 1,
  status       ENUM('offered','accepted','rejected','expired','cancelled') NOT NULL,
  source       ENUM('auto','manual') NOT NULL DEFAULT 'auto',
  score        DECIMAL(5,2) NULL,
  eta_min      DECIMAL(6,1) NULL,
  offered_at   DATETIME(3) NOT NULL,
  expires_at   DATETIME(3) NOT NULL,
  responded_at DATETIME(3) NULL,
  completed_at DATETIME(3) NULL,
  FOREIGN KEY (order_id) REFERENCES orders(id),
  FOREIGN KEY (rider_id) REFERENCES rider_profiles(id),
  INDEX idx_assign_order (order_id, status),
  INDEX idx_assign_rider (rider_id, status),
  INDEX idx_assign_expiry (status, expires_at)
);

CREATE TABLE rider_locations (
  id          BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  rider_id    BIGINT UNSIGNED NOT NULL,
  lat         DECIMAL(9,6) NOT NULL,
  lng         DECIMAL(9,6) NOT NULL,
  accuracy_m  SMALLINT UNSIGNED NULL,
  recorded_at DATETIME NOT NULL,
  FOREIGN KEY (rider_id) REFERENCES rider_profiles(id),
  INDEX idx_loc_rider_time (rider_id, recorded_at),
  INDEX idx_loc_time (recorded_at)
);

CREATE TABLE rider_shifts (
  id         BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  rider_id   BIGINT UNSIGNED NOT NULL,
  weekday    TINYINT UNSIGNED NOT NULL COMMENT '0 = Sunday, in the business time zone',
  start_time TIME NOT NULL,
  end_time   TIME NOT NULL,
  FOREIGN KEY (rider_id) REFERENCES rider_profiles(id)
);

CREATE TABLE rider_earnings (
  id            BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  rider_id      BIGINT UNSIGNED NOT NULL,
  assignment_id BIGINT UNSIGNED NOT NULL UNIQUE,
  amount        DECIMAL(10,2) NOT NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (rider_id) REFERENCES rider_profiles(id),
  FOREIGN KEY (assignment_id) REFERENCES order_assignments(id),
  INDEX idx_earn_rider (rider_id, created_at)
);

CREATE TABLE service_zones (
  id         BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  name       VARCHAR(80) NOT NULL UNIQUE,
  center_lat DECIMAL(9,6) NOT NULL,
  center_lng DECIMAL(9,6) NOT NULL,
  radius_km  DECIMAL(6,2) NOT NULL,
  active     BOOLEAN NOT NULL DEFAULT TRUE
);

-- Supporting table: a rider may serve several zones (SRS 11.2).
CREATE TABLE rider_zones (
  rider_id BIGINT UNSIGNED NOT NULL,
  zone_id  BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (rider_id, zone_id),
  FOREIGN KEY (rider_id) REFERENCES rider_profiles(id),
  FOREIGN KEY (zone_id) REFERENCES service_zones(id)
);

-- Money, feedback, system ---------------------------------------------------
CREATE TABLE payments (
  id         BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  order_id   BIGINT UNSIGNED NOT NULL UNIQUE,
  amount     DECIMAL(10,2) NOT NULL,
  method     ENUM('cash','upi','card') NOT NULL,
  status     ENUM('pending','paid','refunded','cancelled') NOT NULL,
  reference  VARCHAR(80) NULL,
  paid_at    DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders(id),
  INDEX idx_pay_status (status, paid_at)
);

CREATE TABLE invoices (
  id         BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  order_id   BIGINT UNSIGNED NOT NULL UNIQUE,
  invoice_no VARCHAR(20) NOT NULL UNIQUE,
  amount     DECIMAL(10,2) NOT NULL,
  issued_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders(id)
);

CREATE TABLE reviews (
  id         BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  order_id   BIGINT UNSIGNED NOT NULL UNIQUE,
  client_id  BIGINT UNSIGNED NOT NULL,
  rider_id   BIGINT UNSIGNED NULL,
  rating     TINYINT UNSIGNED NOT NULL,
  comment    VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders(id),
  FOREIGN KEY (client_id) REFERENCES client_profiles(id),
  FOREIGN KEY (rider_id) REFERENCES rider_profiles(id),
  CHECK (rating BETWEEN 1 AND 5)
);

CREATE TABLE complaints (
  id          BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  order_id    BIGINT UNSIGNED NOT NULL,
  client_id   BIGINT UNSIGNED NOT NULL,
  subject     VARCHAR(120) NOT NULL,
  body        VARCHAR(1000) NOT NULL,
  status      ENUM('open','in_progress','resolved') NOT NULL DEFAULT 'open',
  resolution  VARCHAR(1000) NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at DATETIME NULL,
  FOREIGN KEY (order_id) REFERENCES orders(id),
  FOREIGN KEY (client_id) REFERENCES client_profiles(id),
  INDEX idx_complaint_status (status)
);

CREATE TABLE notifications (
  id         BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  user_id    BIGINT UNSIGNED NOT NULL,
  order_id   BIGINT UNSIGNED NULL,
  title      VARCHAR(120) NOT NULL,
  body       VARCHAR(300) NOT NULL DEFAULT '',
  read_at    DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (order_id) REFERENCES orders(id),
  INDEX idx_notif_user (user_id, created_at)
);

CREATE TABLE audit_logs (
  id         BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  actor_id   BIGINT UNSIGNED NULL,
  action     VARCHAR(60) NOT NULL,
  entity     VARCHAR(40) NOT NULL,
  entity_id  BIGINT UNSIGNED NULL,
  details    JSON NULL,
  ip         VARCHAR(45) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (actor_id) REFERENCES users(id),
  INDEX idx_audit_time (created_at),
  INDEX idx_audit_entity (entity, entity_id)
);

-- Supporting table: admin-configurable weights and thresholds. Defaults live in settings.js.
CREATE TABLE settings (
  name  VARCHAR(40) PRIMARY KEY,
  value JSON NOT NULL
);
