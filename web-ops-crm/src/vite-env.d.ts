/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_OPS_API_KEY?: string;
  readonly VITE_CAB_API_KEY?: string;
  readonly VITE_CRM_API_KEY?: string;
  readonly VITE_STATION_MASTER_API_KEY?: string;
  readonly VITE_GUARD_API_KEY?: string;
  readonly VITE_STATION_CODE?: string;
  readonly VITE_TRAIN_NO?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
