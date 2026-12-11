export type HealthStatus = "Normal" | "Watch" | "Fever" | "Learning" | "No data";
export type DeviceStatus = "Connected" | "Disconnected" | "No data received" | "Stale data";
export type AlertStatus = "active" | "acknowledged" | "resolved";
export type AssistantLang = "en" | "hi" | "kn" | "ta" | "es" | "fr";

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
  demo_mode?: boolean;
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

export interface NotificationLogRecord {
  id: number;
  alert_id: number | null;
  user_id: number | null;
  child_id: string;
  platform: string | null;
  status: string;
  provider_message_id?: string | null;
  detail?: string | null;
  created_at: string;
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

export interface SimulationStatus {
  simulated: boolean;
  data_source: string;
  running: boolean;
  paused: boolean;
  speed: number;
  tick_interval_seconds: number;
  cursor: number;
  total_replay_slots: number;
  current_sim_slot: string | null;
  ticks_processed: number;
  alerts_generated: number;
  last_tick_at: string | null;
  mode: string;
  cohort_size: number;
}

export interface PredictionHorizon {
  horizon_hours: number;
  supported: boolean;
  estimated_risk: number;
  risk_percent: number;
  risk_category: string;
  predicted_temp_c: number;
  predicted_range_c: [number, number];
  uncertainty_c: number;
  confidence: string;
}

export interface ChildPrediction {
  child_id: string;
  display_name: string;
  status: string;
  reason?: string;
  experimental?: boolean;
  current_temperature_c: number | null;
  expected_baseline_c?: number;
  current_trend: string;
  threshold_state: string;
  estimated_risk: number | null;
  risk_percent?: number;
  risk_category: string;
  horizon_hours: number;
  predicted_range_c?: [number, number];
  uncertainty_c?: number;
  confidence: string;
  horizons: Record<string, PredictionHorizon>;
  trajectory: Array<{
    hours_ahead: number;
    timestamp: string;
    expected_baseline_c: number;
    predicted_temp_c: number;
    lower_c: number;
    upper_c: number;
  }>;
  contributing_factors: Array<{
    feature: string;
    label: string;
    value: number;
    impact: number;
    direction: string;
  }>;
  historical_episodes: {
    count: number;
    avg_duration_hours: number;
    max_peak_temp_c: number | null;
  };
  last_updated: string | null;
  limitations: string;
}

export interface CohortPredictionsResponse {
  experimental: boolean;
  horizon_hours: number;
  highest_risk_child: ChildPrediction | null;
  children: ChildPrediction[];
  validation: {
    available: boolean;
    scheme: string;
    horizons: Record<string, {
      train_samples: number;
      eval_samples: number;
      auroc: number | null;
      brier_score: number;
      trajectory_rmse_c: number;
    }>;
    limitations: string;
  };
}

export interface AssistantResponse {
  answer: string;
  speech_text: string;
  language: AssistantLang;
  bcp47: string;
  intent: string;
  child_id: string | null;
  suggested_navigation: {
    tab?: string;
    mobile_screen?: string;
    child_id?: string | null;
  };
  data_snapshot: Record<string, unknown>;
  simulated_data: boolean;
  timestamp: string;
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
  fever_risk?: number | null;
  risk_percent?: number | null;
  risk_category?: string;
  forecast_horizon_hours?: number;
  prediction_summary?: string;
}

export interface WidgetSummaryPayload {
  generated_at: string;
  simulation_active?: boolean;
  overall_status?: string;
  total_children?: number;
  total_active_alerts?: number;
  highest_temp_child?: WidgetChildSnapshot | null;
  highest_risk_child?: WidgetChildSnapshot | null;
  children: WidgetChildSnapshot[];
}

export interface NotificationSettingsRecord {
  auto_notifications_enabled: boolean;
  cooldown_minutes: number;
  cooldown_source: "default" | "override";
  push_enabled: boolean;
  push_error: string | null;
  simulation_running: boolean;
  simulation_paused: boolean;
}

export interface DemoNotificationResponse {
  sent: boolean;
  sent_count: number;
  total_tokens: number;
  reason: string;
  deliveries: Array<{
    platform: string | null;
    token_hint: string;
    sent: boolean;
    message_id?: string | null;
    error?: string | null;
  }>;
}
