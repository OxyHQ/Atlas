/** Private review entries in the Atlas query cache. */
export const ATLAS_OWN_REVIEW_ROOT = 'store-own-review';
export const ATLAS_REVIEW_MUTATION_KEYS = {
  write: ['store-write-review'],
  delete: ['store-delete-review'],
} as const;
