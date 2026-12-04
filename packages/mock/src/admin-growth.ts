/**
 * Back Office "growth" mock data (Marketing, Support, Content, Analytics).
 * Import via `@aetherismarkets/mock/admin-growth` (or a sub-file, e.g. `@aetherismarkets/mock/admin-growth-marketing`).
 * Every export is module-prefixed (MKT_, SUP_, CNT_, ANL_) so the barrel never collides.
 */
export * from "./admin-growth-marketing";
export * from "./admin-growth-support";
export * from "./admin-growth-content";
export * from "./admin-growth-analytics";
