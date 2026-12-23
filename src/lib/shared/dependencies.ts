/**
 * The keys that load functions declare with depends(), for invalidate() to reload their data
 * after a write.
 */

/** The wines, bottles and storage, and the counts and lists drawn from them. */
export const CELLAR = 'app:cellar';

/**
 * The wishlist alone: the wishes, their count and the wines on the list. After a write to a wish
 * that leaves the wines and bottles as they are; the loads that show wishes declare both keys, as
 * a wine deleted takes its wish with it.
 */
export const WISHLIST = 'app:wishlist';

/** The label presets of the barcode page. */
export const LABEL_PRESETS = 'app:label-presets';

/** The settings of Admin › Settings (session timeout, barcode settings, MCP tokens). */
export const ADMIN_SETTINGS = 'app:admin-settings';

/** The backup files and auto-backup settings of Admin › Backups. */
export const ADMIN_BACKUPS = 'app:admin-backups';

/** The uploaded images of Admin › Images. */
export const ADMIN_IMAGES = 'app:admin-images';

/** The tables of Admin › Data (wines, bottles and reference entities). */
export const ADMIN_DATA = 'app:admin-data';
