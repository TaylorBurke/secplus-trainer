// GET/PUT /api/sync. The logic lives in functions/_lib/sync.ts so it can be unit tested.

import { handleSync, type SyncEnv } from '../_lib/sync'

export const onRequest: PagesFunction<SyncEnv> = ({ request, env }) => handleSync(request, env)
