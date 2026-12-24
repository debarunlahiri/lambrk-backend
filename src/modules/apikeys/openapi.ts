import { APIS, ApiId } from './catalog';

/**
 * The open APIs described for AI agents and automation tools (n8n, Dify), which import this to learn what they
 * can call. Only what an admin has made external is listed.
 */

const query = (name: string, description: string, required = false) => ({
  name,
  in: 'query',
  required,
  description,
  schema: { type: 'string' },
});

const paging = [
  query('cursor', 'Where the next page starts, from the last reply'),
  query('limit', 'How many to return'),
];

const OPERATIONS: Record<string, { id: string; summary: string; query?: object[] }> = {
  '/api/posts/feed': {
    id: 'getFeed',
    summary: 'Read the public feed',
    query: [query('sort', 'Order of the feed, such as hot'), ...paging],
  },
  '/api/posts/trending': {
    id: 'getTrendingPosts',
    summary: 'Read trending posts',
    query: [query('timeframe', 'Period to look at, such as day'), ...paging],
  },
  '/api/posts/categories': { id: 'getCategories', summary: 'List post categories' },
  '/api/posts/:id': { id: 'getPost', summary: 'Read one post by its id or share code' },
  '/api/comments/:postId': {
    id: 'getComments',
    summary: 'Read the comments on a post',
    query: [query('sort', 'Order of the comments, such as new'), ...paging],
  },
  '/api/communities': {
    id: 'listCommunities',
    summary: 'List communities',
    query: [query('search', 'Words to look for'), query('sort', 'Order, such as popular'), ...paging],
  },
  '/api/communities/:name': { id: 'getCommunity', summary: 'Read one community' },
  '/api/users/:username': { id: 'getProfile', summary: 'Read a public profile' },
  '/api/search': {
    id: 'search',
    summary: 'Search people, posts and communities',
    query: [query('q', 'What to search for', true), query('type', 'What kind of result, or all')],
  },
  '/api/external/announcements': {
    id: 'sendAnnouncement',
    summary: 'Send a notification to every install of the Lambrk app. It cannot be taken back.',
  },
};

const announcementBody = {
  required: true,
  content: {
    'application/json': {
      schema: {
        type: 'object',
        required: ['type', 'title', 'body'],
        properties: {
          type: { type: 'string', enum: ['maintenance', 'announcement'] },
          title: { type: 'string', maxLength: 100 },
          body: { type: 'string', description: 'The message, at most 3500 bytes' },
          announcementId: {
            type: 'string',
            description: 'Id returned by an earlier send, to replace that notification',
          },
        },
      },
    },
  },
};

export function openApi(open: ApiId[], server: string) {
  const paths: Record<string, object> = {};
  for (const api of APIS.filter((a) => open.includes(a.id))) {
    for (const endpoint of api.endpoints) {
      const operation = OPERATIONS[endpoint];
      const inPath = [...endpoint.matchAll(/:(\w+)/g)].map(([, name]) => ({
        name,
        in: 'path',
        required: true,
        schema: { type: 'string' },
      }));
      paths[endpoint.replace(/:(\w+)/g, '{$1}')] = {
        [api.method.toLowerCase()]: {
          operationId: operation.id,
          summary: operation.summary,
          description: operation.summary,
          tags: [api.name],
          parameters: [...inPath, ...(operation.query ?? [])],
          ...(api.method === 'POST' ? { requestBody: announcementBody } : {}),
          responses: {
            '200': { description: 'Done' },
            '401': { description: 'The API key is missing or not valid' },
            '403': { description: 'The key may not call this' },
            '429': { description: 'Too many calls; wait before trying again' },
          },
        },
      };
    }
  }
  return {
    openapi: '3.0.3',
    info: { title: 'Lambrk API', version: '1.0.0' },
    servers: [{ url: server }],
    components: { securitySchemes: { apiKey: { type: 'apiKey', in: 'header', name: 'X-API-Key' } } },
    security: [{ apiKey: [] }],
    paths,
  };
}
