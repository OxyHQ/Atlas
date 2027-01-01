import {
  QueryClient,
  defaultShouldDehydrateMutation,
  defaultShouldDehydrateQuery,
  type MutationKey,
} from '@tanstack/react-query';
import type { OxyServices } from '@oxy.so/core';
import { ATLAS_OWN_REVIEW_ROOT, ATLAS_REVIEW_MUTATION_KEYS } from './reviewKeys';

export function isReviewMutation(key: MutationKey | undefined) {
  return Object.values(ATLAS_REVIEW_MUTATION_KEYS).some(([root]) => key?.[0] === root);
}

/** The catalogue can be shared. Review drafts and the reader's own review cannot. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { networkMode: 'offlineFirst', staleTime: 60_000, retry: 2 },
    mutations: { networkMode: 'offlineFirst' },
    dehydrate: {
      shouldDehydrateQuery: (query) =>
        query.queryKey[0] !== ATLAS_OWN_REVIEW_ROOT && defaultShouldDehydrateQuery(query),
      shouldDehydrateMutation: (mutation) =>
        !isReviewMutation(mutation.options.mutationKey) && defaultShouldDehydrateMutation(mutation),
    },
  },
});

interface ReviewSession {
  http: Pick<OxyServices['http'], 'getSessionEpoch' | 'addTokenChangeListener'>;
  session: Pick<OxyServices['session'], 'userId'>;
}

/** Clear on a subject or session change, including logout. Same-session refreshes are harmless. */
export function observeReviewOwner(client: QueryClient, { http, session }: ReviewSession) {
  let epoch = http.getSessionEpoch();
  let subject = session.userId;
  function discardReviews() {
    client.removeQueries({ queryKey: [ATLAS_OWN_REVIEW_ROOT] });
    const mutations = client.getMutationCache();
    for (const mutation of mutations.getAll()) {
      if (isReviewMutation(mutation.options.mutationKey)) mutations.remove(mutation);
    }
  }
  const unsubscribe = http.addTokenChangeListener(() => {
    const nextEpoch = http.getSessionEpoch();
    const nextSubject = session.userId;
    if (nextEpoch === epoch && nextSubject === subject) return;
    epoch = nextEpoch;
    subject = nextSubject;
    discardReviews();
  });
  return () => {
    unsubscribe();
    discardReviews();
  };
}
