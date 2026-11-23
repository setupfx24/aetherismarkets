"use client";

import * as React from "react";
import type { TenantBrand } from "./brand-vars";

const BrandContext = React.createContext<TenantBrand | null>(null);

/** Provides the broker brand of the current host (null or SwissCresta → the stock SwissCresta look). */
export function BrandProvider({ brand, children }: { brand: TenantBrand | null; children: React.ReactNode }) {
  return <BrandContext.Provider value={brand}>{children}</BrandContext.Provider>;
}

/** The broker brand, or null when the app runs as SwissCresta. */
export function useBrand(): TenantBrand | null {
  const b = React.useContext(BrandContext);
  return b && !b.default ? b : null;
}

/** The broker's name as text (`SwissCresta` by default). */
export function BrandName({ fallback = "SwissCresta" }: { fallback?: string }) {
  const b = useBrand();
  return <>{b?.name ?? fallback}</>;
}
