/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Storage signer URL from the AWS stack (aws/storage/template.yaml). Empty = use Firebase Storage. */
  readonly VITE_AWS_STORAGE_URL?: string;
  /** Launch start date YYYY-MM-DD for the 0% commission window (see lib/commission.ts). Must match the payments LAUNCH_START_DATE parameter. */
  readonly VITE_LAUNCH_START_DATE?: string;
}
