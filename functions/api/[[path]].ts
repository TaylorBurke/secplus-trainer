// Any other /api/* path: a JSON 404, so the SPA fallback never answers API calls with HTML.

import { jsonError } from '../_lib/http'

export const onRequest: PagesFunction = () => jsonError(404, 'not found')
