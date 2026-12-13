/**
 * Largest uncompressed total that extractZip accepts: a backup is mostly already-compressed images
 * plus a database of a few MB, so this lets backups up to about 2 GB through while stopping a zip
 * bomb before it fills the disk.
 */
export const MAX_ZIP_UNCOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024;
