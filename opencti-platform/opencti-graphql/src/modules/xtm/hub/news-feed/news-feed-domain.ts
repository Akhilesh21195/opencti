import type { AuthContext, AuthUser } from '../../../../types/user';
import { ENTITY_TYPE_NEWS_FEED_ITEM, type BasicStoreEntityNewsFeedItem, type StoreEntityNewsFeedItem } from './news-feed-types';
import type { NewsFeedAddInput } from './news-feed-types';
import { createInternalObject } from '../../../../domain/internalObject';
import { addFilter } from '../../../../utils/filtering/filtering-utils';
import { pageEntitiesConnection } from '../../../../database/middleware-loader';
import { elCount, elPaginate } from '../../../../database/engine';
import { READ_INDEX_INTERNAL_OBJECTS } from '../../../../database/utils';
import { FilterMode, FilterOperator, type QueryMyNewsFeedsArgs } from '../../../../generated/graphql';
import { deleteElementById } from '../../../../database/middleware';
import { ALREADY_DELETED_ERROR } from '../../../../config/errors';
import { logApp } from '../../../../config/conf';
import { promiseMap } from '../../../../utils/promiseUtils';

export const addNewsFeed = async (context: AuthContext, user: AuthUser, input: NewsFeedAddInput) => {
  const newsFeedToCreate = {
    ...input,
    is_read: input.is_read ?? false,
    tags: input.tags ?? [],
  };
  return createInternalObject<StoreEntityNewsFeedItem>(context, user, newsFeedToCreate, ENTITY_TYPE_NEWS_FEED_ITEM);
};

export const myNewsFeedsFind = (context: AuthContext, user: AuthUser, opts: QueryMyNewsFeedsArgs) => {
  const queryFilters = addFilter(opts.filters, 'user_id', user.id);
  const queryArgs = { ...opts, filters: queryFilters };
  return pageEntitiesConnection<BasicStoreEntityNewsFeedItem>(context, user, [ENTITY_TYPE_NEWS_FEED_ITEM], queryArgs);
};

export const myUnreadNewsFeedsCount = (context: AuthContext, user: AuthUser) => {
  const queryFilters = {
    mode: 'and',
    filters: [
      { key: 'user_id', values: [user.id] },
      { key: 'is_read', values: [false] },
    ],
    filterGroups: [],
  };
  const queryArgs = { filters: queryFilters, types: [ENTITY_TYPE_NEWS_FEED_ITEM] };
  return elCount(context, user, READ_INDEX_INTERNAL_OBJECTS, queryArgs);
};

const NEWS_FEED_CLEANUP_BATCH_SIZE = 1500;
const NEWS_FEED_CLEANUP_CONCURRENCY = 5;

export const cleanOldNewsFeedItems = async (
  context: AuthContext,
  user: AuthUser,
  cutoffDate: Date,
): Promise<number> => {
  const filters = {
    mode: FilterMode.And,
    filters: [
      {
        key: ['creation_date'],
        values: [cutoffDate.toISOString()],
        operator: FilterOperator.Lt,
      },
    ],
    filterGroups: [],
  };

  let totalDeleted = 0;

  while (true) {
    const result = await elPaginate(context, user, READ_INDEX_INTERNAL_OBJECTS, {
      filters,
      types: [ENTITY_TYPE_NEWS_FEED_ITEM],
      first: NEWS_FEED_CLEANUP_BATCH_SIZE,
    }) as any;

    if (!result.edges || result.edges.length === 0) {
      break;
    }

    for (const edge of result.edges) {
      try {
        await deleteElementById(
          context,
          user,
          edge.node.internal_id,
          ENTITY_TYPE_NEWS_FEED_ITEM,
        );
        totalDeleted += 1;
      } catch (err: any) {
        if (err?.extensions?.code !== ALREADY_DELETED_ERROR) {
          logApp.error('[XTMH] Failed to delete news feed item during cleanup', {
            cause: err,
            id: edge.node.internal_id,
          });
        }
      }
    }

    await promiseMap(
      result.edges,
      async (edge: { node: { internal_id: string } }) => {
        try {
          await deleteElementById(
            context,
            user,
            edge.node.internal_id,
            ENTITY_TYPE_NEWS_FEED_ITEM,
          );
          totalDeleted += 1;
        } catch (err: any) {
          if (err?.extensions?.code !== ALREADY_DELETED_ERROR) {
            logApp.error('[XTMH] Failed to delete news feed item during cleanup', {
              cause: err,
              id: edge.node.internal_id,
            });
          }
        }
      },
      NEWS_FEED_CLEANUP_CONCURRENCY,
    );

    // If we get less than batch size, we've handled it all
    if (result.edges.length < NEWS_FEED_CLEANUP_BATCH_SIZE) {
      break;
    }
  }

  return totalDeleted;
};
