// biome-ignore-all lint/style/noNonNullAssertion: Hydration is expected to restore one mutation.
import { afterEach, expect, test } from 'bun:test';
import { OxyServices } from '@oxy.so/core';
import { QueryClient, dehydrate, hydrate, onlineManager } from '@tanstack/react-query';
import {
  isReviewMutation,
  observeReviewOwner,
  queryClient,
} from '../packages/frontend/lib/queryClient';
import { ATLAS_REVIEW_MUTATION_KEYS } from '../packages/frontend/lib/reviewKeys';

function token(claims: Record<string, unknown>): string {
  return `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.fixture`;
}

const clients: QueryClient[] = [];
afterEach(() => {
  onlineManager.setOnline(true);
  for (const client of clients.splice(0)) client.clear();
});

test('offline-first without a retry fails the first offline attempt instead of queueing it', async () => {
  onlineManager.setOnline(false);
  const client = new QueryClient({ defaultOptions: queryClient.getDefaultOptions() });
  clients.push(client);
  const mutation = client.getMutationCache().build(client, {
    mutationKey: ['store-write-review'],
    mutationFn: async () => {
      throw new Error('offline');
    },
  });
  await expect(mutation.execute({ rating: 4 })).rejects.toThrow('offline');
  expect(mutation.state.status).toBe('error');
  expect(mutation.state.isPaused).toBe(false);
});

function pausedReview(key: string[] = ['store-write-review']) {
  const client = new QueryClient({ defaultOptions: queryClient.getDefaultOptions() });
  clients.push(client);
  const mutation = client.getMutationCache().build(client, {
    mutationKey: key,
    mutationFn: async () => undefined,
  });
  mutation.state = {
    ...mutation.state,
    status: 'pending',
    isPaused: true,
    variables: { rating: 4, body: 'private pending review' },
  };
  return { client, mutation };
}

test('write and delete are account-owned, including legacy keys', () => {
  expect(isReviewMutation(ATLAS_REVIEW_MUTATION_KEYS.write)).toBe(true);
  expect(isReviewMutation(ATLAS_REVIEW_MUTATION_KEYS.delete)).toBe(true);
  expect(isReviewMutation(['store-write-review', 'app', 'alice'])).toBe(true);
  expect(isReviewMutation(['another-key'])).toBe(false);
});

const own = ['store-own-review', 'gemies', 'alice'];
const catalogue = ['store', 'apps'];

for (const transition of ['switch', 'logout', 'new session', 'unmount']) {
  test(`private and paused reviews are cleared on ${transition}`, () => {
    const { client, mutation } = pausedReview();
    const oxy = new OxyServices({ baseURL: 'https://api.test' });
    oxy.session.setAccessToken(token({ userId: 'alice', sessionId: 'session-a' }));
    const unsubscribe = observeReviewOwner(client, oxy);
    try {
      client.setQueryData(own, { body: 'private text' });
      client.setQueryData(catalogue, ['gemies']);
      const deletion = client.getMutationCache().build(client, {
        mutationKey: ATLAS_REVIEW_MUTATION_KEYS.delete,
      });
      const unrelated = client.getMutationCache().build(client, { mutationKey: ['other'] });
      oxy.session.setAccessToken(
        token({ userId: 'alice', sessionId: 'session-a', exp: 2000000000 }),
      );
      expect(client.getQueryData(own)).toEqual({ body: 'private text' });
      expect(client.getMutationCache().getAll()).toContain(mutation);
      if (transition === 'switch') {
        oxy.session.setAccessToken(token({ userId: 'bob', sessionId: 'session-b' }));
      } else if (transition === 'new session') {
        oxy.session.setAccessToken(token({ userId: 'alice', sessionId: 'session-c' }));
      } else if (transition === 'logout') {
        oxy.session.clear();
      } else {
        unsubscribe();
      }
      expect(client.getQueryData(own)).toBeUndefined();
      expect(client.getQueryData(catalogue)).toEqual(['gemies']);
      expect(client.getMutationCache().getAll()).not.toContain(mutation);
      expect(client.getMutationCache().getAll()).not.toContain(deletion);
      expect(client.getMutationCache().getAll()).toContain(unrelated);
      if (transition === 'unmount') {
        client.setQueryData(own, { body: 'next mount' });
        oxy.session.clear();
        expect(client.getQueryData(own)).toEqual({ body: 'next mount' });
      }
    } finally {
      if (transition !== 'unmount') unsubscribe();
      oxy.dispose();
    }
  });
}

test('a shared snapshot excludes paused writes, deletes and the private review', () => {
  const { client, mutation } = pausedReview();
  const state = client.getMutationCache();
  const deletion = state.build(client, { mutationKey: ATLAS_REVIEW_MUTATION_KEYS.delete });
  deletion.state = { ...mutation.state, variables: { body: 'private removal' } };
  const unrelated = state.build(client, { mutationKey: ['other'] });
  unrelated.state = { ...mutation.state, variables: { text: 'unrelated value' } };
  client.setQueryData(own, { body: 'private saved review' });
  client.setQueryData(catalogue, ['gemies']);
  const snapshot = JSON.stringify(dehydrate(client));
  expect(snapshot).not.toContain('private');
  expect(snapshot).toContain('gemies');
  expect(snapshot).toContain('unrelated value');
});

test('a shared snapshot excludes a successfully submitted review', async () => {
  const client = new QueryClient({ defaultOptions: queryClient.getDefaultOptions() });
  clients.push(client);
  const mutation = client.getMutationCache().build(client, {
    mutationKey: ATLAS_REVIEW_MUTATION_KEYS.write,
    mutationFn: async () => ({ id: 'review' }),
  });
  await mutation.execute({ rating: 4, body: 'submitted review text' });
  expect(JSON.stringify(dehydrate(client))).not.toContain('submitted review text');
});

test('a restored paused review has no unguarded default replay function', async () => {
  const { client: seed } = pausedReview();
  const client = new QueryClient();
  clients.push(client);
  hydrate(client, dehydrate(seed, { shouldDehydrateMutation: () => true }));
  const restored = client.getMutationCache().getAll()[0];
  await expect(restored!.continue()).rejects.toThrow('No mutationFn found');
});

test('legacy mutations cannot replay or enter a new shared snapshot', async () => {
  const { client: seed } = pausedReview(['store-write-review', 'legacy-app', 'alice']);
  const legacy = dehydrate(seed, { shouldDehydrateMutation: () => true });
  const client = new QueryClient({ defaultOptions: queryClient.getDefaultOptions() });
  clients.push(client);
  hydrate(client, legacy);
  const restored = client.getMutationCache().getAll()[0];
  expect(restored?.options.mutationFn).toBeUndefined();
  expect(JSON.stringify(dehydrate(client))).not.toContain('private pending review');
  expect(JSON.stringify(legacy)).toContain('private pending review');
  await expect(restored!.continue()).rejects.toThrow('No mutationFn found');
});
