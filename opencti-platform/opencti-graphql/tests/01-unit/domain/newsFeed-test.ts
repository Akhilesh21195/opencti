import { describe, it, expect, vi, beforeEach } from 'vitest';
import { addNewsFeed, cleanOldNewsFeedItems, myNewsFeedsFind, myUnreadNewsFeedsCount } from '../../../src/modules/xtm/hub/news-feed/news-feed-domain';
import { NewsFeedItemType } from '../../../src/modules/xtm/hub/news-feed/news-feed-types';
import type { NewsFeedAddInput } from '../../../src/modules/xtm/hub/news-feed/news-feed-types';

const mockCreateInternalObject = vi.fn();
const mockPageEntitiesConnection = vi.fn();
const mockElCount = vi.fn();
const mockFullEntitiesList = vi.fn();
const mockPatchAttribute = vi.fn();
const mockElPaginate = vi.fn();
const mockDeleteElementById = vi.fn();

vi.mock('../../../src/domain/internalObject', () => ({
  createInternalObject: (...args: unknown[]) => mockCreateInternalObject(...args),
}));

vi.mock('../../../src/database/middleware-loader', () => ({
  pageEntitiesConnection: (...args: unknown[]) => mockPageEntitiesConnection(...args),
  fullEntitiesList: (...args: unknown[]) => mockFullEntitiesList(...args),
}));

vi.mock('../../../src/database/engine', () => ({
  elCount: (...args: unknown[]) => mockElCount(...args),
  elPaginate: (...args: unknown[]) => mockElPaginate(...args),
}));

vi.mock('../../../src/database/middleware', () => ({
  patchAttribute: (...args: unknown[]) => mockPatchAttribute(...args),
  deleteElementById: (...args: unknown[]) => mockDeleteElementById(...args),
}));

vi.mock('../../../src/utils/filtering/filtering-utils', () => ({
  addFilter: vi.fn((filters: unknown, key: string, value: string) => ({
    mode: 'and',
    filters: [{ key, values: [value] }],
    filterGroups: [],
  })),
}));

const mockContext = {} as any;
const mockUser = { id: 'user-1', name: 'Test User' } as any;

const baseInput: NewsFeedAddInput = {
  title: 'Test news feed item',
  news_feed_type: NewsFeedItemType.RESOURCE_CUSTOM_DASHBOARD,
  tags: ['tag1', 'tag2'],
  metadata: [{ key: 'key1', value: 'value1' }],
  creation_date: new Date('2026-01-01T00:00:00.000Z'),
  user_id: 'user-1',
};

describe('News feed', () => {
  describe('addNewsFeed', () => {
    beforeEach(() => {
      mockCreateInternalObject.mockReset();
    });

    it('should call createInternalObject with the correct entity type', async () => {
      mockCreateInternalObject.mockResolvedValue({ id: 'new-id', ...baseInput, is_read: false, tags: ['tag1', 'tag2'] });

      await addNewsFeed(mockContext, mockUser, baseInput);

      expect(mockCreateInternalObject).toHaveBeenCalledWith(
        mockContext,
        mockUser,
        expect.objectContaining({ title: baseInput.title }),
        'NewsFeedItem',
      );
    });

    it('should default is_read to false when not provided', async () => {
      mockCreateInternalObject.mockResolvedValue({});

      await addNewsFeed(mockContext, mockUser, baseInput);

      expect(mockCreateInternalObject).toHaveBeenCalledWith(
        mockContext,
        mockUser,
        expect.objectContaining({ is_read: false }),
        expect.any(String),
      );
    });

    it('should preserve is_read when explicitly provided as true', async () => {
      mockCreateInternalObject.mockResolvedValue({});

      await addNewsFeed(mockContext, mockUser, { ...baseInput, is_read: true });

      expect(mockCreateInternalObject).toHaveBeenCalledWith(
        mockContext,
        mockUser,
        expect.objectContaining({ is_read: true }),
        expect.any(String),
      );
    });

    it('should default tags to an empty array when not provided', async () => {
      mockCreateInternalObject.mockResolvedValue({});
      const inputWithoutTags: NewsFeedAddInput = { ...baseInput, tags: undefined as unknown as string[] };

      await addNewsFeed(mockContext, mockUser, inputWithoutTags);

      expect(mockCreateInternalObject).toHaveBeenCalledWith(
        mockContext,
        mockUser,
        expect.objectContaining({ tags: [] }),
        expect.any(String),
      );
    });

    it('should preserve tags when provided', async () => {
      mockCreateInternalObject.mockResolvedValue({});

      await addNewsFeed(mockContext, mockUser, baseInput);

      expect(mockCreateInternalObject).toHaveBeenCalledWith(
        mockContext,
        mockUser,
        expect.objectContaining({ tags: ['tag1', 'tag2'] }),
        expect.any(String),
      );
    });

    it('should return the result from createInternalObject', async () => {
      const mockResult = { id: 'created-id', title: 'Test news feed item' };
      mockCreateInternalObject.mockResolvedValue(mockResult);

      const result = await addNewsFeed(mockContext, mockUser, baseInput);

      expect(result).toBe(mockResult);
    });
  });

  describe('myNewsFeedsFind', () => {
    beforeEach(() => {
      mockPageEntitiesConnection.mockReset();
    });

    it('should call pageEntitiesConnection with user_id filter added', async () => {
      const opts = { first: 10, filters: null } as any;
      mockPageEntitiesConnection.mockResolvedValue({ edges: [] });

      await myNewsFeedsFind(mockContext, mockUser, opts);

      expect(mockPageEntitiesConnection).toHaveBeenCalledWith(
        mockContext,
        mockUser,
        ['NewsFeedItem'],
        expect.objectContaining({
          filters: expect.objectContaining({
            filters: expect.arrayContaining([
              expect.objectContaining({ key: 'user_id', values: ['user-1'] }),
            ]),
          }),
        }),
      );
    });

    it('should return the paginated connection from pageEntitiesConnection', async () => {
      const mockConnection = { edges: [{ node: { id: 'item-1' } }], pageInfo: {} };
      mockPageEntitiesConnection.mockResolvedValue(mockConnection);

      const result = await myNewsFeedsFind(mockContext, mockUser, { first: 10 } as any);

      expect(result).toBe(mockConnection);
    });
  });

  describe('myUnreadNewsFeedsCount', () => {
    beforeEach(() => {
      mockElCount.mockReset();
    });

    it('should call elCount with user_id and is_read=false filters', async () => {
      mockElCount.mockResolvedValue(5);

      await myUnreadNewsFeedsCount(mockContext, mockUser);

      expect(mockElCount).toHaveBeenCalledWith(
        mockContext,
        mockUser,
        expect.any(String),
        expect.objectContaining({
          filters: expect.objectContaining({
            filters: expect.arrayContaining([
              expect.objectContaining({ key: 'user_id', values: ['user-1'] }),
              expect.objectContaining({ key: 'is_read', values: [false] }),
            ]),
          }),
        }),
      );
    });

    it('should return the count from elCount', async () => {
      mockElCount.mockResolvedValue(3);

      const result = await myUnreadNewsFeedsCount(mockContext, mockUser);

      expect(result).toBe(3);
    });
  });

  describe('cleanOldNewsFeedItems', () => {
    const cutoffDate = new Date('2026-05-01T00:00:00.000Z');

    beforeEach(() => {
      mockElPaginate.mockReset();
      mockDeleteElementById.mockReset();
    });

    it('should call elPaginate with creation_date < cutoff filter', async () => {
      mockElPaginate.mockResolvedValue({ edges: [] });

      await cleanOldNewsFeedItems(mockContext, mockUser, cutoffDate);

      expect(mockElPaginate).toHaveBeenCalledWith(
        mockContext,
        mockUser,
        expect.any(String),
        expect.objectContaining({
          filters: expect.objectContaining({
            filters: expect.arrayContaining([
              expect.objectContaining({
                key: ['creation_date'],
                values: [cutoffDate.toISOString()],
                operator: 'lt',
              }),
            ]),
          }),
          types: ['NewsFeedItem'],
        }),
      );
    });

    it('should delete each returned item and return the count', async () => {
      mockElPaginate
        .mockResolvedValueOnce({
          edges: [
            { node: { internal_id: 'item-1' } },
            { node: { internal_id: 'item-2' } },
            { node: { internal_id: 'item-3' } },
          ],
        });
      mockDeleteElementById.mockResolvedValue(undefined);

      const result = await cleanOldNewsFeedItems(mockContext, mockUser, cutoffDate);

      expect(mockDeleteElementById).toHaveBeenCalledTimes(3);
      expect(mockDeleteElementById).toHaveBeenCalledWith(
        mockContext,
        mockUser,
        'item-1',
        'NewsFeedItem',
      );
      expect(result).toBe(3);
    });

    it('should return 0 and not call delete when no items match', async () => {
      mockElPaginate.mockResolvedValue({ edges: [] });

      const result = await cleanOldNewsFeedItems(mockContext, mockUser, cutoffDate);

      expect(result).toBe(0);
      expect(mockDeleteElementById).not.toHaveBeenCalled();
    });

    it('should swallow ALREADY_DELETED_ERROR without breaking the loop', async () => {
      mockElPaginate.mockResolvedValueOnce({
        edges: [
          { node: { internal_id: 'item-1' } },
          { node: { internal_id: 'item-2' } },
        ],
      });
      const alreadyDeletedError = Object.assign(new Error('Already deleted'), {
        extensions: { code: 'ALREADY_DELETED' },
      });
      mockDeleteElementById
        .mockRejectedValueOnce(alreadyDeletedError)
        .mockResolvedValueOnce(undefined);

      const result = await cleanOldNewsFeedItems(mockContext, mockUser, cutoffDate);

      // Le 1er fail silencieusement (n'incrémente pas), le 2e réussit
      expect(result).toBe(1);
      expect(mockDeleteElementById).toHaveBeenCalledTimes(2);
    });
  });
});
