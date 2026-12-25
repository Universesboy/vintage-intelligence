declare module 'subset-font' {
  export default function subsetFont(font: Uint8Array, text: string, opts?: { targetFormat?: "woff2" | "woff" | "truetype"; variationAxes?: Record<string, number> }): Promise<Uint8Array>;
}
