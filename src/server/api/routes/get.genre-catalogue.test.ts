import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleGet } from './get';
import { clearGenreCatalogueCache } from '../../services/genre-catalogue';
import type { RoTunnelClient } from '../../providers/rotunnel/index';

const sorts = [
  { id: 'trending', name: 'Top Trending', description: '' },
  { id: 'popular', name: 'Most Popular', description: '' },
];

describe('genre catalogue routes', () => {
  beforeEach(() => clearGenreCatalogueCache());

  it('returns genre counts from the merged native feeds', async () => {
    const client = {
      getSorts: vi.fn().mockResolvedValue(sorts),
      getDetails: vi.fn().mockResolvedValue(new Map()),
      getSortContent: vi.fn(async (sortId: string) => [
        {
          universeId: sortId === 'trending' ? '101' : '102',
          nativePosition: 1,
          sourceSortId: sortId,
          raw: {
            name: sortId === 'trending' ? 'Psychological Horror Escape' : 'Racing Simulator',
            description:
              sortId === 'trending'
                ? 'Survive a psychological horror experience.'
                : 'Race on a track against other drivers.',
          },
        },
      ]),
    } as unknown as RoTunnelClient;

    const response = await handleGet(client, new URL('http://localhost/api/genres'));
    const body = (await response.json()) as { data: Record<string, number> };

    expect(response.status).toBe(200);
    expect(body.data).toMatchObject({ All: 2, Horror: 1, Racing: 1 });
  });

  it('serves a paginated genre catalogue and limits vote/icon enrichment to the requested page', async () => {
    const client = {
      getSorts: vi.fn().mockResolvedValue(sorts),
      getSortContent: vi.fn(async (sortId: string) => [
        {
          universeId: sortId === 'trending' ? '201' : '202',
          nativePosition: 1,
          sourceSortId: sortId,
          raw: { name: 'Psychological Horror Escape', description: 'Survive a horror game.' },
        },
      ]),
      getDetails: vi.fn().mockResolvedValue(new Map()),
      getVotes: vi.fn().mockResolvedValue(new Map()),
      getIcons: vi.fn().mockResolvedValue(new Map()),
    } as unknown as RoTunnelClient;

    const response = await handleGet(
      client,
      new URL('http://localhost/api/experiences?genre=Horror&limit=1&offset=1'),
    );
    const body = (await response.json()) as {
      data: Array<{ id: string }>;
      total: number;
      hasMore: boolean;
      rankedData: Array<{ score: number; position: number; explanation: { finalScore: number } }>;
    };

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('s-maxage=86400');
    expect(body.total).toBe(2);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]?.id).toBe('202');
    expect(body.rankedData).toHaveLength(1);
    expect(body.rankedData[0]?.score).toBeGreaterThanOrEqual(0);
    expect(body.rankedData[0]?.explanation.finalScore).toBe(body.rankedData[0]?.score);
    expect(body.hasMore).toBe(false);
    expect(client.getDetails).toHaveBeenCalledWith(['202']);
    expect(client.getVotes).toHaveBeenCalledWith(['202']);
    expect(client.getIcons).toHaveBeenCalledWith(['202']);
  });
  it('serves the complete all-genres catalogue through the All filter', async () => {
    const client = {
      getSorts: vi.fn().mockResolvedValue(sorts),
      getDetails: vi.fn().mockResolvedValue(new Map()),
      getVotes: vi.fn().mockResolvedValue(new Map()),
      getIcons: vi.fn().mockResolvedValue(new Map()),
      getSortContent: vi.fn(async (sortId: string) => [
        {
          universeId: sortId === 'trending' ? '301' : '302',
          nativePosition: 1,
          sourceSortId: sortId,
          raw: {
            name: sortId === 'trending' ? 'Psychological Horror Escape' : 'Racing Simulator',
            description:
              sortId === 'trending'
                ? 'Survive a psychological horror experience.'
                : 'Race on a track against other drivers.',
          },
        },
      ]),
    } as unknown as RoTunnelClient;

    const response = await handleGet(
      client,
      new URL('http://localhost/api/experiences?genre=All&limit=24&offset=0'),
    );
    const body = (await response.json()) as {
      data: Array<{ id: string }>;
      total: number;
      hasMore: boolean;
      rankedData: Array<{ score: number; position: number; explanation: { finalScore: number } }>;
    };

    expect(response.status).toBe(200);
    expect(body.total).toBe(2);
    expect(body.data.map(({ id }) => id)).toEqual(['301', '302']);
    expect(body.rankedData).toHaveLength(2);
    expect(body.rankedData.every((item) => item.score === item.explanation.finalScore)).toBe(true);
    expect(body.rankedData.map((item) => item.position)).toEqual([1, 2]);
    expect(body.hasMore).toBe(false);
  });

  it('ranks the complete All catalogue for the selected persona before slicing pages', async () => {
    const candidates = [
      {
        universeId: '401',
        nativePosition: 1,
        sourceSortId: 'trending',
        raw: {
          name: 'Co-op Survival',
          description: 'Work together with friends, gather resources and craft shelter.',
        },
      },
      {
        universeId: '402',
        nativePosition: 2,
        sourceSortId: 'trending',
        raw: {
          name: 'Escape the Haunted School',
          description: 'Survive the night while avoiding the monster.',
        },
      },
      {
        universeId: '403',
        nativePosition: 3,
        sourceSortId: 'trending',
        raw: {
          name: 'Kart Racing',
          description: 'Race other drivers, set lap times and reach the finish line.',
        },
      },
    ];
    const client = {
      getSorts: vi.fn().mockResolvedValue(sorts),
      getDetails: vi.fn().mockResolvedValue(new Map()),
      getVotes: vi.fn().mockResolvedValue(new Map()),
      getIcons: vi.fn().mockResolvedValue(new Map()),
      getSortContent: vi.fn().mockResolvedValue(candidates),
    } as unknown as RoTunnelClient;
    const signals = encodeURIComponent(
      JSON.stringify([
        { id: 'affinity', enabled: true, weight: 100 },
        { id: 'quality', enabled: false, weight: 0 },
        { id: 'relevance', enabled: false, weight: 0 },
        { id: 'freshness', enabled: false, weight: 0 },
        { id: 'popularity', enabled: false, weight: 0 },
        { id: 'diversity', enabled: false, weight: 0 },
      ]),
    );
    const request = (offset: number) =>
      handleGet(
        client,
        new URL(
          `http://localhost/api/experiences?genre=All&persona=party-player&limit=1&offset=${offset}&signals=${signals}`,
        ),
      );

    const [firstResponse, secondResponse, thirdResponse] = await Promise.all([
      request(0),
      request(1),
      request(2),
    ]);
    const first = (await firstResponse.json()) as {
      data: Array<{ id: string; genre: string }>;
      rankedData: Array<{ position: number }>;
      total: number;
      hasMore: boolean;
    };
    const second = (await secondResponse.json()) as typeof first;
    const third = (await thirdResponse.json()) as typeof first;

    expect(first.total).toBe(3);
    expect(first.data[0]?.genre).toBe('Co-op');
    expect(second.data[0]?.genre).toBe('Racing');
    expect(third.data[0]?.genre).toBe('Horror');
    expect(first.rankedData[0]?.position).toBe(1);
    expect(second.rankedData[0]?.position).toBe(2);
    expect(third.rankedData[0]?.position).toBe(3);
    expect(first.hasMore).toBe(true);
    expect(second.hasMore).toBe(true);
    expect(third.hasMore).toBe(false);
  });
});
