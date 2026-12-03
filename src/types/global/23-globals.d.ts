export {};

declare global {
interface WindowLopsterPart18 {
captureFullScreenshot: () => Promise<{        ok: boolean;
        error?: string;
        width?: number;
        height?: number;
        displays?: number;
        watermark?: boolean;
      }>;
}
}
