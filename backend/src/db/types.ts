export interface TimeEntry {
  id: number;
  description: string | null;
  started_at: string;
  stopped_at: string | null;
  deleted_at: string | null;
  created_at: string;
}

export interface TimerEntry extends TimeEntry {
  duration_seconds: number | null;
}

export interface TimerListParams {
  limit: number;
  offset: number;
  status: string;
  from_date?: string;
  to_date?: string;
}

export interface TimerListResponse {
  entries: TimerEntry[];
  total: number;
  limit: number;
  offset: number;
}
