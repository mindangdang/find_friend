import { json, serviceClient } from '../_shared/http.ts';

type Job = { id: string; attempt: number; sourceId: string; fixture: boolean; cap: number };

function localCandidates(now: number, cap: number) {
  const ends = new Date(now + 7 * 86_400_000).toISOString();
  const starts = new Date(now + 86_400_000).toISOString();
  return [{
    external_id: 'mock-neighborhood-exhibit',
    title: '골목 전시 산책 (가상)',
    summary: '운영자 검토를 위해 생성된 로컬 테스트 행사예요.',
    category: 'culture',
    region: '마포구',
    place: '동네 전시 공간 (가상)',
    starts_at: starts,
    ends_at: ends,
    source_url: 'https://example.invalid/neighborhood-exhibit',
    hours: '10:00~18:00 (가상)',
    cost_min: 0,
    cost_max: 0,
    duration_min: 60,
  }].slice(0, cap);
}

Deno.serve(async (request) => {
  const worker = Deno.env.get('CONTENT_WORKER_SECRET');
  if (request.method !== 'POST' || !worker || request.headers.get('Authorization') !== 'Bearer ' + worker) {
    return json({ error: 'Unauthorized' }, 401);
  }
  try {
    const client = serviceClient();
    const { data, error } = await client.rpc('claim_content_jobs');
    if (error) return json({ error: 'Queue unavailable' }, 503);
    let completed = 0;
    for (const job of data as Job[]) {
      const local = job.fixture && job.sourceId === 'local-fixture';
      const { data: success, error: finishError } = await client.rpc('finish_content_job', {
        job_id: job.id,
        job_attempt: job.attempt,
        candidates: local ? localCandidates(Date.now(), job.cap) : [],
        failure_code: local ? null : 'PROVIDER_DISABLED',
      });
      if (finishError) return json({ error: 'Queue unavailable' }, 503);
      if (success) completed++;
    }
    return json({ claimed: data.length, completed });
  } catch {
    return json({ error: 'Ingest unavailable' }, 503);
  }
});
