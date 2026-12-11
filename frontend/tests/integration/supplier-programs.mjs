import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { relative } from 'node:path';
import { stackEnvironment } from '../../../scripts/local-env.mjs';
import { projectRoot } from '../../../scripts/local-db.mjs';

const mode = process.argv[2];
const measuring = mode === 'benchmark' || mode === 'benchmark-scaled';
const prefix = mode === 'browser-setup' ? 'DONGNE_E2E' : 'DONGNE_TEST';
const setting = (key) => process.env[prefix + '_' + key];
const workdir = realpathSync(setting('STACK_DIR'));
const apiPort = setting('API_PORT');
const dbPort = setting('DB_PORT');
assert.ok(relative(projectRoot, workdir).startsWith('..') && apiPort && apiPort !== '54321' && dbPort && dbPort !== '54322',
  'Use a separate disposable database.');
const pg = new URL(stackEnvironment({ workdir, apiPort, dbPort }).DB_URL);
const env = { ...process.env, PGHOST: pg.hostname, PGPORT: pg.port, PGUSER: decodeURIComponent(pg.username),
  PGPASSWORD: decodeURIComponent(pg.password), PGDATABASE: pg.pathname.slice(1) };
const guard = 'do $$begin assert app_private.mock() and exists(select 1 from app_private.local_fixture_authorization); end$$;';
const literal = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const account = (user) => '10000000-0000-4000-8000-' + String(user).padStart(12, '0');
const psql = (input) => execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], {
  input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], env,
}).trim();
const readings = new Map();
function sqlCall(user, label, expression) {
  const asUser = `begin; set local role ${user ? 'authenticated' : 'anon'};
    set local request.jwt.claim.sub=${literal(user ? account(user) : '')};`;
  if (!measuring && label !== 'recall-v93') return JSON.parse(psql(`${asUser} select coalesce(${expression},'null'::jsonb); commit;`));
  const { data, ms } = JSON.parse(psql(`${asUser}
    with started as materialized (select clock_timestamp() as t),
      result as materialized (select coalesce(${expression},'null'::jsonb) as data,t from started)
    select jsonb_build_object('data',data,'ms',extract(epoch from clock_timestamp()-t)*1000) from result; commit;`));
  if (label) readings.set(label, [...(readings.get(label) ?? []), ms]);
  return data;
}
const call = (user, fn, action, body = {}, label) => sqlCall(user, label,
  `public.${fn}(${literal(action)},${literal(JSON.stringify(body))})`);
const people = (user, action, body, label) => call(user, 'v82_people', action, body, label);
const direct = (user, action, body, label) => call(user, 'v7_proposal', action, body, label);
const partner = (user, action, body) => call(user, 'experience_partner', action, body);
const query = (user, action, id, label) => call(user, 'experience_query', action, id ? { id } : {}, label);
const write = (user, action, body, label) => call(user, 'experience_command', action, body, label);
const ops = (by, program, action, body, label) => write(by, action, { id: program.id, version: program.version, ...body }, label);
const summary = (id) => sqlCall(0, 'summary', `public.experience_summary(${literal(id)})`);
const rejected = (run, expected) => assert.throws(run, (failure) => expected.test(failure.stderr ?? failure.message));
const date = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
const clock = (value) => psql(`${guard} update app_private.runtime set test_now=${value ? literal(value) : 'null'};`);
const preferences = { direct: ['friend'], showAge: true, aggregateAge: true, aggregateGender: true };
const supply = (user, kind) => partner(user, 'apply', { kind, name: '가상 공급자 ' + randomUUID().slice(0, 5),
  region: '마포구', introduction: '검사용 공급자 소개', contact: '검사용 연락처' });
const review = ({ id }, status) => partner(30, 'review', { id, status, note: '가상 검토 사유' });
const title = '가상 정기 클라이밍 ' + randomUUID().slice(0, 5);
const create = (user, id, admission = 'APPROVAL_PAYMENT', price = 12000, overrides = {}) => write(user, 'ops_create', {
  partner: id, title, activity: 'climbing', format: 'EXISTING', admission, price, minimum: 1, capacity: 4,
  opensAt: date(-1), closesAt: date(8), description: '입문 암벽 활동', region: '마포구', venue: '가상 실습 장소',
  instructor: '가상 강사', host: '가상 진행자', difficulty: '입문', requirements: '준비물 안내', policy: '가상 환불 기준',
  safety: '가상 안전 안내', paymentNotice: '현장 수납 확인', fixture: true, ...overrides,
});
const schedule = (user, draft) => {
  const first = ops(user, draft, 'ops_session', { startsAt: date(12), endsAt: date(13), agenda: '클라이밍 입문' });
  return ops(user, first, 'ops_session', { startsAt: date(36), endsAt: date(37), agenda: '발 디딤 연습' });
};
function addScenarioUsers(slots) {
  psql(`begin; ${guard}
    create temporary table activity_test_users on commit drop as
      select ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid id,n from unnest(array[${slots.join(',')}]) n;
    insert into auth.users(id,aud,role) select id,'authenticated','authenticated' from activity_test_users;
    insert into public.private_user_data(user_id,birth_date,terms_at,identity_at,face_at,status)
      select id,current_date-interval '25 years',now(),now(),now(),'ACTIVE' from activity_test_users;
    insert into public.profiles(user_id,nickname,gender,photo_path,bio,region)
      select u.id,'교류 검사 '||u.n,p.gender,p.photo_path,p.bio,p.region from activity_test_users u
      cross join public.profiles p where p.user_id=${literal(account(1))};
    insert into public.identity_verifications(user_id,provider,reference,verified_at)
      select u.id,'mock','activity-test-'||u.id,d.identity_at from activity_test_users u
      join public.private_user_data d on d.user_id=u.id;
    insert into public.face_verifications(user_id,provider,reference,verified_at,photo_path)
      select u.id,'mock','activity-test-'||u.id,d.face_at,p.photo_path from activity_test_users u
      join public.private_user_data d on d.user_id=u.id join public.profiles p on p.user_id=u.id;
    commit;`);
}
const fixture = readFileSync(new URL('meeting-proposal-fixtures.sql', import.meta.url), 'utf8');
psql(`begin; ${guard} ${fixture} commit;`);
if (mode === 'benchmark-search') {
  const size = Number(process.env.DONGNE_BENCH_SIZE ?? 245);
  const density = process.argv.includes('--density');
  assert.ok([245, 1000, 10000].includes(size));
  const scale = readFileSync(new URL('people-search-benchmark-fixtures.sql', import.meta.url), 'utf8');
  const previous = (filename, name) => {
    const sql = readFileSync(new URL('../../../infrastructure/supabase/migrations/' + filename, import.meta.url), 'utf8');
    const start = sql.indexOf('function ' + name + '(');
    assert.ok(start >= 0);
    return 'create or replace ' + sql.slice(start, sql.indexOf('$$;', start) + 3);
  };
  const base = [
    previous('202612080052_experience_partners.sql', 'app_private.experience_preview'),
    ...['app_private.v82_people_scope', 'app_private.v82_person', 'public.v82_people']
      .map((name) => previous('202612080053_people_and_participation.sql', name)),
    previous('202612080053_people_and_participation.sql', 'public.experience_summary'),
  ].join('\n');
  const users = Number(psql('select count(*) from public.profiles'));
  psql(`begin; ${guard} set local dongne.bench_size='${size - users}'; ${scale} commit;`);
  const cohort = psql(`select cohort from app_private.experience_members group by cohort having count(*)=24 order by cohort limit 1;`);
  psql(`insert into app_private.experience_members(cohort,uid,state,agreed,preview,experiment)
    values (${literal(cohort)},${literal(account(1))},'CONFIRMED',1,false,'C'); analyze;`);
  const samples = size === 10000 ? 5 : 15;
  if (density) {
    psql(`insert into app_private.experience_events(cohort,actor,event,fixture,created_at)
      select m.cohort,m.uid,'confirmed',true,min(s.starts_at)-interval '1 day'
      from app_private.experience_members m join app_private.experience_sessions s using (cohort)
      where m.cohort=${literal(cohort)} group by m.cohort,m.uid; analyze app_private.experience_events;`);
  }
  const scopes = [
    ['name', { query: '김서윤' }],
    ['global', {}],
    ['program', { scope: 'program', scopeId: cohort }],
  ];
  const requests = density ? [['density', `public.experience_summary(${literal(cohort)})`]]
    : scopes.map(([label, body]) => [label, `public.v82_people('search',${literal(JSON.stringify(body))})`]);
  const comparison = density ? "value-'endedBookings'-'attendedBookings'"
    : "(select jsonb_agg(item->>'id') from jsonb_array_elements(value) item)";
  const same = new Map();
  for (const [phase, update] of [['after', ''], ['before', base]]) {
    for (const [label, query] of requests) {
      const report = psql(`begin; ${update} set local role authenticated;
        set local request.jwt.claim.sub=${literal(account(1))};
        explain (analyze,buffers) select ${query};
        do $bench$ declare t timestamptz; value jsonb; elapsed float8[]:='{}'; begin
          for i in 1..${samples}+2 loop
            t:=clock_timestamp(); value:=${query};
            if i>2 then elapsed:=array_append(elapsed,extract(epoch from clock_timestamp()-t)*1000); end if;
          end loop;
          perform set_config('dongne.search_benchmark',jsonb_build_object('phase',${literal(phase)},'label',${literal(label)},
            'size',${size},'n',${samples},'warmup',3,'comparison',${comparison},
            'counts',${density && phase === 'after' ? "jsonb_build_array(value->'endedBookings',value->'attendedBookings')" : 'null'},
            'percentiles',(select array_agg(x order by x) from unnest(elapsed) x))::text,true);
        end $bench$; select current_setting('dongne.search_benchmark'); rollback;`);
      const lines = report.split('\n');
      const { comparison: value, counts, percentiles, ...result } = JSON.parse(lines.pop());
      if (phase === 'after') same.set(label, value);
      else assert.deepEqual(value, same.get(label));
      if (density && counts) assert.deepEqual(counts, [25, 24]);
      console.log(JSON.stringify({ ...result, ...(density ? { counts } : { rows: value?.length ?? 0 }),
        p50: percentiles[Math.ceil(samples * 0.5) - 1], p95: percentiles[Math.ceil(samples * 0.95) - 1] }));
      console.log(lines.join('\n'));
    }
  }
  if (!density) console.log(psql(`explain (analyze,buffers) select p.user_id,p.nickname
    from app_private.people_candidate_ids(${literal(account(1))},'program',${literal(cohort)}) ids
    join public.profiles p on p.user_id=ids.uid order by p.nickname,p.user_id;`));
  process.exit(0);
}
if (mode === 'benchmark-scaled') {
  const scale = readFileSync(new URL('people-search-benchmark-fixtures.sql', import.meta.url), 'utf8');
  psql(`begin; ${guard} ${scale} commit;`);
}

try {
  people(2, 'save_settings', preferences);
  const gym = supply(2, 'FACILITY');
  if (mode !== 'browser-setup') {
    rejected(() => create(2, gym.id), /권한/);
    rejected(() => partner(1, 'review', { id: gym.id, status: 'APPROVED' }), /권한/);
  }
  assert.equal(review(gym, 'APPROVED').status, 'APPROVED');
  const program = ops(2, schedule(2, create(2, gym.id)), 'ops_publish');
  if (mode === 'browser-setup') {
    console.log(JSON.stringify({ id: program.id, title, partner: gym.id }));
  } else if (mode === 'community-pods-benchmark') {
    const roster = Array.from({ length: 101 }, (_, index) => index + 100);
    addScenarioUsers(roster);
    const legacyPlanner = readFileSync(new URL('../../../infrastructure/supabase/migrations/202612090066_social_pods.sql', import.meta.url), 'utf8')
      .match(/create function app_private\.pod_reconcile\(cid uuid\)[\s\S]+?\$\$;/)[0]
      .replace('app_private.pod_reconcile', 'pg_temp.pod_reconcile_v92')
      .replace('app_private.pod_improve(scores,plan)', 'app_private.pod_improve_neighbors(scores,plan)');
    for (const [seed, size] of ['v92-pods-17', 'v93-pods-29', 'v93-pods-41'].flatMap((seed) =>
      [6, 13, 24, 50, 100].map((size) => [seed, size]))) {
      const draft = create(2, gym.id, 'IMMEDIATE', 0, { capacity: Math.min(size, 30) });
      const active = ops(2, schedule(2, draft), 'ops_publish');
      const id = literal(active.id);
      clock(date(1));
      const result = psql(`begin; ${guard}
        create temporary table bench_pool on commit drop as
          select n,('10000000-0000-4000-8000-'||lpad((n+99)::text,12,'0'))::uuid uid
          from generate_series(1,${size}) n;
        ${legacyPlanner}
        -- Measuring planner throughput above the public capacity needs a synthetic roster.
        insert into app_private.experience_members(cohort,uid,state,agreed,preview,experiment)
          select ${id},uid,'CONFIRMED',${active.version},true,'C' from bench_pool;
        insert into app_private.pod_participation(cohort,uid) select ${id},uid from bench_pool;
        insert into app_private.discovery_preview_consent(scope,context_id,uid)
          select 'program',${id},uid from bench_pool;
        insert into public.user_interests(user_id,interest_id)
          select p.uid,i.id from bench_pool p cross join (select id,row_number() over(order by id) n
            from public.interests) i where (i.n-1)%4=case when ${literal(seed)}='v92-pods-17' then (p.n-1)%4
              else get_byte(decode(md5(p.uid::text||${literal(seed)}),'hex'),0)%4 end
          on conflict do nothing;
        insert into public.user_blocks(blocker,blocked) select a.uid,b.uid from bench_pool a join bench_pool b
          on b.n=a.n+1 where a.n%9=1 on conflict do nothing;
        insert into app_private.pod_preferences(cohort,owner,peer) select ${id},a.uid,b.uid
          from bench_pool a join bench_pool b on abs(a.n-b.n)=4
            and (least(a.n,b.n)-1)%8<4;
        create temporary table bench_assignment(phase text,room int,uid uuid) on commit drop;
        create temporary table bench_timing(phase text,ms numeric) on commit drop;
        do $benchmark$
        declare started timestamptz; waiting uuid[]; members uuid[]; next_uid uuid; first_uid uuid;
          room_index int:=0; required int;
        begin
          started:=clock_timestamp();
          perform pg_temp.pod_reconcile_v92(${id});
          insert into bench_timing values('v9.2',extract(epoch from clock_timestamp()-started)*1000);
          insert into bench_assignment select 'v9.2',dense_rank() over(order by pod)::int,uid
            from app_private.pod_participation where cohort=${id} and pod is not null;
          update app_private.pod_participation set pod=null where cohort=${id};
          delete from app_private.social_pods where cohort=${id};
          started:=clock_timestamp();
          perform app_private.pod_reconcile(${id});
          insert into bench_timing values('v9.3',extract(epoch from clock_timestamp()-started)*1000);
          insert into bench_assignment select 'v9.3',dense_rank() over(order by pod)::int,uid
            from app_private.pod_participation where cohort=${id} and pod is not null;
          -- Same group sizes and compatibility checker, with a fixed shuffle and no fit score.
          started:=clock_timestamp();
          waiting:=array(select uid from bench_pool order by md5(uid::text||${literal(seed)}));
          while cardinality(waiting)>=3 loop
            required:=case cardinality(waiting) when 5 then 5 when 6 then 6 when 10 then 5 else 4 end;
            first_uid:=waiting[1];
            members:=array[first_uid];
            while cardinality(members)<required loop
              select p.uid into next_uid from unnest(waiting) with ordinality p(uid,n)
                where p.uid<>all(members) and app_private.pod_fit(${id},null,p.uid,members) order by n limit 1;
              exit when next_uid is null;
              members:=array_append(members,next_uid);
            end loop;
            if cardinality(members)>=3 then
              room_index:=room_index+1;
              insert into bench_assignment select 'shuffle',room_index,uid from unnest(members) uid;
              waiting:=array(select uid from unnest(waiting) with ordinality p(uid,n) where uid<>all(members) order by n);
            else waiting:=array_remove(waiting,first_uid);
            end if;
          end loop;
          insert into bench_timing values('shuffle',extract(epoch from clock_timestamp()-started)*1000);
        end $benchmark$;
        with individual as (
          select a.phase,a.room,a.uid,avg(app_private.pod_pair_score(${id},a.uid,b.uid)) fit,
            count(*) filter(where app_private.discovery_blocked(a.uid,b.uid)) violations
          from bench_assignment a join bench_assignment b on (a.phase,a.room)=(b.phase,b.room) and a.uid<>b.uid
          group by a.phase,a.room,a.uid
        ), rooms as (
          select phase,room,count(*) size,avg(fit) fit from individual group by phase,room
        )
        select jsonb_agg(jsonb_build_object('method',t.phase,'ms',round(t.ms,2),
          'assigned',(select count(*) from individual i where i.phase=t.phase),
          'hardViolations',(select sum(violations) from individual i where i.phase=t.phase),
          'sizes',(select array_agg(size order by size) from rooms r where r.phase=t.phase),
          'meanFit',(select round(avg(fit),3) from individual i where i.phase=t.phase),
          'worstFit',(select round(min(fit),3) from individual i where i.phase=t.phase),
          'lowestRoom',(select round(min(fit),3) from rooms r where r.phase=t.phase),
          'roomDeviation',(select round(stddev_pop(fit),3) from rooms r where r.phase=t.phase),
          'roomSpread',(select round(max(fit)-min(fit),3) from rooms r where r.phase=t.phase),
          'mutualPairs',(select count(*) from app_private.pod_preferences p
            join bench_assignment a on a.phase=t.phase and a.uid=p.owner
            join bench_assignment b on (b.phase,b.room,b.uid)=(a.phase,a.room,p.peer)
            where p.cohort=${id} and p.owner<p.peer))) from bench_timing t;
        create temporary table previous_pods on commit drop as
          select uid,pod from app_private.pod_participation where cohort=${id} and pod is not null;
        insert into app_private.experience_members(cohort,uid,state,agreed,preview,experiment)
          values (${id},${literal(account(200))},'CONFIRMED',${active.version},false,'C');
        insert into app_private.pod_participation(cohort,uid) values (${id},${literal(account(200))});
        select app_private.pod_reconcile(${id});
        select count(*) from previous_pods p join app_private.pod_participation a using(uid)
          where a.cohort=${id} and p.pod is distinct from a.pod;
        rollback;`).split('\n').filter(Boolean).map((line) => JSON.parse(line));
      const [measurements, changed] = result;
      assert.equal(changed, 0);
      const legacy = measurements.find((row) => row.method === 'v9.2');
      const updated = measurements.find((row) => row.method === 'v9.3');
      assert.equal(updated.assigned, legacy.assigned);
      assert.ok(updated.meanFit + 0.001 >= legacy.meanFit * 0.95);
      for (const row of measurements) {
        assert.equal(row.hardViolations, 0);
        assert.ok(row.sizes.every((count) => count >= 3 && count <= 6));
        console.log(JSON.stringify({ seed, size, ...row, changed: row.method === 'v9.3' ? changed : undefined }));
      }
      clock(null);
    }
    console.log('PASS community-pods-benchmark');
  } else if (mode === 'community-quality') {
    psql(`begin; ${guard} update app_private.v82_partners set fixture=true where id=${literal(gym.id)}; commit;`);
    const makeProgram = (hours, capacity = 12) => {
      const draft = create(2, gym.id, 'IMMEDIATE', 0, { format: 'DROP_IN', capacity, closesAt: date(hours - 3) });
      return ops(2, ops(2, draft, 'ops_session', {
        startsAt: date(hours), endsAt: date(hours + 1), agenda: '가상 협동 활동',
      }), 'ops_publish');
    };
    const first = makeProgram(72, 24);
    const next = makeProgram(144);
    const cohort = first.id;
    const session = first.sessions[0].id;
    const extra = [12, 13, 14, 15, 16, 17];
    addScenarioUsers([5, 6, 7, 8, 9, 10, 11, ...extra]);
    const roster = [1, 3, 4, 5, 6, 7, 8, 9, 10];
    const pods = (user, action, body) => call(user, 'social_pods', action, { cohort, ...body });
    const after = (user, action, body) => call(user, 'experience_connections', action, { session, ...body });
    const demand = (user, action, body) => call(user, 'activity_demand', action, body);
    const joint = (user, action, body) => call(user, 'joint_experience', action, body);
    const quality = () => sqlCall(0, null, `public.community_quality(array[${literal(cohort)}::uuid])`)[0].quality;
    const card = (user) => sqlCall(user, null, `public.activity_card_facts(array[${literal(cohort)}::uuid])`)[0];
    const follow = (user, action, body) => call(user, 'experience_follow', action, body);
    const canDraft = (user) => sqlCall(user, null, 'to_jsonb(public.can_draft_experience())');
    const notices = (user, path, title) => Number(psql(
      "select count(*) from public.notifications where user_id=" + literal(account(user)) +
      " and path=" + literal(path) + " and title=" + literal(title)));

    rejected(() => canDraft(0), /permission denied/);
    assert.equal(canDraft(2), true);
    assert.equal(canDraft(30), true);
    assert.equal(canDraft(3), false);
    assert.equal(pods(11, 'status').eligible, false);
    rejected(() => pods(0, 'status'), /permission denied/);
    for (const user of roster) {
      assert.equal(ops(user, first, 'apply').membership.state, 'CONFIRMED');
      assert.equal(ops(user, first, 'preview', { enabled: true }).membership.state, 'CONFIRMED');
      assert.equal(call(user, 'discovery_preview', 'set', { scope: 'program', id: cohort, enabled: true }), true);
      assert.equal(pods(user, 'opt', { enabled: true }), true);
    }
    for (const user of extra) assert.equal(ops(user, first, 'apply').membership.state, 'CONFIRMED');
    assert.equal(query(0, 'detail', cohort).beginner, true);
    assert.equal(card(0).peopleFit, null);
    assert.ok(card(1).peopleFit >= 0 && card(1).peopleFit <= 1 && card(1).peopleFit !== null);
    rejected(() => follow(0, 'mine'), /permission denied/);
    assert.equal(follow(12, 'save', { id: cohort, notify: true }), true);
    assert.equal(follow(13, 'save', { id: cohort }), true);
    assert.equal(follow(14, 'save', { id: cohort, notify: true }), true);
    psql(`update public.private_user_data set notifications_enabled=false where user_id=${literal(account(14))};`);
    assert.deepEqual(follow(12, 'mine').map(({ id, notify }) => [id, notify]), [[cohort, true]]);
    assert.deepEqual(follow(11, 'mine'), []);
    for (const [user, peer] of [[1, 3], [3, 1]]) {
      assert.equal(pods(user, 'prefer', { peer: account(peer), enabled: true }), true);
    }
    assert.equal(pods(1, 'status').room, null);
    psql(`begin; ${guard} insert into public.user_blocks(blocker,blocked)
      values(${literal(account(1))},${literal(account(10))}); commit;`);
    clock(date(1));
    const assignments = roster.map((user) => [user, pods(user, 'status').room]);
    assert.ok(assignments.every(([, room]) => room), JSON.stringify(assignments));
    const groups = Map.groupBy(assignments, ([, room]) => room);
    assert.ok(groups.size > 1);
    assert.ok([...groups.values()].every((members) => members.length >= 3 && members.length <= 6));
    const ownRoom = assignments[0][1];
    assert.equal(assignments[1][1], ownRoom);
    assert.notEqual(assignments.at(-1)[1], ownRoom);
    assert.equal(pods(3, 'post', { context: ownRoom, text: '소그룹 인사' }), true);
    const message = pods(1, 'conversation', { context: ownRoom }).posts[0];
    assert.equal(message.text, '소그룹 인사');
    rejected(() => pods(10, 'conversation', { context: ownRoom }), /열 수 없는 대화/);
    clock(date(2));
    assert.equal(pods(1, 'report_post', { context: ownRoom, id: message.id, text: '가상 안전 신고', protect: true }), true);
    rejected(() => pods(1, 'conversation', { context: ownRoom }), /열 수 없는 대화/);
    assert.equal(query(1, 'detail', cohort).membership.state, 'CONFIRMED');
    assert.equal(pods(11, 'report_program', { text: '검사용 운영 신고', category: 'OPERATOR' }), true);
    rejected(() => pods(11, 'report_program', { peer: account(30), text: '검사용 무관한 대상', category: 'OTHER' }), /신고 대상/);
    assert.equal(pods(11, 'report_program', { text: '같은 맥락의 중복 신고', category: 'OPERATOR' }), true);
    assert.equal(psql(`select count(*) from app_private.activity_report_evidence
      where cohort=${literal(cohort)} and kind='program' and category='OPERATOR'`), '1');
    assert.deepEqual(psql(`begin;
      update public.private_user_data set notifications_enabled=true where user_id=${literal(account(11))};
      update public.reports r set status='RESOLVED' from app_private.activity_report_evidence e
        where e.report=r.id and e.cohort=${literal(cohort)} and e.kind='program';
      update public.reports r set status='RESOLVED' from app_private.activity_report_evidence e
        where e.report=r.id and e.cohort=${literal(cohort)} and e.kind='program';
      select count(*),count(*) filter(where user_id=${literal(account(11))})
        from public.notifications where title='안전 알림이 있어요' and path='/settings?section=privacy';
      rollback;`).split('\n'), ['1|1']);

    assert.equal(pods(3, 'status').room, ownRoom);
    assert.ok(Number(psql(`select count(*) from app_private.pod_assignment_events where cohort=${literal(cohort)}`)) >= roster.length + 1);
    rejected(() => after(1, 'status'), /참석 기록/);

    psql(`begin; ${guard} insert into app_private.experience_attendance(session,uid,source)
      values ${[...roster.slice(0, 7), ...extra].map((user) => `(${literal(session)},${literal(account(user))},'HOST')`).join(',')},
        (${literal(session)},${literal(account(9))},'SELF'),(${literal(session)},${literal(account(10))},'HOST'); commit;`);
    rejected(() => after(1, 'status'), /참석 기록/);
    clock(date(72.5));
    assert.equal(after(1, 'status').ended, false);
    assert.equal(after(3, 'consent', { enabled: true }), true);
    assert.equal(after(10, 'consent', { enabled: true }), true);
    assert.deepEqual(after(1, 'recall').map(({ id }) => id), [account(3)]);
    rejected(() => after(9, 'recall'), /참석 기록/);
    rejected(() => after(1, 'interest', { peer: account(3), enabled: true }), /회차가 끝난 뒤/);
    const safetyTargets = after(1, 'report_targets');
    assert.ok(safetyTargets.some(({ id }) => id === account(10)));
    assert.ok(safetyTargets.every(({ id }) => ![account(1), account(9), account(11)].includes(id)));
    const report = (peer) => after(1, 'report_session', { peer: account(peer), text: '실제 공동 참석 맥락', category: 'OTHER' });
    assert.equal(report(4), true);
    assert.equal(report(10), true);
    assert.equal(report(3), true);
    rejected(() => report(9), /신고 대상/);
    rejected(() => report(11), /신고 대상/);

    clock(date(74));
    assert.equal(after(1, 'status').ended, true);
    rejected(() => after(11, 'recall'), /참석 기록/);
    rejected(() => after(11, 'report_session', { text: '미참석 신고', category: 'OPERATOR' }), /참석 기록/);
    assert.equal(after(1, 'report_session', { text: '지나간 회차 확인', category: 'OPERATOR' }), true);
    assert.equal(psql(`select count(*) from app_private.activity_report_evidence
      where cohort=${literal(cohort)} and source=${literal(session)} and kind='session'`), '4');

    for (const user of [1, 3, 4]) assert.equal(after(user, 'consent', { enabled: true }), true);
    const nickname = psql(`select nickname from public.profiles where user_id=${literal(account(3))}`);
    assert.deepEqual(after(1, 'recall', { filters: { nickname, samePod: true } }).map(({ id }) => id), [account(3)]);
    const profiles = [
      [12, '이도시산책', '도시산책 저녁 독립영화', true],
      [13, '이도시산책별', '도시산책 오전 드로잉', false],
      [14, '여름새벽', '한강산책 조류관찰', false],
      [15, '저녁별빛', '도시산책 저녁 조류관찰', true],
      [16, '드로잉달빛', '드로잉 독립영화', true],
      [17, '가을햇빛', '도시산책 조류관찰', false],
    ];
    for (const [user, name, bio, showAge] of profiles) {
      psql(`update public.profiles set nickname=${literal(name)},bio=${literal(bio)} where user_id=${literal(account(user))};`);
      people(user, 'save_settings', { ...preferences, showAge });
      after(user, 'consent', { enabled: true });
    }
    const checks = [
      [{ nickname: '이도시산책' }, 12], [{ nickname: '이도시산책별' }, 13],
      [{ terms: ['도시산책', '독립영화'] }, 12], [{ terms: ['도시산책', '조류관찰', '저녁'] }, 15],
      [{ terms: ['한강산책'] }, 14], [{ terms: ['드로잉', '독립영화'] }, 16],
      [{ terms: ['도시산책', '조류관찰'], minAge: 20, maxAge: 29 }, 15],
      [{ nickname: '이도시산책', minAge: 20, maxAge: 29 }, 12], [{ nickname, samePod: true }, 3],
      [{ terms: ['가상의 검색어'] }, null], [{ nickname: '이도시산책별', minAge: 20, maxAge: 29 }, null],
    ];
    let firstHit = 0, topThree = 0, reciprocal = 0, zero = 0;
    for (const [filters, expected] of checks) {
      const hits = call(1, 'experience_connections', 'recall', { session, filters }, 'recall-v93');
      if (expected === null) { assert.deepEqual(hits, []); zero++; continue; }
      const rank = hits.findIndex(({ id }) => id === account(expected)) + 1;
      assert.ok(rank > 0, JSON.stringify({ filters, hits }));
      firstHit += Number(rank === 1);
      topThree += Number(rank <= 3);
      reciprocal += 1 / rank;
      assert.ok(hits.every(({ id, age }) => ![account(13), account(14), account(17)].includes(id) || age === null));
    }
    const timings = readings.get('recall-v93').sort((a, b) => a - b);
    console.log(JSON.stringify({ recall: { queries: checks.length, firstHit, topThree, reciprocal, zero,
      medianMs: timings.at(Math.floor(timings.length / 2)), p95Ms: timings.at(Math.ceil(timings.length * .95) - 1) } }));
    rejected(() => after(1, 'interest', { peer: account(8), enabled: true }), /허용했는지/);
    const context = { peer: account(3), scope: 'recall', scopeId: session };
    assert.equal(after(1, 'interest', { peer: account(3), enabled: true }), true);
    assert.equal(after(3, 'mutual_peer', { peer: account(1) }), null);
    const afterPath = '/experience-session/' + session;
    const mutualTitle = '서로 다시 만나고 싶어 해요';
    assert.equal(notices(3, afterPath, mutualTitle), 0);
    rejected(() => joint(1, 'recommend', context), /상대/);
    assert.equal(after(3, 'interest', { peer: account(1), enabled: true }), true);
    assert.equal(after(1, 'mutual_peer', { peer: account(3) }).nickname, nickname);
    assert.equal(notices(1, afterPath, mutualTitle), 1);
    assert.ok(joint(1, 'recommend', context).some((item) => item.program.id === next.id));
    const newActivity = create(2, gym.id, 'IMMEDIATE', 0, { title: '가상 새 활동 카공', activity: 'cafe-study', format: 'DROP_IN', capacity: 12, closesAt: date(167) });
    const cafe = ops(2, ops(2, newActivity, 'ops_session', { startsAt: date(168), endsAt: date(169), agenda: '가상 모각공' }), 'ops_publish');
    const friend = { scope: 'friends', peer: account(3) };
    const recommendations = joint(1, 'recommend', { ...friend, preferNew: true });
    assert.ok(recommendations.some(({ program }) => program.id === next.id));
    assert.equal(recommendations[0].program.id, cafe.id);
    assert.match(recommendations[0].reason, /함께 공개한 참석 기록/);
    rejected(() => joint(1, 'recommend', { ...friend, peer: account(11), preferNew: true }), /상대/);
    const outgoing = joint(1, 'request', { ...context, cohort: next.id, version: next.version, mode: 'PREFERRED' });
    assert.equal(outgoing.state, 'PENDING');
    assert.equal(notices(3, '/joint-requests', '공동 참여 제안'), 1);
    assert.equal(notices(3, '/joint-requests', '같이할 활동 제안이 왔어요'), 0);
    assert.equal(after(3, 'consent', { enabled: false }), true);
    assert.equal(report(3), true);
    assert.ok(after(1, 'recall').every(({ id }) => id !== account(3)));
    rejected(() => joint(3, 'accept', { id: outgoing.id }), /만료/);
    assert.equal(after(3, 'consent', { enabled: true }), true);
    assert.equal(after(1, 'mutual_peer', { peer: account(3) }), null);
    for (const [user, peer] of [[1, 3], [3, 1]]) after(user, 'interest', { peer: account(peer), enabled: true });
    // Acceptance uses the existing program's independent enrollment path.
    assert.equal(joint(3, 'accept', { id: outgoing.id }).state, 'CONFIRMED');

    const repeat = { id: cohort, activity: 'climbing', title: '다음 가상 클라이밍 기수', format: 'NEW_COHORT',
      admission: 'IMMEDIATE', price: 0, minimum: 1, capacity: 12, opensAt: date(71), closesAt: date(172),
      description: '다음 기수 입문 암벽 활동', region: '마포구', venue: '가상 실습 장소', instructor: '가상 강사',
      host: '가상 진행자', difficulty: '입문', requirements: '준비물 안내', policy: '가상 환불 기준', safety: '가상 안전 안내',
      additionalCosts: '장비 대여비 별도' };
    rejected(() => follow(3, 'repeat', repeat), /같은 공급자/);
    const draftCopy = follow(2, 'repeat', repeat);
    assert.equal(draftCopy.status, 'DRAFT');
    assert.equal(draftCopy.additionalCosts, repeat.additionalCosts);
    assert.deepEqual(draftCopy.sessions, []);
    const firstCopySession = ops(2, draftCopy, 'ops_session', {
      startsAt: date(176), endsAt: date(177), agenda: '가상 신규 기수 실습',
    });
    const nextCopy = ops(2, ops(2, firstCopySession, 'ops_session', {
      startsAt: date(200), endsAt: date(201), agenda: '가상 신규 기수 두 번째 실습',
    }), 'ops_publish');
    assert.equal(psql(`select count(*) from app_private.experience_members where cohort=${literal(nextCopy.id)}`), '0');
    assert.equal(psql(`select count(*) from app_private.experience_finance where cohort=${literal(nextCopy.id)}`), '0');
    assert.equal(psql(`select array_agg(user_id)::text from public.notifications where
      path=${literal('/experiences/' + nextCopy.id)} and title='저장한 활동의 새 기수가 열렸어요'`), '{' + account(12) + '}');
    assert.equal(follow(12, 'mine')[0].status, 'RECRUITING');
    assert.equal(follow(12, 'remove', { id: cohort }), true);
    assert.deepEqual(follow(12, 'mine'), []);

    assert.equal(quality().state, 'none');
    const scores = { fun: 5, welcome: 3, exchange: 4, host: 5, repeat: 2 };
    for (const user of [1, 3, 4, 5]) after(user, 'review', { ...scores, publish: false, review: '비공개 의견' });
    assert.deepEqual(quality(), { state: 'collecting', count: null, scores: null, reviews: [] });
    after(6, 'review', { ...scores, publish: true, review: '모두가 규칙을 먼저 연습했어요.' });
    assert.deepEqual(quality(), { state: 'ready', count: 5, scores, reviews: ['모두가 규칙을 먼저 연습했어요.'] });
    assert.equal(after(2, 'operator_quality', { cohort }).repeatRate, 0);
    rejected(() => after(3, 'operator_quality', { cohort }), /운영 권한/);
    after(6, 'delete_review');
    assert.equal(quality().state, 'collecting');

    assert.equal(psql("select app_private.demand_matches_area('서대문구','마포구',true)"), 't');
    assert.equal(psql("select app_private.demand_matches_area('서대문구','마포구',false)"), 'f');
    assert.equal(psql("select app_private.demand_matches_area('서대문구','부산광역시 중구',true)"), 'f');
    const wish = { activity: 'climbing', region: '마포구', slot: 'WEEKEND_AM', budget: 25000,
      beginner: true, frequency: 'ONCE', nearby: false };
    for (const user of [1, 3, 4, 5]) assert.equal(demand(user, 'save', wish), true);
    assert.deepEqual(demand(2, 'provider', { partner: gym.id }), []);
    assert.equal(demand(6, 'save', wish), true);
    assert.equal(demand(6, 'save', wish), true);
    assert.equal(demand(6, 'mine').length, 1);
    assert.deepEqual(demand(2, 'provider', { partner: gym.id }).map(({ activity, slot, count, budgetFrom }) =>
      [activity, slot, count, budgetFrom]), [['climbing', 'WEEKEND_AM', 5, 20000]]);
    rejected(() => demand(3, 'provider', { partner: gym.id }), /공급자 권한/);
    const saturday = new Date(Date.now() + 10 * 86_400_000);
    saturday.setUTCHours(1, 0, 0, 0);
    while (saturday.getUTCDay() !== 6) saturday.setUTCDate(saturday.getUTCDate() + 1);
    const draft = create(2, gym.id, 'IMMEDIATE', 0, { format: 'DROP_IN', capacity: 12, opensAt: date(73),
      closesAt: new Date(saturday.getTime() - 10_800_000).toISOString() });
    demand(6, 'withdraw', wish);
    assert.deepEqual(demand(2, 'provider', { partner: gym.id }), []);
    const supplied = ops(2, ops(2, draft, 'ops_session', { startsAt: saturday.toISOString(),
      endsAt: new Date(saturday.getTime() + 3_600_000).toISOString(), agenda: '가상 주말 입문' }), 'ops_publish');
    psql(`begin; ${guard} select app_private.deliver_experience_wishes(${literal(supplied.id)}); commit;`);
    assert.equal(psql(`select count(*) from public.notifications where path=${literal('/experiences/' + supplied.id)}
      and title='희망 활동의 새 일정이 열렸어요'`), '4');
    assert.equal(psql(`select count(*) from app_private.experience_members where cohort=${literal(supplied.id)}`), '0');

    const lunchWish = { ...wish, slot: 'WEEKDAY_LUNCH', budget: 10000 };
    const lunch = new Date(Date.now() + 12 * 86_400_000);
    lunch.setUTCHours(2, 0, 0, 0);
    while ([0, 6].includes(lunch.getUTCDay())) lunch.setUTCDate(lunch.getUTCDate() + 1);
    const start = lunch.toISOString();
    const end = new Date(lunch.getTime() + 5_400_000).toISOString();
    for (const user of [1, 3, 4, 5]) assert.equal(demand(user, 'save', lunchWish), true);
    assert.deepEqual(demand(2, 'provider', { partner: gym.id }), []);
    for (let attempt = 0; attempt < 2; attempt++) assert.equal(demand(6, 'save', lunchWish), true);
    assert.deepEqual(demand(2, 'provider', { partner: gym.id }).map(({ slot, count, budgetFrom }) => [slot, count, budgetFrom]),
      [['WEEKDAY_LUNCH', 5, 10000]]);
    rejected(() => demand(0, 'provider', { partner: gym.id }), /인증|permission denied/i);
    assert.equal(psql(`select array[app_private.demand_matches_slot('WEEKDAY_AM',${literal(start)}),
      app_private.demand_matches_slot('WEEKDAY_LUNCH',${literal(start)}),
      app_private.demand_matches_slot('WEEKDAY_AFTERNOON',${literal(start)}::timestamptz + interval '3 hours')]`), '{f,t,t}');
    assert.equal(query(0, 'detail', supplied.id).additionalCosts, null);
    const terms = { format: 'DROP_IN', closesAt: new Date(lunch.getTime() - 10_800_000).toISOString(),
      additionalCosts: '음료 약 5천 원 별도' };
    rejected(() => create(2, gym.id, 'PAYMENT', 10000, { ...terms, additionalCosts: [] }), /비용/);
    const lunchDraft = create(2, gym.id, 'PAYMENT', 10000, terms);
    assert.equal(lunchDraft.additionalCosts, terms.additionalCosts);
    rejected(() => ops(3, lunchDraft, 'ops_update', { ...terms, additionalCosts: '비용 없음' }), /권한/);
    const lunchProgram = ops(2, ops(2, lunchDraft, 'ops_session', { startsAt: start, endsAt: end, agenda: '가상 평일 점심 입문' }), 'ops_publish');
    const { additionalCosts, price, nextStartsAt, nextEndsAt, sessionCount } = query(0, 'detail', lunchProgram.id);
    assert.deepEqual([additionalCosts, price, sessionCount], [terms.additionalCosts, 10000, 1]);
    assert.equal(Date.parse(nextStartsAt), Date.parse(start));
    assert.equal(Date.parse(nextEndsAt), Date.parse(end));
    psql(`begin; ${guard} select app_private.deliver_experience_wishes(${literal(lunchProgram.id)}); commit;`);
    assert.equal(psql(`select count(*) from public.notifications where path=${literal('/experiences/' + lunchProgram.id)}
      and title='희망 활동의 새 일정이 열렸어요'`), '5');
    console.log('PASS 안전 소그룹 편성, 신고·격리, 실제 참석 검색, 상호 관심과 새 공동 활동, 익명 품질, 희망 수요·알림과 비용');
  } else if (mode === 'activity-connections') {
    const connection = (user, action, body) => call(user, 'activity_connections', action, body);
    const joint = (user, action, body) => call(user, 'joint_experience', action, body);
    const baseTime = Date.now();
    const slot = (hours) => new Date(baseTime + hours * 3_600_000).toISOString();
    const programAt = (hours, capacity = 10) => {
      const draft = create(2, gym.id, 'IMMEDIATE', 0, { format: 'DROP_IN', capacity, closesAt: slot(hours - 3) });
      return ops(2, ops(2, draft, 'ops_session', {
        startsAt: slot(hours), endsAt: slot(hours + 1), agenda: '가상 안내',
      }), 'ops_publish');
    };
    const first = programAt(24);
    const second = programAt(72, 2);
    const third = programAt(96, 2);
    const matchedProgram = programAt(144);
    const context = { scope: 'program', context: first.id };
    const expose = (person, event, enabled = true) => call(person, 'discovery_preview', 'set',
      { scope: 'program', id: event.id, enabled });
    addScenarioUsers([31, 32, 33, 34, 35]);
    for (const user of [1, 2, 3, 4, 31, 32, 33, 34, 35]) {
      psql(`update public.private_user_data set birth_date=current_date-interval '25 years', age_tolerance=3
        where user_id=${literal(account(user))};`);
      people(user, 'save_settings', preferences);
    }
    for (const user of [2, 3, 4, 31, 32, 33, 34, 35]) {
      assert.equal(ops(user, first, 'apply').membership.state, 'CONFIRMED');
      assert.equal(ops(user, first, 'preview', { enabled: true }).membership.state, 'CONFIRMED');
      if (user !== 35) assert.equal(expose(user, first), true);
    }
    for (const [event, participant] of [[second, 2], [third, 1]]) {
      ops(participant, event, 'apply');
      ops(participant, event, 'preview', { enabled: true });
      expose(participant, event);
    }
    const anonymousFacts = sqlCall(0, null, `public.activity_card_facts(array[${literal(first.id)}::uuid])`);
    assert.equal(anonymousFacts[0].confirmed, 8);
    assert.equal(anonymousFacts[0].publicCount, 7);
    assert.equal(anonymousFacts[0].ageDistribution, null);
    assert.equal(anonymousFacts[0].peerMatch, false);
    const draft = create(2, gym.id);
    psql(`update app_private.experience_programs set venue='망원한강공원' where id in
      (select program from app_private.experience_cohorts where id in (${literal(program.id)}, ${literal(draft.id)}));`);
    const listContext = (user) => sqlCall(user, null, `public.activity_list_context(
      array[${literal(program.id)},${literal(draft.id)},${literal(first.id)}]::uuid[],
      array['00000000-0000-4000-8000-000000000000']::uuid[])`);
    rejected(() => listContext(0), /permission denied/);
    assert.deepEqual(listContext(999), []);
    const [nearby, ...other] = listContext(1);
    assert.deepEqual(other, []);
    assert.equal(nearby.id, program.id);
    assert.equal(nearby.scope, 'program');
    assert.equal(nearby.mock, true);
    assert.ok(Number.isFinite(nearby.km) && nearby.km >= 0);
    assert.deepEqual(Object.keys(nearby).sort(), ['active30', 'id', 'km', 'mock', 'scope']);
    rejected(() => connection(0, 'board', context), /permission denied/);
    rejected(() => psql('begin; set local role authenticated; select * from app_private.monthly_activity_connection_metrics; rollback;'), /permission denied/);
    assert.equal(psql('select count(*) from app_private.monthly_activity_connection_metrics;'), '0');
    const initial = connection(1, 'board', { ...context, minAge: 25, maxAge: 25 });
    assert.equal(initial.people.length, 7);
    assert.equal(initial.recommended.length, 4);
    assert.ok(initial.people.every(({ id, age }) => id !== account(35) && age === 25));
    assert.equal(connection(1, 'board', { ...context, maxAge: 23 }).people.length, 0);
    assert.equal(connection(1, 'save', { ...context, peer: account(2), enabled: true }), true);
    assert.deepEqual(connection(1, 'board', context).saved.map(({ id }) => id), [account(2)]);
    rejected(() => connection(1, 'introduce', { ...context, peer: account(2), text: '검사용 질문' }), /보낼 수 없/);
    for (const user of [1, 2, 3, 4, 31]) assert.equal(connection(user, 'set_settings', { enabled: true }), true);
    assert.equal(connection(1, 'post', { ...context, text: '준비물이 있나요?' }), true);
    const post = connection(2, 'conversation', context).posts[0];
    assert.equal(post.role, '관심자');
    assert.equal(query(1, 'detail', first.id).membership, null);
    const announcement = '운영 공지 · 실내 운동화를 가져오세요.';
    ops(2, first, 'ops_announce', { announcement });
    assert.ok(!connection(1, 'program_notices').some(({ id }) => id === first.id),
      'A visitor without an active application cannot see this program notice');
    const notice = connection(2, 'program_notices').find(({ id }) => id === first.id);
    assert.equal(notice.announcement, announcement);
    assert.equal(notice.state, 'CONFIRMED');
    assert.equal(Date.parse(notice.nextStartsAt), Date.parse(slot(24)));
    assert.ok(!JSON.stringify(notice).includes(post.text), 'An attendee post is never an official announcement');

    const intro = (user, target, room = context) => connection(user, 'introduce', { ...room, peer: account(target), text: '활동에 관한 메시지', source: 'activity_detail' });
    const invitation = intro(1, 2);
    const matchedFriends = (user) => connection(user, 'matched_friends');
    const privateRoom = { scope: 'private', context: invitation.id };
    assert.deepEqual(matchedFriends(1), [], 'Private saves and pending requests do not create friends');
    rejected(() => connection(1, 'conversation', privateRoom), /열 수 없는/);
    const observe = (user, action, body) => call(user, 'product_observation', action, body);
    for (const user of [0, 1, 3]) observe(user, 'interest_received', { id: invitation.id });
    assert.equal(psql(`select engagement_seen_at is null from app_private.activity_introductions where id=${literal(invitation.id)};`), 't');
    assert.equal(observe(2, 'interest_received', { id: invitation.id }), true);
    assert.equal(observe(2, 'post_activity_action_selected', { source: 'activity_completed', choice: 'next', id: invitation.id }), false);
    assert.equal(observe(2, 'interest_composer_opened', { source: 'invalid' }), false);
    for (let repeat = 0; repeat < 2; repeat++) assert.equal(observe(1, 'interest_composer_opened', { source: 'activity_detail' }), true);
    assert.equal(psql(`select count(*) from app_private.social_engagement_observations
      where viewer=${literal(account(1))} and event='interest_composer_opened' and fixture;`), '1');
    assert.equal(connection(2, 'accept', { id: invitation.id }).state, 'ACCEPTED');
    assert.equal(psql(`select engagement_source from app_private.activity_introductions where id=${literal(invitation.id)}
      and engagement_seen_at is not null and engagement_accepted_at is not null;`), 'activity_detail');
    const [match] = matchedFriends(1);
    assert.deepEqual([match.id, match.introductionId, match.chatId, match.jointAllowed],
      [account(2), invitation.id, invitation.id, true]);
    assert.deepEqual(matchedFriends(2).map(({ id }) => id), [account(1)]);
    assert.deepEqual(matchedFriends(3), []);
    const matchedOptions = { peer: account(2), cohort: matchedProgram.id, version: matchedProgram.version,
      scope: 'matched', scopeId: invitation.id };
    assert.equal(joint(1, 'recommend', matchedOptions)[0].program.id, matchedProgram.id);
    const matchedRequest = joint(1, 'request', { ...matchedOptions, mode: 'PREFERRED' });
    const matchedRequestInbox = joint(2, 'list', {}).find(({ id }) => id === matchedRequest.id);
    assert.ok(matchedRequestInbox.venue);
    assert.equal(Date.parse(matchedRequestInbox.startsAt), Date.parse(slot(144)));
    assert.ok(Object.hasOwn(matchedRequestInbox, 'photo'));
    assert.equal(joint(2, 'decline', { id: matchedRequest.id }).state, 'DECLINED');
    rejected(() => connection(3, 'conversation', privateRoom), /열 수 없는/);
    assert.equal(connection(2, 'post', { ...privateRoom, text: '당일에 인사해요.' }), true);
    assert.equal(connection(1, 'conversation', privateRoom).posts.length, 1);
    const [chat] = connection(1, 'private_chats');
    assert.equal(chat.id, invitation.id);
    assert.equal(chat.lastMessage, '당일에 인사해요.');
    assert.ok(chat.lastMessageAt && !Object.hasOwn(chat, 'unread'));
    assert.equal(connection(2, 'conversation', context).posts.length, 1);
    assert.equal(connection(1, 'report_post', { ...privateRoom, id: connection(1, 'conversation', privateRoom).posts[0].id,
      text: '검사용 신고' }), true);
    const report = psql(`select id from public.reports where reporter=${literal(account(1))} and reason='검사용 신고';`);
    rejected(() => connection(1, 'report_evidence', { id: report }), /관리자/);
    assert.equal(connection(30, 'report_evidence', { id: report }), '당일에 인사해요.');
    rejected(() => intro(1, 2, { ...context, context: second.id }), /주고받은/);
    rejected(() => intro(2, 1, { ...context, context: third.id }), /주고받은/);
    expose(2, first, false);
    rejected(() => connection(1, 'conversation', privateRoom), /열 수 없는/);
    assert.deepEqual(matchedFriends(1), [], 'Withdrawal of program disclosure hides the relation');
    assert.deepEqual(connection(1, 'private_chats'), []);
    const afterWithdrawal = connection(1, 'board', context);
    assert.equal(afterWithdrawal.saved.length, 0);
    assert.equal(afterWithdrawal.publicCount, 6);
    assert.equal(sqlCall(0, null, `public.activity_card_facts(array[${literal(first.id)}::uuid])`)[0].publicCount, 6);
    expose(2, first);
    assert.equal(connection(1, 'withdraw', { id: invitation.id }).state, 'WITHDRAWN');
    assert.deepEqual(matchedFriends(1).map(({ id, chatId, jointAllowed }) => [id, chatId, jointAllowed]),
      [[account(2), null, false]], 'Mutual acceptance survives chat closure without chat access');
    assert.deepEqual(connection(1, 'private_chats'), []);
    rejected(() => joint(1, 'recommend', matchedOptions), /함께할 수 있는/);
    rejected(() => connection(2, 'conversation', privateRoom), /열 수 없는/);
    const declined = intro(1, 3);
    assert.equal(connection(3, 'decline', { id: declined.id }).state, 'DECLINED');
    rejected(() => intro(1, 3), /주고받은/);
    intro(1, 4);
    rejected(() => intro(1, 31), /하루에 3개/);
    for (const user of [31, 32]) intro(user, 2, { ...context, context: second.id });
    rejected(() => intro(33, 2, { ...context, context: second.id }), /수신 한도/);
    assert.equal(connection(2, 'block_post', { ...context, id: post.id }), true);
    assert.equal(connection(2, 'conversation', context).posts.length, 0);
    assert.deepEqual(matchedFriends(1), []);
    assert.deepEqual(matchedFriends(2), []);

    const jointOptions = { peer: account(2), cohort: second.id, version: second.version, scope: 'program', scopeId: second.id };
    assert.equal(joint(3, 'recommend', jointOptions)[0].recipientRegistered, true);
    rejected(() => joint(3, 'request', { ...jointOptions, mode: 'REQUIRED' }), /모집 상태/);
    const decline = joint(3, 'request', { ...jointOptions, mode: 'PREFERRED' });
    assert.equal(joint(2, 'decline', { id: decline.id }).state, 'DECLINED');
    rejected(() => joint(3, 'request', { ...jointOptions, mode: 'PREFERRED' }), /이미 이 참가자에게/);
    assert.equal(query(3, 'detail', second.id).membership, null);
    const request = joint(4, 'request', { ...jointOptions, mode: 'PREFERRED' });
    assert.equal(joint(2, 'accept', { id: request.id }).state, 'CONFIRMED');
    assert.deepEqual(matchedFriends(4), [], 'Only accepting a joint request does not create a matching relation');
    assert.equal(joint(2, 'withdraw', { id: request.id }).state, 'WITHDRAWN');
    assert.equal(query(2, 'detail', second.id).membership.state, 'CONFIRMED');
    assert.equal(query(4, 'detail', second.id).membership.state, 'CONFIRMED');
    clock(slot(32));
    assert.ok(!connection(2, 'program_notices').some(({ id }) => id === first.id), 'Past program notices expire');
    assert.equal(psql('select count(*) from app_private.monthly_activity_connection_metrics;'), '0');
    console.log('PASS 활동별 공개 철회, 비공개 대화, 한도, 동일 쌍 재접근, 신고 근거, 차단 및 독립 공동 참여');
  } else if (mode === 'joint-business') {
    const joint = (user, action, body) => call(user, 'joint_experience', action, body);
    const preview = (user, action, enabled) => call(user, 'discovery_preview', action, { scope: 'program', id: program.id, enabled });
    const business = (user, action, body) => call(user, 'partner_business', action, { partner: gym.id, ...body });
    const apply = (user) => ops(user, program, 'apply');
    const recommend = (body = {}) => joint(1, 'recommend', { scope: 'global', peer: account(2), ...body });
    assert.ok(recommend().some((entry) => entry.program.id === program.id));
    assert.ok(!recommend({ budget: 11999 }).some((entry) => entry.program.id === program.id));
    assert.ok(!recommend({ to: date(1) }).some((entry) => entry.program.id === program.id));
    const command = { peer: account(2), cohort: program.id, version: program.version, mode: 'REQUIRED', scope: 'global' };
    const request = joint(1, 'request', { ...command, source: 'home', entry: 'person' });
    assert.equal(request.state, 'PENDING');
    assert.equal(query(2, 'detail', program.id).membership, null);
    rejected(() => joint(1, 'accept', { id: request.id }), /상태/);
    rejected(() => joint(3, 'accept', { id: request.id }), /확인/);
    rejected(() => joint(2, 'request', { ...command, peer: account(1) }), /이미/);
    assert.equal(joint(2, 'accept', { id: request.id }).state, 'ACCEPTED');
    assert.equal(joint(2, 'accept', { id: request.id }).state, 'ACCEPTED');
    assert.equal(psql(`select engagement_source||':'||engagement_entry from app_private.joint_experience_requests
      where id=${literal(request.id)} and engagement_accepted_at is not null;`), 'home:person');
    for (const user of [1, 2]) ops(2, program, 'ops_approve', { user: account(user) });
    ops(2, program, 'ops_payment', { user: account(1), amount: 12000 });
    assert.equal(query(1, 'detail', program.id).membership.state, 'PAYMENT_PENDING');
    assert.equal(summary(program.id).confirmed, 0);
    ops(2, program, 'ops_payment', { user: account(2), amount: 12000 });
    assert.equal(summary(program.id).confirmed, 2);
    assert.equal(joint(1, 'list', {})[0].state, 'CONFIRMED');
    const scoped = () => people(3, 'search', { scope: 'program', scopeId: program.id, person: account(2) });
    ops(2, program, 'preview', { enabled: true });
    assert.ok(!scoped().some((entry) => entry.id === account(2)));
    assert.equal(preview(2, 'set', true), true);
    assert.ok(scoped().some((entry) => entry.id === account(2)));
    assert.equal(preview(2, 'set', false), false);
    assert.ok(!scoped().some((entry) => entry.id === account(2)));
    const recruitmentFixture = readFileSync(new URL('../e2e/recruitment-fixtures.sql', import.meta.url), 'utf8');
    psql(recruitmentFixture);
    const group = '20000000-0000-4000-8000-000000000621';
    const community = () => people(2, 'search', { scope: 'community', scopeId: group, person: account(1) });
    const reveal = (enabled) => call(1, 'discovery_preview', 'set', { scope: 'community', id: group, enabled });
    assert.deepEqual(community(), []);
    assert.equal(reveal(true), true);
    assert.equal(community()[0]?.id, account(1));
    assert.equal(reveal(false), false);
    assert.deepEqual(community(), []);
    const partnerB = supply(3, 'HOST');
    review(partnerB, 'APPROVED');
    rejected(() => business(3, 'list', {}), /권한/);
    rejected(() => business(2, 'terms', { basisPoints: 1000, evidence: '계약 시험' }), /권한/);
    business(30, 'terms', { basisPoints: 1000, evidence: '계약 시험' });
    const report = { cohort: program.id, user: account(1), source: 'PROGRAM', evidence: '최초 유입 확인' };
    business(2, 'report', report);
    rejected(() => business(2, 'report', report), /duplicate key/);
    const records = () => business(2, 'list', {}).records;
    const id = records()[0].id;
    const record = (user, event, amount) => business(user, 'record', { id, event, amount, evidence: event + ' 확인 번호' });
    rejected(() => record(2, 'NEW'), /권한/);
    rejected(() => business(30, 'record', { partner: partnerB.id, id, event: 'NEW', evidence: '확인 번호' }), /유입 기록/);
    record(30, 'NEW');
    record(30, 'REGISTERED', 100000);
    assert.equal(records()[0].due, 10000);
    record(30, 'FEE_CONFIRMED');
    record(30, 'FEE_RECEIVED', 10000);
    record(30, 'RENEWED', 90000);
    record(30, 'REFUNDED', 25000);
    assert.equal(records()[0].due, 7500);
    assert.equal(records()[0].receipts, 10000);
    record(30, 'FEE_RETURNED', 2500);
    assert.equal(records()[0].receipts, 7500);
    assert.equal(records()[0].renewals, 1);
    assert.equal(business(2, 'list', {}).summary.gross, 0);
    joint(1, 'withdraw', { id: request.id });
    assert.equal(query(2, 'detail', program.id).membership.payment, 'REFUND_PENDING');
    ops(2, program, 'ops_refund', { user: account(1) });
    assert.equal(apply(1).membership.state, 'APPROVAL_PENDING');
    ops(2, program, 'ops_approve', { user: account(1) });
    ops(2, program, 'ops_payment', { user: account(1), amount: 12000 });
    assert.equal(query(1, 'detail', program.id).membership.state, 'CONFIRMED');
    console.log('PASS joint consent, separate approval and payment, public preview withdrawal, supplier isolation, fee and refund, independent retry');
  } else {
    assert.equal(query(0, 'detail', program.id).partnerName, gym.name);
    assert.deepEqual(query(0, 'detail', program.id).people, []);
    const club = supply(3, 'HOST');
    review(club, 'NEEDS_CHANGES');
    assert.equal(partner(3, 'resubmit', { id: club.id, name: club.name, region: '마포구',
      introduction: '가상 동호회 소개', contact: '가상 연락처' }).status, 'PENDING');
    review(club, 'APPROVED');
    assert.equal(query(3, 'ops_detail', program.id), null);
    assert.deepEqual(query(3, 'ops_list'), []);
    rejected(() => ops(3, program, 'ops_close'), /권한/);
    const setRole = (user, role) => partner(2, 'member', { id: gym.id, user: account(user), role });
    setRole(4, 'INSTRUCTOR');
    setRole(3, 'OPERATOR');
    assert.equal(query(3, 'ops_detail', program.id, 'operator-detail').operatorRole, 'OPERATOR');
    const instructor = query(4, 'ops_detail', program.id);
    assert.equal(instructor.operatorRole, 'INSTRUCTOR');
    assert.ok(!instructor.roster.some((m) => 'amount' in m));
    rejected(() => ops(4, program, 'ops_close'), /권한/);
    rejected(() => ops(4, program, 'ops_payment', { user: account(1), amount: 12000 }), /권한/);
    const apply = (who) => ops(who, program, 'apply', {}, 'apply');
    assert.equal(apply(1).membership.state, 'APPROVAL_PENDING');
    assert.equal(summary(program.id).applicants, 1);
    const pay = () => ops(3, program, 'ops_payment', { user: account(1), amount: 12000 }, 'payment');
    rejected(pay, /결제|참가/);
    ops(3, program, 'ops_approve', { user: account(1) }, 'approve');
    assert.equal(query(1, 'detail', program.id).membership.state, 'PAYMENT_PENDING');
    pay();
    assert.equal(query(1, 'detail', program.id).membership.state, 'CONFIRMED');
    assert.equal(summary(program.id).confirmed, 1);
    assert.equal(summary(program.id).ageBands, null);
    assert.equal(apply(2).membership.state, 'APPROVAL_PENDING');
    ops(2, program, 'ops_reject', { user: account(2) });
    assert.equal(query(2, 'detail', program.id).membership.state, 'REJECTED');
    assert.deepEqual(people(3, 'search', { scope: 'program', scopeId: program.id }), []);
    const invite = ops(2, schedule(2, create(2, gym.id, 'INVITE', 0)), 'ops_publish');
    assert.equal(query(0, 'detail', invite.id), null);
    rejected(() => ops(2, invite, 'ops_invite', { user: account(1) }), /같은 시간/);
    ops(2, invite, 'ops_invite', { user: account(4) });
    assert.equal(query(4, 'detail', invite.id).membership.state, 'OFFERED');
    assert.equal(ops(4, invite, 'accept').membership.state, 'CONFIRMED');
    assert.equal(apply(3).membership.state, 'APPROVAL_PENDING');
    ops(2, program, 'ops_approve', { user: account(3) }, 'approve');
    ops(2, program, 'ops_payment', { user: account(3), amount: 12000 }, 'payment');
    setRole(3, null);
    assert.equal(query(3, 'ops_detail', program.id), null);
    assert.ok(query(0, 'catalog', undefined, 'public-catalog').some((entry) => entry.id === program.id));
    review(gym, 'SUSPENDED');
    assert.equal(query(0, 'detail', program.id), null);
    assert.equal(summary(program.id), null);
    assert.equal(query(4, 'ops_detail', program.id), null);
    assert.equal(query(1, 'detail', program.id).membership.state, 'CONFIRMED');
    assert.equal(review(gym, 'APPROVED').status, 'APPROVED');
    for (const user of [1, 3]) write(user, 'preview', { id: program.id, enabled: true });
    const scoped = { scope: 'program', scopeId: program.id };
    assert.ok(people(1, 'search', scoped).some((entry) => entry.id === account(3)));
    assert.deepEqual(people(1, 'search', { ...scoped, activeOnly: true }), []);
    const firstSession = program.sessions[0];
    ops(2, program, 'ops_close');
    clock(firstSession.endsAt);
    for (const user of [1, 3]) ops(4, program, 'ops_attend', { user: account(user), session: firstSession.id }, 'attend');
    assert.equal(summary(program.id).active30, 2);
    assert.equal(summary(program.id).attended, 2);
    assert.ok(people(1, 'search', { ...scoped, activeOnly: true }).some((entry) => entry.id === account(3)));
    assert.ok(people(1, 'search', { scope: 'attended', scopeId: firstSession.id }).some((entry) => entry.id === account(3)));
    clock(null);
    console.log('PASS supplier review, tenant roles and revocation, approval and payment, invitation and suspended visibility');

    const matches = people(1, 'search', { query: '김서윤', purpose: 'friend' }, 'global-people');
    assert.ok(matches.some((row) => row.id === account(2) && row.direct.includes('friend')));
    assert.deepEqual(people(1, 'search', { person: account(2), region: '범위 외 지역' }), []);
    people(1, 'save', { person: account(2), enabled: true });
    assert.equal(people(1, 'search', { scope: 'saved' })[0].id, account(2));
    const starts = psql("select (date_trunc('day',app_private.clock() at time zone 'Asia/Seoul')+interval '2 days 13 hours') at time zone 'Asia/Seoul';");
    const terms = { direct: true, agreed: true, people: [account(2)], activity: 'coffee', purpose: 'friend', open: false,
      startsAt: new Date(starts).toISOString(), endsAt: new Date(Date.parse(starts) + 3600000).toISOString(),
      venueId: 'mangwon', budget: 0, requestId: randomUUID() };
    rejected(() => direct(1, 'create', { ...terms, agreed: false }), /1:1/);
    rejected(() => direct(1, 'create', { ...terms, purpose: 'dating' }), /조건/);
    rejected(() => direct(1, 'create', { ...terms, open: true }), /1:1/);
    const sent = direct(1, 'create', terms, 'direct-create');
    assert.equal(sent.status, 'PROPOSED');
    assert.equal(sent.canChat, false);
    assert.equal(sent.minPeople, 2);
    assert.equal(direct(1, 'create', terms).id, sent.id);
    rejected(() => direct(1, 'create', { ...terms, requestId: randomUUID() }), /하루/);
    const key = { id: sent.id, version: sent.version };
    assert.equal(direct(3, 'detail', key), null);
    rejected(() => direct(2, 'accept', { ...key, agreed: false }), /조건/);
    const accepted = direct(2, 'accept', { ...key, agreed: true }, 'direct-accept');
    assert.equal(accepted.status, 'CONFIRMED');
    const edited = direct(1, 'edit', { ...terms, ...key, budget: 1000 });
    assert.equal(edited.status, 'PROPOSED');
    assert.equal(direct(2, 'detail', key).myConsent, false);
    rejected(() => direct(2, 'accept', { ...key, agreed: true }), /변경/);
    const newKey = { ...key, version: edited.version };
    assert.equal(direct(2, 'accept', { ...newKey, agreed: true }).status, 'CONFIRMED');
    clock(terms.startsAt);
    for (const actor of [1, 2]) {
      const { nonce } = direct(actor, 'challenge', newKey);
      assert.equal(direct(actor, 'checkin', { ...newKey, nonce, measuredAt: new Date().toISOString(),
        lat: 37.5539, lon: 126.8959, accuracy: 8 }).status, 'CHECKED_IN');
      assert.equal(direct(actor, 'detail', newKey).verified, actor === 2);
    }
    assert.ok(people(1, 'search', { scope: 'friends' }).some((entry) => entry.id === account(2)));
    clock(new Date(Date.parse(terms.endsAt) + 3_600_000).toISOString());
    for (const actor of [1, 2]) assert.equal(call(actor, 'v7_relationship', 'group_interest', { ...newKey, enabled: true }), null);
    console.log('PASS purpose consent, fixed pair, cooldown, idempotency, stale edits, both check-ins and verified friends');

    clock(null);
    const addSession = (draft, hours) => ops(2, draft, 'ops_session', {
      startsAt: date(hours), endsAt: date(hours + 1), agenda: '가상 등반 연습',
    });
    if (!measuring) {
      for (const [user, region] of [[1, '마포구'], [3, '광진구'], [4, '마포구']]) write(user, 'wish', { activity: 'climbing', region });
      psql(`update public.private_user_data set notifications_enabled=false where user_id=${literal(account(4))};`);
      const scheduled = ops(2, addSession(create(2, gym.id, 'IMMEDIATE', 0, {
        format: 'TRIAL', opensAt: date(2),
      }), 18), 'ops_publish');
      const recipients = (id) => psql(`select user_id from public.notifications
        where title='희망 활동의 새 일정이 열렸어요' and path=${literal('/experiences/' + id)};`);
      assert.equal(recipients(scheduled.id), '');
      clock(date(3));
      for (let attempt = 0; attempt < 2; attempt++) psql(`select app_private.deliver_experience_wishes(${literal(scheduled.id)});`);
      assert.equal(recipients(scheduled.id), account(1));
      clock(null);
      rejected(() => psql('begin; set local role authenticated; select * from app_private.monthly_voluntary_reunions; rollback;'), /permission denied/);
      assert.equal(psql('select count(*) from app_private.monthly_voluntary_reunions;'), '0');
      assert.equal(psql(`begin;
        update app_private.experience_programs set fixture=false where id=(select program from app_private.experience_cohorts where id=${literal(program.id)});
        update app_private.experience_sessions set starts_at=starts_at-interval '7 days',ends_at=ends_at-interval '7 days' where id=${literal(firstSession.id)};
        insert into app_private.experience_attendance(session,uid,source) values
          (${literal(firstSession.id)},${literal(account(2))},'HOST');
        update public.identity_verifications set provider='verification-test' where user_id in (${literal(account(1))},${literal(account(2))});
        select users from app_private.monthly_voluntary_reunions;
        rollback;`), '2');
      console.log('PASS scheduled wish delivery, regional and notification consent, voluntary reunion privacy and verified participants');
    }
    const trial = ops(2, addSession(create(2, gym.id, 'IMMEDIATE', 0, { format: 'TRIAL' }), 18), 'ops_publish');
    if (!measuring) {
      const sharedView = { cohort: trial.id, source: 'share' };
      assert.equal(call(0, 'product_observation', 'search'), false);
      assert.equal(call(0, 'product_observation', 'detail', sharedView), true);
      assert.equal(call(1, 'product_observation', 'detail', sharedView), true);
      for (let replay = 0; replay < 2; replay++) assert.equal(call(1, 'product_observation', 'search'), true);
      assert.equal(psql(`select views from app_private.experience_detail_daily where cohort=${literal(trial.id)} and fixture and shared;`), '2');
      assert.equal(psql(`select uid from app_private.experience_shared_entries where cohort=${literal(trial.id)} and fixture;`), account(1));
      assert.equal(psql('select uid from app_private.first_discovery_searches where fixture;'), account(1));
      rejected(() => psql('begin; set local role anon; select * from app_private.experience_detail_daily; rollback;'), /permission denied/);
      assert.equal(psql('select count(*) from app_private.monthly_shared_participation;'), '0');
    }
    for (const user of [1, 3]) {
      assert.equal(ops(user, trial, 'apply').membership.state, 'CONFIRMED');
      write(user, 'preview', { id: trial.id, enabled: true });
    }
    assert.ok(people(1, 'search', { scope: 'program', scopeId: trial.id }).some(({ id }) => id === account(3)));
    const trialSession = trial.sessions[0];
    ops(2, trial, 'ops_close');
    clock(trialSession.endsAt);
    for (const user of [1, 3]) {
      ops(4, trial, 'ops_attend', { user: account(user), session: trialSession.id });
    }
    for (const [user, peer] of [[1, 3], [3, 1]]) {
      write(user, 'after_choice', { id: trialSession.id, peer: account(peer), enabled: true });
      write(user, 'preference', { id: trialSession.id, activity: 'climbing', from: date(48), to: date(120),
        budget: 0, style: 'CONTINUE', mode: 'REQUIRED', peer: account(peer) });
    }
    const followup = ops(2, addSession(addSession(create(2, gym.id, 'AFTER_TRIAL', 0, {
      format: 'FOLLOWUP', source: trial.id, opensAt: date(17), closesAt: date(32),
    }), 72), 96), 'ops_publish');
    assert.equal(query(0, 'detail', followup.id), null);
    if (!measuring) assert.equal(call(0, 'product_observation', 'detail', { cohort: followup.id, source: 'share' }), false);
    rejected(() => ops(2, followup, 'ops_offer', { users: [account(1)] }), /필수 공동 참여/);
    ops(2, followup, 'ops_offer', { users: [account(1), account(3)] }, 'followup-offer');
    ops(1, followup, 'accept');
    assert.notEqual(query(1, 'detail', followup.id).membership.state, 'CONFIRMED');
    assert.equal(ops(3, followup, 'accept').membership.state, 'CONFIRMED');
    assert.equal(query(1, 'detail', followup.id).membership.state, 'CONFIRMED');
    console.log('PASS facility trial, scoped discovery, verified attendance, mutual choice and follow-up enrollment');

    if (measuring) {
      clock(trialSession.endsAt);
      const popular = mode === 'benchmark-scaled' ? psql(`select m.cohort from app_private.experience_members m
        group by m.cohort having count(*)=24 limit 1;`) : program.id;
      if (mode === 'benchmark-scaled') {
        assert.equal(summary(popular).active30, 24);
        assert.deepEqual(summary(popular).ageBands, ['20대', '30대']);
        assert.equal(summary(popular).genders.length, 2);
        assert.ok(summary(popular).ageDistribution.every((part) => part.endsWith('50–75%')));
        assert.ok(summary(popular).genderDistribution.every((part) => part.endsWith('50–75%')));
        assert.ok(query(0, 'catalog').length > 10);
      }
      for (let i = 0; i < 30; i++) {
        people(1, 'search', { query: '김서윤' }, 'global-people');
        people(1, 'search', {}, 'global-people-broad');
        people(1, 'search', { scope: 'program', scopeId: popular }, 'program-people');
        sqlCall(0, 'summary-read', `public.experience_summary(${literal(popular)})`);
        query(2, 'ops_list', undefined, 'operator-list');
        query(2, 'ops_detail', program.id, 'operator-detail');
        query(0, 'catalog', undefined, 'public-catalog');
        query(0, 'detail', program.id, 'anonymous-detail');
      }
      const sizes = psql(`select (select count(*) from public.profiles),(select count(*) from app_private.v82_partners),
        (select count(*) from app_private.v82_partners where kind='FACILITY'),(select count(*) from app_private.experience_programs),
        (select count(*) from app_private.experience_cohorts),(select count(*) from app_private.experience_sessions),
        (select count(*) from app_private.experience_members),(select count(*) from app_private.experience_attendance),
        (select count(*) from app_private.v7_proposals),(select count(*) from app_private.experience_choices);`).split('|').map(Number);
      console.log(JSON.stringify({ sizes, milliseconds: Array.from(readings, ([label, samples]) => {
        const ordered = samples.toSorted((a, b) => a - b);
        const at = (p) => ordered[Math.ceil(ordered.length * p) - 1];
        return { label, n: samples.length, p50: at(0.5), p95: at(0.95) };
      }) }));
    }
  }
} catch (failure) {
  if (failure.stderr) console.error(String(failure.stderr).trim());
  throw failure;
} finally {
  clock(null);
}
