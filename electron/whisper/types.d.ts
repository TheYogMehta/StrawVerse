export type SidecarState =
  | "not_installed"
  | "installing"
  | "stopped"
  | "starting"
  | "ready"
  | "error";

export type SubGenPhase =
  | "idle"
  | "queued_provider"
  | "waiting_media"
  | "transcribing"
  | "done"
  | "fallback_used"
  | "failed";

export type SubGenModel = "large-v3-turbo" | "large-v3" | "distil-large-v3";

export interface SubGenProgress {
  phase: SubGenPhase;
  pct: number;
  jobId: string | null;
  model: SubGenModel;
  task: "transcribe" | "translate";
  stage: "loading_model" | "transcribing" | null;
  message: string | null;
}

export interface DownloadItem {
  epid: string;
  title: string;
  epNum: string | number;
  season: number | null;
  type: "Anime" | "Movies";
  downloadState: "downloading" | "completed";
  downloadPct: number;
  subGen: SubGenProgress;
}

export type SidecarDevice = "cuda" | "mlx" | "cpu";
export type GpuBackend = "cuda" | "mlx";

export interface SidecarGpuInfo {
  name: string;
  vramTotalMb: number | null;
  backend?: GpuBackend;
}

export interface SidecarEnvironment {
  platform: string;
  supported: boolean;
  gpu: SidecarGpuInfo | null;
  python: string | null;
  pip: string | null;
  uv: string | null;
}

export interface SidecarStatus {
  state: SidecarState;
  installed: boolean;
  error: string | null;
  device: SidecarDevice;
  environment: SidecarEnvironment | null;
  config: { model: SubGenModel; autoTranslateToEn: boolean };
  resources: {
    cpuPct: number | null;
    gpu: {
      name: string;
      vramTotalMb: number | null;
      vramUsedMb: number | null;
      utilizationPct: number | null;
      backend?: GpuBackend;
    } | null;
  } | null;
  activeJobId: string | null;
  queueDepth: number;
  /** Changes when a new job needs the first-run warning; null when none does. */
  warningRequest: number | null;
  items: DownloadItem[];
}

export interface LogEntry {
  id: number;
  source: "setup" | "server";
  line: string;
}

export interface SubgenAPI {
  getStatus(): Promise<SidecarStatus>;
  getLogs(): Promise<LogEntry[]>;
  install(options?: { repair?: boolean }): Promise<SidecarStatus>;
  start(): Promise<SidecarStatus>;
  stop(): Promise<SidecarStatus>;
  setConfig(config: {
    model?: SubGenModel;
    autoTranslateToEn?: boolean;
  }): Promise<SidecarStatus>;
  cancelJob(jobId: string): Promise<boolean>;
  acknowledgeWarning(): Promise<SidecarStatus>;
  onStatus(callback: (status: SidecarStatus) => void): () => void;
  onLog(callback: (entry: LogEntry) => void): () => void;
}

export interface DownloadsAPI {
  onUpdate(callback: (item: DownloadItem) => void): () => void;
}

declare global {
  interface Window {
    subgenAPI?: SubgenAPI;
    downloadsAPI?: DownloadsAPI;
  }
}
