declare module "qrcode-terminal" {
  export interface QrCodeOptions {
    small?: boolean;
  }
  export interface QrCodeTerminal {
    generate(
      input: string,
      opts?: QrCodeOptions,
      cb?: (qrcode: string) => void
    ): void;
  }
  const qrcode: QrCodeTerminal;
  export function generate(
    input: string,
    opts?: QrCodeOptions,
    cb?: (qrcode: string) => void
  ): void;
  export default qrcode;
}
