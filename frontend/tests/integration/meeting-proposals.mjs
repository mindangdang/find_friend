import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { relative } from 'node:path';
import { projectRoot } from '../../../scripts/local-db.mjs';
import { stackEnvironment } from '../../../scripts/local-env.mjs';

const action = process.argv[2];
const browser = action?.startsWith('browser-');
const prefix = browser ? 'DONGNE_E2E' : 'DONGNE_TEST';
const setting = (key) => process.env[prefix + '_' + key];
const workdir = realpathSync(setting('STACK_DIR'));
const apiPort = setting('API_PORT');
const dbPort = setting('DB_PORT');
assert.ok(relative(projectRoot, workdir).startsWith('..'));
assert.ok(apiPort && apiPort !== '54321' && dbPort && dbPort !== '54322', 'Use a separate disposable database.');
const { DB_URL } = stackEnvironment({ workdir, apiPort, dbPort });
const url = new URL(DB_URL);
const sqlFile = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
const fixture = sqlFile('meeting-proposal-fixtures.sql');
const args = ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'];
const env = { ...process.env, PGHOST: url.hostname, PGPORT: url.port, PGUSER: decodeURIComponent(url.username),
  PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1) };
const run = (input) => execFileSync('psql', args, {
  input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], env,
}).trim();
const guard = "do $$begin assert app_private.mock() and exists(select 1 from app_private.local_fixture_authorization), 'Disposable fixtures required'; end$$;";

async function lastSeat() {
  const asUser = (slot) => `set request.jwt.claim.sub='10000000-0000-4000-8000-${String(slot).padStart(12, '0')}';`;
  const policy = run(`${guard}\nselect min_people,max_people from app_private.v7_policy;`).split('|').map(Number);
  assert.equal(policy.length, 2);
  let proposal;
  try {
    proposal = JSON.parse(run(`begin;
      ${fixture}
      update app_private.v7_policy set min_people=3,max_people=3;
      ${asUser(1)}
      with slot as (select (date_trunc('day',app_private.clock() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul')
        + interval '2 days 15 hours' as starts)
      select public.v7_proposal('create',jsonb_build_object('activity','coffee','purpose','friend','venueId','mangwon',
        'startsAt',starts,'endsAt',starts+interval '1 hour','budget',0,'open',true,'requestId',gen_random_uuid(),
        'people',array['10000000-0000-4000-8000-000000000002'])) from slot;
      commit;`));
    const id = proposal.id;
    const accepted = JSON.parse(run(`${asUser(2)} select public.v7_proposal('accept','{"id":"${id}","version":${proposal.version}}');`));
    for (const slot of [3, 4]) {
      assert.equal(run(`${asUser(slot)} select public.v7_proposal('detail','{"id":"${id}"}')->>'canJoin';`), 'true');
    }
    const tryJoin = (slot) => new Promise((resolve) => {
      const child = execFile('psql', args, { env }, (error, stdout, stderr) => resolve({ error, stdout, stderr }));
      child.stdin.end(`${asUser(slot)} select public.v7_proposal('join','{"id":"${id}","version":${accepted.version}}');`);
    });
    const results = await Promise.all([tryJoin(3), tryJoin(4)]);
    assert.equal(results.filter((result) => !result.error).length, 1);
    assert.match(results.find((result) => result.error).stderr, /약속이 변경됐어요|열 수 없는 약속이에요/);
    assert.equal(run(`select cardinality(app_private.v7_members('${id}'));`), '3');
  } finally {
    run(`begin;
      ${proposal ? `delete from public.notifications where path='/meeting-proposal/${proposal.id}';
        delete from app_private.v7_proposals where id='${proposal.id}';` : ''}
      update app_private.v7_policy set min_people=${policy[0]},max_people=${policy[1]};
      commit;`);
  }
  console.log('PASS V7 concurrent last seat');
}

if (action === 'browser-clock') {
  const target = process.argv[3];
  assert.ok(target === 'reset' || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(target));
  run(guard + "\nupdate app_private.runtime set test_now=" + (target === 'reset' ? 'null' : `'${target}'::timestamptz`) + ';');
} else if (action === 'browser-cleanup') {
  const id = process.argv[3];
  assert.match(id, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u);
  run(guard + `\ndelete from public.notifications where path='/meeting-proposal/${id}';
    delete from app_private.v7_proposals where id='${id}';`);
} else if (browser) {
  run('begin;\n' + fixture + '\ncommit;');
} else if (action === 'benchmark') {
  console.log(run(`${guard}\nbegin;\n${fixture}\n${sqlFile('meeting-proposal-benchmark.sql')}\nrollback;`));
} else {
  for (const [file, setup] of [['meeting-proposals.sql', fixture], ['story-opportunities.sql', ''], ['public-experiences.sql', '']]) {
    const scenario = file === 'public-experiences.sql'
      ? sqlFile(file).replace(/^begin;$/m, () => 'begin;\n' + sqlFile('fixtures.sql').replace(/^(begin|commit);$/gm, ''))
      : 'begin;\n' + setup + '\n' + sqlFile(file) + '\nrollback;';
    run(guard + '\n' + scenario);
    console.log('PASS ' + file);
  }
  await lastSeat();
}
