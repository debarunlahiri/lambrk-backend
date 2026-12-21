# Architecture

Each feature lives in `src/modules/<feature>`, split by job. A request passes through the layers in one direction:

`routes` → `controllers` → `services` → `repositories`

A controller may call a repository directly when there is no business logic in between.

| Folder | Does | Does not |
| --- | --- | --- |
| `routes/` | Maps a method and path to middleware and a controller | Hold logic |
| `controllers/` | Reads the request, decides the response | Call Prisma |
| `services/` | Business rules shared by controllers and background jobs | Read `req` or write `res` |
| `repositories/` | Every database query, one function each | Decide HTTP status or wording |
| `templates/` | Response shapes, email and notification text | Query the database |
| `middleware/` | Request checks and uploads for that feature | |
| `types.ts` | Types shared between the layers | |

A module has only the folders it needs. Queries used by code outside a module (`src/utils`, `src/middleware`, `src/realtime`) are in `src/repositories`.

The layers are plain modules that import each other; there are no interfaces or dependency injection.

## Adding an endpoint

1. Add the query to the module's repository.
2. Put any rule that is more than a lookup in a service.
3. Write the controller function.
4. Register it in the module's routes file.

## Known gaps

- Some older files under `services/` still take Express types or are large (`authService.ts`, `postsService.ts`).
- Many query names are mechanical (`findUserFor<Caller>`); rename them as you touch them.
