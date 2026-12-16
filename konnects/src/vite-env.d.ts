/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Storage signer URL from the AWS stack (aws/storage/template.yaml). Empty = use Firebase Storage. */
  readonly VITE_AWS_STORAGE_URL?: string;
}
