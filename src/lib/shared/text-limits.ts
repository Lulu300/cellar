/** The most characters of a name, and of a producer. */
export const NAME_MAX_LENGTH = 500;

/**
 * The most characters of a note or a description: a size for people to write, not only a guard
 * against abuse (DATA-10). The forms say it and stop there; the API refuses more. Migration 0011
 * cut the longer texts that earlier versions stored, and the imports cut those of older files.
 */
export const LONG_TEXT_MAX_LENGTH = 5_000;
