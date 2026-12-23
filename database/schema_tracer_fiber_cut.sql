-- =====================================================================
-- SKEMA DATABASE MYSQL / MARIADB TERORMALISASI: tracer_fiber_cut
-- Kompatibel: MariaDB 10.5+ / MySQL 8.0+ (Raspberry Pi 3 32-bit)
-- =====================================================================

CREATE DATABASE IF NOT EXISTS tracer_fiber_cut
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE tracer_fiber_cut;

CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(50) NOT NULL UNIQUE,
  full_name VARCHAR(100) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('admin', 'teknis') NOT NULL DEFAULT 'teknis',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  last_login_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_sessions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  token_hash CHAR(64) NOT NULL UNIQUE,
  user_id INT UNSIGNED NULL,
  username VARCHAR(50) NOT NULL,
  full_name VARCHAR(100) NOT NULL,
  role ENUM('admin', 'teknis') NOT NULL,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sessions_user (user_id),
  INDEX idx_sessions_expires (expires_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS network_nodes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  node_code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  node_type ENUM('DC', 'OLT', 'ODC', 'JB', 'SHELTER', 'CABANG') NOT NULL,
  latitude DECIMAL(10, 7) NOT NULL,
  longitude DECIMAL(10, 7) NOT NULL,
  address VARCHAR(255) NULL,
  description TEXT NULL,
  can_be_otdr_origin TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_node_type (node_type),
  INDEX idx_node_coords (latitude, longitude)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS cable_segments (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  segment_code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL,
  from_node_id INT UNSIGNED NOT NULL,
  to_node_id INT UNSIGNED NOT NULL,
  cable_type ENUM('Feeder', 'Backbone', 'Branch') NOT NULL DEFAULT 'Backbone',
  installation_type ENUM('Aerial', 'Underground', 'Duct') NOT NULL DEFAULT 'Aerial',
  cable_capacity SMALLINT UNSIGNED NOT NULL DEFAULT 24,
  geo_length_km DECIMAL(10, 4) NOT NULL DEFAULT 0.0000,
  slack_km DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
  total_length_km DECIMAL(10, 4) GENERATED ALWAYS AS (geo_length_km + slack_km) STORED,
  status ENUM('active', 'warning', 'cut', 'maintenance') NOT NULL DEFAULT 'active',
  source_import ENUM('manual_map', 'kml', 'kmz') NOT NULL DEFAULT 'manual_map',
  notes TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_seg_from (from_node_id),
  INDEX idx_seg_to (to_node_id),
  INDEX idx_seg_status (status),
  CONSTRAINT fk_seg_from FOREIGN KEY (from_node_id) REFERENCES network_nodes(id) ON DELETE RESTRICT,
  CONSTRAINT fk_seg_to FOREIGN KEY (to_node_id) REFERENCES network_nodes(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS segment_coordinates (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  segment_id INT UNSIGNED NOT NULL,
  seq_order INT UNSIGNED NOT NULL,
  latitude DECIMAL(10, 7) NOT NULL,
  longitude DECIMAL(10, 7) NOT NULL,
  distance_from_start_km DECIMAL(10, 4) NOT NULL DEFAULT 0.0000,
  UNIQUE KEY uq_seg_seq (segment_id, seq_order),
  INDEX idx_seg_coord_order (segment_id, seq_order),
  CONSTRAINT fk_coord_segment FOREIGN KEY (segment_id) REFERENCES cable_segments(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS backbone_routes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  route_code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  origin_node_id INT UNSIGNED NOT NULL,
  destination_node_id INT UNSIGNED NOT NULL,
  description TEXT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_route_origin FOREIGN KEY (origin_node_id) REFERENCES network_nodes(id) ON DELETE RESTRICT,
  CONSTRAINT fk_route_dest FOREIGN KEY (destination_node_id) REFERENCES network_nodes(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS route_segments (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  route_id INT UNSIGNED NOT NULL,
  segment_id INT UNSIGNED NOT NULL,
  seq_order SMALLINT UNSIGNED NOT NULL,
  is_reversed TINYINT(1) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_route_seg (route_id, segment_id),
  UNIQUE KEY uq_route_seq (route_id, seq_order),
  CONSTRAINT fk_rs_route FOREIGN KEY (route_id) REFERENCES backbone_routes(id) ON DELETE CASCADE,
  CONSTRAINT fk_rs_segment FOREIGN KEY (segment_id) REFERENCES cable_segments(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS fiber_cores (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  segment_id INT UNSIGNED NOT NULL,
  core_number SMALLINT UNSIGNED NOT NULL,
  tube_number TINYINT UNSIGNED NOT NULL,
  tube_color VARCHAR(20) NOT NULL,
  core_color VARCHAR(20) NOT NULL,
  status ENUM('active', 'spare', 'cut', 'reserved', 'damaged') NOT NULL DEFAULT 'spare',
  circuit_name VARCHAR(100) NULL,
  customer_or_link VARCHAR(150) NULL,
  attenuation_db DECIMAL(6, 2) NULL,
  destination_note VARCHAR(255) NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_segment_core (segment_id, core_number),
  INDEX idx_core_status (status),
  CONSTRAINT fk_core_segment FOREIGN KEY (segment_id) REFERENCES cable_segments(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS fiber_cut_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ticket_code VARCHAR(40) NOT NULL UNIQUE,
  route_id INT UNSIGNED NULL,
  origin_node_id INT UNSIGNED NOT NULL,
  cut_segment_id INT UNSIGNED NOT NULL,
  otdr_distance_km DECIMAL(10, 4) NOT NULL,
  total_chain_km DECIMAL(10, 4) NOT NULL,
  offset_in_segment_km DECIMAL(10, 4) NOT NULL,
  cut_lat DECIMAL(10, 7) NOT NULL,
  cut_lng DECIMAL(10, 7) NOT NULL,
  google_maps_url VARCHAR(255) NOT NULL,
  affected_cores VARCHAR(255) NULL,
  severity ENUM('critical', 'major', 'minor') NOT NULL DEFAULT 'critical',
  status ENUM('open', 'dispatch', 'splicing', 'resolved') NOT NULL DEFAULT 'open',
  technician_name VARCHAR(120) NULL,
  root_cause TEXT NULL,
  action_notes TEXT NULL,
  telegram_sent TINYINT(1) NOT NULL DEFAULT 0,
  reported_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at DATETIME NULL,
  INDEX idx_cut_date (reported_at),
  INDEX idx_cut_status (status),
  CONSTRAINT fk_cut_route FOREIGN KEY (route_id) REFERENCES backbone_routes(id) ON DELETE SET NULL,
  CONSTRAINT fk_cut_origin FOREIGN KEY (origin_node_id) REFERENCES network_nodes(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cut_segment FOREIGN KEY (cut_segment_id) REFERENCES cable_segments(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS telegram_settings (
  id TINYINT UNSIGNED PRIMARY KEY DEFAULT 1,
  bot_token_enc VARCHAR(255) NULL,
  chat_id VARCHAR(64) NULL,
  auto_alert_cut TINYINT(1) NOT NULL DEFAULT 1,
  auto_alert_resolve TINYINT(1) NOT NULL DEFAULT 1,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS import_logs (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  filename VARCHAR(180) NOT NULL,
  file_type ENUM('kml', 'kmz') NOT NULL,
  nodes_created INT UNSIGNED NOT NULL DEFAULT 0,
  segments_created INT UNSIGNED NOT NULL DEFAULT 0,
  imported_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS core_splices (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  node_id INT UNSIGNED NOT NULL,
  segment_a_id INT UNSIGNED NOT NULL,
  core_a_number SMALLINT UNSIGNED NOT NULL,
  segment_b_id INT UNSIGNED NOT NULL,
  core_b_number SMALLINT UNSIGNED NOT NULL,
  tray_number TINYINT UNSIGNED NOT NULL DEFAULT 1,
  status ENUM('spliced', 'passthrough', 'drop', 'cut', 'spare') NOT NULL DEFAULT 'spliced',
  loss_db DECIMAL(6, 2) NULL,
  notes VARCHAR(255) NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_splice_node (node_id),
  INDEX idx_splice_seg_a (segment_a_id, core_a_number),
  INDEX idx_splice_seg_b (segment_b_id, core_b_number),
  CONSTRAINT fk_splice_node FOREIGN KEY (node_id) REFERENCES network_nodes(id) ON DELETE CASCADE,
  CONSTRAINT fk_splice_seg_a FOREIGN KEY (segment_a_id) REFERENCES cable_segments(id) ON DELETE CASCADE,
  CONSTRAINT fk_splice_seg_b FOREIGN KEY (segment_b_id) REFERENCES cable_segments(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS dc_otbs (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  node_id INT UNSIGNED NOT NULL,
  otb_code VARCHAR(40) NOT NULL,
  name VARCHAR(120) NOT NULL,
  rack_location VARCHAR(80) NULL,
  port_capacity SMALLINT UNSIGNED NOT NULL DEFAULT 24,
  linked_segment_id INT UNSIGNED NULL,
  notes VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_node_otb_code (node_id, otb_code),
  INDEX idx_otb_node (node_id),
  INDEX idx_otb_segment (linked_segment_id),
  CONSTRAINT fk_otb_node FOREIGN KEY (node_id) REFERENCES network_nodes(id) ON DELETE CASCADE,
  CONSTRAINT fk_otb_segment FOREIGN KEY (linked_segment_id) REFERENCES cable_segments(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE OR REPLACE VIEW v_route_total_length AS
SELECT
  r.id AS route_id,
  r.route_code,
  r.name AS route_name,
  COUNT(rs.segment_id) AS segment_count,
  ROUND(SUM(s.total_length_km), 4) AS total_chain_km
FROM backbone_routes r
JOIN route_segments rs ON rs.route_id = r.id
JOIN cable_segments s ON s.id = rs.segment_id
GROUP BY r.id, r.route_code, r.name;

CREATE OR REPLACE VIEW v_core_availability AS
SELECT
  s.id AS segment_id,
  s.segment_code,
  s.name AS segment_name,
  s.cable_capacity,
  SUM(CASE WHEN c.status = 'active' THEN 1 ELSE 0 END) AS active_cores,
  SUM(CASE WHEN c.status = 'spare' THEN 1 ELSE 0 END) AS spare_cores,
  SUM(CASE WHEN c.status = 'reserved' THEN 1 ELSE 0 END) AS reserved_cores,
  SUM(CASE WHEN c.status IN ('cut', 'damaged') THEN 1 ELSE 0 END) AS fault_cores
FROM cable_segments s
LEFT JOIN fiber_cores c ON c.segment_id = s.id
GROUP BY s.id, s.segment_code, s.name, s.cable_capacity;
