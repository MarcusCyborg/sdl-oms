export const PRODUCT_IMAGES: Readonly<Record<string, string>> = {
  LNS217: '/products/LNS217.webp',
  LNS233: '/products/LNS233.webp',
  LNS246: '/products/LNS246.webp',
  LNS247: '/products/LNS247.webp',
  LNS259: '/products/LNS259.webp',
  LNS260: '/products/LNS260.webp',
  LNS264: '/products/LNS264.webp',
  LNS269: '/products/LNS269.webp',
  LNS274: '/products/LNS274.webp',
  LNS_F2003: '/products/LNS_F2003.webp',
  LNS_F2014: '/products/LNS_F2014.webp',
  LNS_F2015: '/products/LNS_F2015.webp',
};

export function getProductImage(sku: string): string | null {
  return PRODUCT_IMAGES[sku] ?? null;
}
