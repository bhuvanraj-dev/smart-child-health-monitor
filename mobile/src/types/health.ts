export type HealthStatus = "Normal" | "Watch" | "Fever" | "Learning" | "No data";
export type DeviceStatus = "Connected" | "Disconnected" | "No data received" | "Stale data";
export type AlertStatus = "active" | "acknowledged" | "resolved";

export interface UserProfile {
  id: number;
  email: string;
  full_name: string;
  role: "parent" | "admin";
  created_at: string;
}

export interface AuthResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  user: UserProfile;
  child_ids: string[];
}

export interface ReadingEvaluation {
  id?: number;
  child_id: string;
  timestamp: string;
  temperature_c: number;
  source: string;
  note?: string | null;
  expected_temp: number | null;
  z: number | null;
  fixed_state: string;
  personalized_state: HealthStatus;
  personalized_limit: number | null;
}

export interface DeviceRecord {
  device_id: string;
  child_id: string | null;
  label: string;
  device_type: string;
  status: DeviceStatus;
  is_online: boolean;
  is_current: boolean;
  is_stale: boolean;
  last_seen_at: string | null;
  last_valid_timestamp: string | null;
  last_valid_temperature_c: number | null;
  sensor_error?: string | null;
}

export interface AlertRecord {
  id: number;
  child_id: string;
  child_name?: string | null;
  level: "Watch" | "Fever";
  temperature: number;
  message: string;
  timestamp: string;
  status: AlertStatus;
  category?: string;
  data_source?: string;
  acknowledged_at?: string | null;
  resolved_at?: string | null;
}

export interface ChildSummary {
  child_id: string;
  display_name: string;
  age_months: number | null;
  notes: string | null;
  avatar_color: string;
  baseline_status: "ready" | "learning";
  baseline_model: {
    a: number;
    b: number;
    c: number;
    d: number;
    residual_sd: number;
  } | null;
  baseline_progress: {
    readings: number;
    required_readings: number;
    distinct_days: number;
    required_days: number;
    ready: boolean;
  };
  health_status: HealthStatus;
  fixed_status: string;
  trend: "rising" | "falling" | "steady";
  is_stale: boolean;
  current_reading: ReadingEvaluation | null;
  last_valid_reading: ReadingEvaluation | null;
  last_valid_timestamp: string | null;
  data_source: string;
  readings_count: number;
  device: DeviceRecord | null;
  device_status: DeviceStatus;
  active_alerts_count: number;
  recent_alerts: AlertRecord[];
}

export interface ChildDetail extends ChildSummary {
  readings: ReadingEvaluation[];
  alerts: AlertRecord[];
  devices: DeviceRecord[];
}

export interface AnalyticsResponse {
  child_id: string;
  period: "daily" | "weekly" | "monthly";
  total_readings: number;
  total_alerts: number;
  trends: Array<{
    bucket: string;
    avg_temp: number | null;
    min_temp: number | null;
    max_temp: number | null;
    reading_count: number;
    alert_count: number;
  }>;
  status_distribution: Record<string, number>;
  data_sources: string[];
}

export interface WidgetChildSnapshot {
  child_id: string;
  display_name: string;
  avatar_color: string;
  temperature_c: number | null;
  is_current: boolean;
  is_stale: boolean;
  is_offline: boolean;
  health_status: HealthStatus;
  trend: "rising" | "falling" | "steady";
  device_status: DeviceStatus;
  last_updated: string | null;
  data_source: string;
  active_alerts_count: number;
}
