declare module "qrcode-terminal" {
  export interface QrCodeOptions {
    small?: boolean;
  }
  export function generate(
    input: string,
    opts?: QrCodeOptions,
    cb?: (qrcode: string) => void
  ): void;
}
