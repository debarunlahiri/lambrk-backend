/**
 * The APIs that can be opened to outside apps. They read what is already public without signing in, apart from
 * announcements, which only a key can send. Nothing that signs in or is about one person's own account
 * belongs here.
 */
export const APIS = [
  {
    id: 'posts',
    method: 'GET',
    name: 'Posts',
    description: 'Public posts, the feed, what is trending and the categories',
    endpoints: ['/api/posts/feed', '/api/posts/trending', '/api/posts/categories', '/api/posts/:id'],
  },
  {
    id: 'comments',
    method: 'GET',
    name: 'Comments',
    description: 'Comments on a public post',
    endpoints: ['/api/comments/:postId'],
  },
  {
    id: 'communities',
    method: 'GET',
    name: 'Communities',
    description: 'The list of communities and each one',
    endpoints: ['/api/communities', '/api/communities/:name'],
  },
  {
    id: 'profiles',
    method: 'GET',
    name: 'Profiles',
    description: 'A public profile',
    endpoints: ['/api/users/:username'],
  },
  {
    id: 'search',
    method: 'GET',
    name: 'Search',
    description: 'Search for people, posts and communities',
    endpoints: ['/api/search'],
  },
  {
    id: 'announcements',
    method: 'POST',
    name: 'Notifications',
    description: 'Send an announcement to every install of the app',
    endpoints: ['/api/external/announcements'],
  },
] as const;

export type ApiId = (typeof APIS)[number]['id'];

const patterns = APIS.flatMap((api) =>
  api.endpoints.map((endpoint) => ({
    id: api.id as ApiId,
    method: api.method as string,
    pattern: new RegExp(`^${endpoint.replace(/:\w+/g, '[^/]+')}/?$`, 'i'),
  })),
);

/** Which API a request belongs to; undefined when outside apps can never make it. */
export const apiFor = (method: string, path: string): ApiId | undefined =>
  patterns.find((p) => p.method === (method === 'HEAD' ? 'GET' : method) && p.pattern.test(path))?.id;

export const isApiId = (value: unknown): value is ApiId => APIS.some((api) => api.id === value);
