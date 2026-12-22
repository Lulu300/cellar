/**
 * The largest image file that the app stores, from the wine form or the admin page: the routes
 * refuse more, the wine form says so first.
 */
export const MAX_WINE_IMAGE_BYTES = 20 * 1024 * 1024;

/**
 * The URL of the small copy of the image at `url`, for every place that shows it smaller than it
 * is. Another URL, such as that of a photo just chosen, is returned as it is.
 */
export const thumbnailUrl = (url: string) => url.replace(/^\/uploads\/wines\//, '/uploads/thumbs/');
