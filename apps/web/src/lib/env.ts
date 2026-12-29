interface EnvVars {
  BELONG_BACKEND_URL: string;
  BELONG_GOOGLE_CLIENT_ID?: string;
  BELONG_GITHUB_CLIENT_ID?: string;
}

declare global {
  interface Window {
    __ENV__?: Partial<EnvVars>;
  }
}

const runtime = globalThis.window?.__ENV__;

export const env: EnvVars = {
  BELONG_BACKEND_URL: runtime?.BELONG_BACKEND_URL ?? 'http://localhost:5090',
  BELONG_GOOGLE_CLIENT_ID: runtime?.BELONG_GOOGLE_CLIENT_ID ?? '',
  BELONG_GITHUB_CLIENT_ID: runtime?.BELONG_GITHUB_CLIENT_ID ?? '',
};
