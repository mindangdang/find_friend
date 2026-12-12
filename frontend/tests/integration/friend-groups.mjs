import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { relative } from 'node:path';
import { projectRoot } from '../../../scripts/local-db.mjs';
import { stackEnvironment } from '../../../scripts/local-env.mjs';

const mode = process.argv[2];
const prefix = mode?.startsWith('browser-') ? 'DONGNE_E2E' : 'DONGNE_TEST';
const setting = (key) => process.env[prefix + '_' + key];
const workdir = realpathSync(setting('STACK_DIR'));
const apiPort = setting('API_PORT');
const dbPort = setting('DB_PORT');
assert.ok(relative(projectRoot, workdir).startsWith('..'));
assert.deepEqual([apiPort, dbPort], prefix === 'DONGNE_E2E' ? ['61641', '61642'] : ['61631', '61632']);
const url = new URL(stackEnvironment({ workdir, apiPort, dbPort }).DB_URL);
const env = { ...process.env, PGHOST: url.hostname, PGPORT: url.port, PGUSER: decodeURIComponent(url.username),
  PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1) };
const args = ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'];
const run = (input, quiet = false) => execFileSync('psql', args, {
  input, env, encoding: 'utf8', stdio: ['pipe', 'pipe', quiet ? 'pipe' : 'inherit'],
}).trim();
const uid = (slot) => '10000000-0000-4000-8000-' + String(slot).padStart(12, '0');
const quote = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const as = (slot, sql) => `begin; set local role authenticated; set local request.jwt.claim.sub=${quote(uid(slot))}; ${sql}; commit;`;
const select = (rpc, action, body = {}) => `select public.${rpc}(${quote(action)},${quote(JSON.stringify(body))})`;
const rpc = (slot, name, action, body) => JSON.parse(run(as(slot, select(name, action, body))) || 'null');
const guard = "do $$begin assert app_private.mock() and exists(select 1 from app_private.local_fixture_authorization), 'Disposable fixtures required'; end$$;";
const profile = { consent: true, minAge: 19, maxAge: 40, km: 10, schedule: ['WEEKEND'],
  occupation: 'student', purpose: 'friend', budget: 10000, shareBasics: true, sharePhoto: true, disclosureConsent: true, receive: true };
const status = (slot) => rpc(slot, 'friend_group', 'status');
const wallet = (slot) => rpc(slot, 'friend_points', 'wallet');
const eligibleDemoProfile = () => run(`update public.profiles set gender='여성' where user_id=${quote(uid(1))};`);
const addCandidates = (slots) => run(`begin;
  create temp table spare on commit drop as
    select uid,slot,app_private.clock() verified_at
    from (values ${slots.map((slot) => `(${quote(uid(slot))}::uuid,${slot})`).join(',')}) u(uid,slot);
  insert into auth.users(id,aud,role) select uid,'authenticated','authenticated' from spare;
  insert into public.private_user_data(user_id,birth_date,terms_at,identity_at,face_at,status)
    select uid,(app_private.clock() at time zone 'Asia/Seoul')::date-interval '26 years',
      verified_at,verified_at,verified_at,'ACTIVE' from spare;
  insert into public.identity_verifications(user_id,provider,reference,verified_at)
    select uid,'mock','replacement-identity-'||slot,verified_at from spare;
  insert into public.face_verifications(user_id,provider,reference,verified_at,photo_path)
    select uid,'mock','replacement-face-'||slot,verified_at,'fixture:'||slot from spare;
  insert into public.profiles(user_id,nickname,gender,region,photo_path,bio)
    select uid,'테스트 후보'||slot,'여성','마포구','fixture:'||slot,'' from spare;
  insert into public.user_locations(user_id,point,region)
    select uid,app_private.points(126.917,37.556),'마포구' from spare;
  commit;`);
const prepare = () => {
  assert.equal(status(1).state, 'IDLE');
  eligibleDemoProfile();
  const interest = run('select min(id) from public.interests;');
  rejected(1, 'friend_group', 'join', { ...profile, interests: ['unknown'] }, '관심사');
  const joined = rpc(1, 'friend_group', 'join', { ...profile, interests: [interest, interest] });
  assert.equal(joined.state, 'WAITING');
  assert.deepEqual(joined.prefs.interests, [interest]);
  for (const slot of [2, 3, 4]) rpc(slot, 'friend_group', 'join', profile);
  assert.equal(rpc(1, 'friend_group', 'refresh').state, 'PROPOSED');
  const offer = status(1).offer;
  // Exercise upgrade behavior using a pending offer with terms that predate V11.3.
  run(`update app_private.friend_group_matches set activation_v113=false where id=${quote(offer)};
    update app_private.friend_group_queue set disclosure_at=null,share_photo=false,share_basics=(uid=${quote(uid(2))})
    where match=${quote(offer)};`);
  return offer;
};
const rejected = (slot, name, action, body, message) =>
  assert.throws(() => run(as(slot, select(name, action, body)), true), (error) => String(error.stderr).includes(message));
const concurrently = (input) => new Promise((resolve) => {
  const child = execFile('psql', args, { env }, (error, stdout) => resolve({ error, output: stdout.trim() }));
  child.stdin.end(input);
});

function engagementGroup(slots) {
  const interest = run('select min(id) from public.interests;');
  addCandidates(slots);
  for (const slot of slots) rpc(slot, 'friend_group', 'join', { ...profile, interests: [interest] });
  assert.equal(run('select app_private.friend_match_batch();'), '1');
  const offer = status(slots[0]);
  assert.equal(offer.engagement, null);
  for (const slot of slots) rpc(slot, 'friend_group', 'accept', { id: offer.offer });
  const group = status(slots[0]);
  assert.equal(group.engagement.state, 'TRIAL');
  assert.equal(group.identity.themeKey, interest);
  assert.equal(group.identity.interests.length, 1);
  assert.equal(Date.parse(group.engagement.deadline) - Date.parse(group.engagement.activatedAt), 48 * 60 * 60_000);
  for (const slot of slots) {
    for (const peer of status(slot).intro) rpc(slot, 'friend_group', 'review', { id: group.room, peer: peer.id });
  }
  return group;
}

function engagementAppointment(room, slots, id, hours) {
  const startsAt = run(`select app_private.clock()+make_interval(hours=>${hours});`);
  const create = { room, id, title: '함께하는 주말 산책', venue: '망원한강공원', budget: 0, minutes: 60, minimum: 3, options: [startsAt] };
  rpc(slots[0], 'friend_activity', 'propose', create);
  for (const slot of slots) rpc(slot, 'friend_activity', 'vote', { room, id, choices: [1] });
  assert.equal(rpc(slots[0], 'friend_group', 'activity_agreement', { id }), null);
  rpc(slots[0], 'friend_activity', 'confirm', { room, id, option: 1, venueId: 'mangwon' });
  return startsAt;
}

run(guard);
if (mode === 'benchmark' || mode === 'benchmark-socialing') {
  const dataset = readFileSync(new URL('friend-group-benchmark.sql', import.meta.url), 'utf8');
  const sizes = process.argv[3] ? process.argv.slice(3).map(Number) : [10, 30, 100, 500, 1000];
  assert.ok(sizes.every((size) => Number.isInteger(size) && size >= 10 && size <= 5000));
  const ref = mode === 'benchmark' ? process.env.DONGNE_MATCH_BASE_REF : undefined;
  const definitions = ref ? execFileSync('git', ['show', `${ref}:infrastructure/supabase/migrations/202612090083_friend_group_preferences.sql`],
    { cwd: projectRoot, encoding: 'utf8' }) : '';
  const baseline = definitions.match(/create or replace function app_private\.friend_match_batch\(\)[\s\S]+?\nend \$\$;/)?.[0];
  if (ref) assert.ok(baseline, 'Historical matching function is missing');
  const fixtures = [...sizes.map((size) => ({ size, sparse: false })), { size: 30, sparse: true }];
  const samples = Number(process.env.DONGNE_MATCH_SAMPLES ?? 5);
  assert.ok(Number.isInteger(samples) && samples >= 1 && samples <= 25);
  const benchmark = (label, definition, sql) => {
    const results = Array.from({ length: samples }, () => JSON.parse(run(`begin;\n${definition}\n${sql}\nrollback;`)));
    const times = results.map((item) => item.jobMs).sort((a, b) => a - b);
    const per = (fraction) => times[Math.ceil(fraction * times.length) - 1];
    console.log(label, JSON.stringify({ ...results[0], samples, p50: per(.5), p95: per(.95) }));
  };
  for (const { size, sparse } of fixtures) {
    const sql = dataset.replaceAll(':pool_size', String(size)).replaceAll(':sparse', String(sparse));
    if (mode === 'benchmark-socialing') {
      benchmark('V12.3', '', sql.replace('app_private.friend_group_job()', 'app_private.friend_match_batch()'));
      const profileSetup = sql.split('insert into app_private.friend_group_queue')[0];
      const entry = readFileSync(new URL('socialing-benchmark.sql', import.meta.url), 'utf8');
      benchmark('V13.0', '', profileSetup + entry);
    } else {
      if (baseline) benchmark('V11.2', baseline, sql);
      benchmark('V11.3', '', sql);
    }
  }
} else if (mode === 'browser-profile') {
  eligibleDemoProfile();
} else if (mode === 'browser-setup') {
  const offer = prepare();
  for (const slot of [2, 3, 4]) rpc(slot, 'friend_group', 'accept', { id: offer });
} else if (mode === 'browser-contact-match') {
  const offer = prepare();
  for (const slot of [1, 2, 3, 4]) rpc(slot, 'friend_group', 'accept', { id: offer });
  const room = status(1).room;
  rpc(1, 'friend_points', 'interest', { scope: 'friend_group', id: room, peer: uid(2), message: '다음 주 산책을 같이 해요.' });
  const [request] = rpc(2, 'activity_connections', 'inbox');
  rpc(2, 'activity_connections', 'accept', { id: request.id });
} else if (mode === 'browser-legacy-activity') {
  run(`update app_private.friend_group_activities set deposit_required=false where proposer=${quote(uid(1))} and title='산책';`);
} else if (mode === 'browser-engagement') {
  eligibleDemoProfile();
  for (const slot of [1, 2, 3, 4]) rpc(slot, 'friend_group', 'join', { ...profile, interests: ['run'] });
  assert.equal(run('select app_private.friend_match_batch();'), '1');
  const offer = status(1).offer;
  for (const slot of [1, 2, 3, 4]) rpc(slot, 'friend_group', 'accept', { id: offer });
  const room = status(1).room;
  for (const slot of [1, 2, 3, 4]) {
    for (const peer of status(slot).intro) rpc(slot, 'friend_group', 'review', { id: room, peer: peer.id });
  }
  rpc(1, 'friend_points', 'interest', { scope: 'friend_group', id: room, peer: uid(3), message: '산책 이야기를 더 나눠 보고 싶어요.' });
  const prompt = rpc(3, 'activity_connections', 'inbox').find((item) => item.peer === uid(1));
  rpc(3, 'activity_connections', 'accept', { id: prompt.id });
  console.log(room);
} else if (mode === 'browser-engagement-36' || mode === 'browser-engagement-72') {
  const hours = mode.endsWith('36') ? 36 : 72;
  run(`update app_private.runtime set test_now=(select activated_at+make_interval(hours=>${hours})
    from app_private.friend_group_engagement where room=${quote(status(1).room)});`);
} else if (mode === 'browser-first-followup') {
  const activity = run(`select established_activity from app_private.friend_group_engagement
    where established_activity is not null order by established_at desc limit 1;`);
  assert.match(activity, /^[a-f\d-]{36}$/);
  run(`update app_private.runtime set test_now=(select ends_at+interval '1 second'
    from app_private.v7_proposals where id=${quote(activity)});`);
  const awarded = process.argv.slice(3).map((name) => run(`select f.delta from public.profiles p
    join app_private.friend_points f on f.owner=p.user_id where p.nickname=${quote(name)} and f.dedupe=${quote('attended:' + activity)};`));
  console.log(JSON.stringify(awarded.map((value) => value ? Number(value) : null)));
} else if (mode === 'browser-checkin-clock' || mode === 'browser-checkin-closed') {
  const detail = run(`select jsonb_build_object('latitude',extensions.st_y(v.point::extensions.geometry),
    'longitude',extensions.st_x(v.point::extensions.geometry),'starts',p.starts_at)
    from app_private.v7_proposals p join app_private.v7_venues v on p.venue=v.id
    where p.friend_activity is not null and p.status='CONFIRMED' order by p.created_at desc limit 1;`);
  const coordinates = JSON.parse(detail);
  const offset = mode === 'browser-checkin-closed' ? 2 : 0;
  run(`update app_private.runtime set test_now=${quote(coordinates.starts)}::timestamptz+make_interval(hours=>${offset});`);
  console.log(JSON.stringify({ latitude: coordinates.latitude, longitude: coordinates.longitude }));
} else if (mode === 'browser-refund-error') {
  run(`create function app_private.test_fail_mock_refund() returns trigger language plpgsql as $$
    begin
      if old.refunded_at is null and new.refunded_at is not null then raise exception '테스트 보증금 반환 실패'; end if;
      return new;
    end $$;
    create trigger test_fail_mock_refund before update of refunded_at on app_private.v7_mock_deposits
      for each row execute function app_private.test_fail_mock_refund();`);
} else if (mode === 'browser-refund-retry') {
  run('drop trigger test_fail_mock_refund on app_private.v7_mock_deposits; drop function app_private.test_fail_mock_refund();');
} else if (mode === 'browser-match-deadline') {
  run(`begin;
    select app_private.lock_state();
    update app_private.runtime set test_now=app_private.clock()+interval '49 hours';
    select app_private.friend_match_batch();
    commit;`);
} else if (mode === 'browser-socialing-profile') {
  run(`${guard}
    update public.profiles set gender='여성',region='마포구' where user_id in (${[1,2,3,4].map((slot) => quote(uid(slot))).join(',')});
    update public.user_locations set region='마포구',point=app_private.points(126.917,37.556)
    where user_id in (${[1,2,3,4].map((slot) => quote(uid(slot))).join(',')});`);
} else if (mode === 'browser-socialing-match') {
  console.log(run(`${guard} select app_private.socialing_match_batch();`));
} else if (mode === 'browser-socialing-room') {
  console.log(status(1).room);
} else if (mode === 'browser-socialing-benefit') {
  const partner = '76100000-0000-4000-8000-000000000001';
  run(`insert into app_private.v82_partners(id,kind,status,name,region,introduction,contact,fixture) values
    (${quote(partner)},'FACILITY','APPROVED','격리 체험 장소','마포구','합성 시나리오 장소','격리 테스트 전용',true);
    insert into app_private.socialing_benefits(partner,venue,activity,title,terms,kind,normal_price,final_price,applies,
      expires_at,minimum,maximum,capacity,fixture,enabled)
    select ${quote(partner)},p.venue,'boardgame','격리 체험 보드게임','네 명이 체크인을 마친 뒤 이용합니다.',
      'FEE',12000,8000,tstzrange(p.starts_at-interval '1 hour',p.ends_at+interval '1 hour'),p.ends_at+interval '1 day',4,4,1,true,true
    from app_private.v7_proposals p join app_private.friend_group_activities a on a.id=p.friend_activity
    where a.room=${quote(status(1).room)} and p.status='CONFIRMED';`);
} else if (mode === 'socialing') {
  const slots = Array.from({ length: 16 }, (_, index) => 201 + index);
  addCandidates(slots);
  const conditions = { activity: 'boardgame', district: '마포구', purpose: 'hobby' };
  const statusFor = (slot) => rpc(slot, 'socialing', 'status');
  const command = (slot, action, body) => rpc(slot, 'socialing', action, body);
  const reject = (slot, action, body, message) => rejected(slot, 'socialing', action, body, message);
  const matching = () => Number(run('select app_private.socialing_match_batch();'));
  const stamp = Date.parse(run('select app_private.clock();'));
  const at = (h) => new Date(stamp + h * 3_600_000).toISOString();
  const consent = (formats, start = 65) => ({ version: 1, consent: true,
    windows: [{ start: at(start), end: at(start + 3) }], formats, genders: ['여성'], budget: 10000 });
  const invite = (slot) => command(slot, 'invite', conditions);
  const preview = (token) => run(`begin; set local role anon; select public.socialing_invite_preview(${quote(token)}); rollback;`);
  const pair = (a, b, formats) => {
    const invitation = invite(a);
    assert.equal(command(b, 'accept_link', { token: invitation.token }).state, 'ACCEPTED');
    assert.equal(command(a, 'confirm', { id: invitation.id, ...consent(formats) }).state, 'ACCEPTED');
    assert.equal(command(b, 'confirm', { id: invitation.id, ...consent(formats) }).state, 'WAITING');
    return invitation;
  };
  const solo = (slot, formats, start) => command(slot, 'solo', { ...conditions, ...consent(formats, start) });

  assert.ok(command(201, 'districts').includes('마포구'));
  reject(201, 'invite', { ...conditions, district: '강남구' }, '지역을 골라');
  assert.equal(run(as(201, "select public.socialing_pilot_metrics('{}');")), '{}');
  const cohort = { cohort: [201, 202, 203, 204].map(uid), from: at(-24), through: at(-1) };
  const metrics = JSON.parse(run(`begin;
    update app_private.runtime set environment='production',mock=false,test_now=null;
    set local role authenticated;
    set local request.jwt.claim.sub=${quote(uid(30))};
    set local request.jwt.claims='{"aal":"aal2"}';
    select public.socialing_pilot_metrics(${quote(JSON.stringify(cohort))}); rollback;`));
  assert.equal(metrics.eligiblePeople, 0);
  assert.deepEqual(metrics.groups, []);
  assert.equal(metrics.peopleFunnel.first_queued, 0);
  const original = invite(201);
  assert.match(original.token, /^[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(JSON.parse(preview(original.token))).sort(), ['activity', 'expiresAt', 'minutes']);
  assert.equal(preview('invalid'), '');
  reject(201, 'accept_link', { token: original.token }, '사용할 수');
  const rotated = command(201, 'rotate_link', { id: original.id });
  assert.equal(preview(original.token), '');
  const acceptBody = { token: rotated.token };
  const responses = await Promise.all([202, 205].map((slot) => concurrently(as(slot, select('socialing', 'accept_link', acceptBody)))));
  const winner = responses[0].error ? 205 : 202;
  const stranger = winner === 202 ? 205 : 202;
  assert.equal(responses.filter((response) => !response.error).length, 1);
  assert.equal(preview(rotated.token), '');
  assert.equal(command(winner, 'accept_link', acceptBody).state, 'ACCEPTED');
  assert.equal(command(201, 'confirm', { id: original.id, ...consent(['2+2']) }).state, 'ACCEPTED');
  assert.equal(command(winner, 'confirm', { id: original.id, ...consent(['2+2'], 80) }).state, 'ACCEPTED');
  assert.equal(matching(), 0);
  const revised = command(winner, 'revise', { id: original.id, version: 1, ...conditions });
  assert.equal(revised.version, 2);
  assert.equal(statusFor(201).confirmed, false);
  reject(201, 'confirm', { id: original.id, ...consent(['2+2']) }, '최신');
  for (const slot of [201, winner]) command(slot, 'confirm', { id: original.id, ...consent(['2+2']), version: 2 });
  pair(203, 204, ['2+2']);
  assert.equal(matching(), 1);
  const pending = status(201);
  assert.equal(pending.socialing.composition, '2+2');
  assert.equal(pending.socialing.quorum, 4);
  assert.equal(pending.socialing.windows.length, 1);
  assert.equal(matching(), 0);
  for (const slot of [201, winner, 203]) rpc(slot, 'friend_group', 'accept', { id: pending.offer });
  assert.equal(status(201).room, null);
  rpc(204, 'friend_group', 'accept', { id: pending.offer });
  const active = status(201);
  const room = active.room;
  assert.ok(room);
  assert.equal(active.engagement.state, 'TRIAL');
  assert.equal(Date.parse(active.engagement.deadline) - Date.parse(active.engagement.activatedAt), 48 * 3_600_000);
  rejected(201, 'socialing_shares', 'list', { room }, '내 그룹');
  rejected(stranger, 'socialing_shares', 'list', { room }, '내 그룹');
  for (const slot of [201, winner, 203, 204]) {
    for (const peer of status(slot).intro) rpc(slot, 'friend_group', 'review', { id: room, peer: peer.id });
  }
  const post = { room, id: '72000000-0000-4000-8000-000000000001', note: '협력 게임을 같이 해보고 싶어요.', mission: 'activity' };
  assert.equal(rpc(201, 'socialing_shares', 'post', post), true);
  assert.equal(rpc(201, 'socialing_shares', 'post', post), true);
  assert.equal(rpc(winner, 'socialing_shares', 'list', { room }).items[0].note, post.note);
  rejected(winner, 'socialing_shares', 'remove', post, '내 공유');
  const photoSql = (slot, action, id = null, approved = false) => `select public.socialing_photo(
    ${slot ? quote(uid(slot)) : 'null'},${quote(room)},${id ? quote(id) : 'null'},${quote(action)},${approved})`;
  const photoCall = (slot, action, id, approved) => JSON.parse(run(`begin; set local role service_role;
    ${photoSql(slot, action, id, approved)}; commit;`));
  assert.throws(() => run(as(201, photoSql(201, 'reserve', null, true)), true), /permission denied/);
  const photo = photoCall(201, 'reserve', null, true).id;
  assert.equal(photoCall(winner, 'read', photo).allowed, false);
  assert.equal(photoCall(winner, 'publish', photo).allowed, false);
  assert.equal(photoCall(201, 'publish', photo).allowed, true);
  assert.equal(photoCall(winner, 'read', photo).allowed, true);
  assert.equal(photoCall(stranger, 'read', photo).allowed, false);
  assert.equal(rpc(201, 'socialing_shares', 'remove', { room, id: photo }), true);
  assert.equal(photoCall(winner, 'read', photo).allowed, false);
  assert.ok(photoCall(null, 'cleanup').includes(photo));
  assert.equal(photoCall(null, 'cleaned', photo), true);
  assert.deepEqual(rpc(201, 'socialing_benefits', 'list', { room }), []);
  rejected(stranger, 'socialing_benefits', 'redeem', { code: '0'.repeat(32) }, '사용할 수');
  const options = rpc(201, 'friend_activity', 'list', { room });
  assert.equal(options[0].minimum, 4);
  assert.equal(options[0].title, '보드게임');
  assert.equal(Date.parse(options[0].options[0]), Date.parse(at(65)));
  rejected(201, 'friend_activity', 'propose', { room, id: post.id, title: '보드게임', venue: '망원한강공원',
    budget: 0, minutes: 90, minimum: 4, options: [at(80)] }, '공통 일정');

  const provider = '72000000-0000-4000-8000-000000000002';
  const unrelatedProvider = '72000000-0000-4000-8000-000000000003';
  run(`insert into app_private.v82_partners(id,kind,status,name,region,introduction,contact,fixture) values
    (${quote(provider)},'FACILITY','APPROVED','격리 체험 장소','마포구','합성 시나리오 장소','격리 테스트 전용',true),
    (${quote(unrelatedProvider)},'FACILITY','APPROVED','다른 체험 장소','마포구','합성 시나리오 장소','격리 테스트 전용',true);
    insert into app_private.v82_partner_members values (${quote(provider)},${quote(uid(216))},'OPERATOR'),
      (${quote(unrelatedProvider)},${quote(uid(stranger))},'OPERATOR');`);
  const terms = { partner: provider, venue: 'mangwon', activity: 'boardgame', title: '격리 체험 이용료',
    terms: '네 명이 체크인을 마친 뒤 이용합니다.', type: 'FEE', normalPrice: 12000, finalPrice: 8000,
    startsAt: at(60), endsAt: at(72), expiresAt: at(90), minimum: 4, maximum: 4, capacity: 1 };
  rejected(216, 'socialing_benefits', 'create', terms, '승인된 공급자');
  const benefit = rpc(30, 'socialing_benefits', 'create', terms);
  assert.deepEqual(rpc(201, 'socialing_benefits', 'list', { room }), []);
  assert.equal(rpc(30, 'socialing_benefits', 'enable', { id: benefit, enabled: true }), true);
  const [listed] = rpc(201, 'socialing_benefits', 'list', { room });
  assert.deepEqual([listed.normalPrice, listed.finalPrice, listed.fixture, listed.proposal], [12000, 8000, true, null]);
  const id = options[0].id;
  const members = [201, winner, 203, 204];
  const selection = { room, id, option: 1, venueId: 'mangwon' };
  for (const slot of members.slice(0, 3)) rpc(slot, 'friend_activity', 'vote', { room, id, choices: [1] });
  assert.throws(() => run(as(201, select('friend_activity', 'confirm', selection)), true));
  rpc(204, 'friend_activity', 'vote', { room, id, choices: [1] });
  rpc(201, 'friend_activity', 'confirm', selection);
  const agreement = { id, version: 1, agree: true };
  for (const slot of members) rpc(slot, 'friend_group', 'agree_activity', agreement);
  assert.equal(status(201).engagement.state, 'ACTIVITY_AGREED');
  const claimArgs = { room, id: benefit, proposal: id };
  rejected(201, 'socialing_benefits', 'claim', claimArgs, '확정 약속');
  const payment = { id, version: 1, amount: 5000, agreed: true };
  for (const slot of members) rpc(slot, 'friend_commitment', 'deposit', payment);
  const claims = await Promise.all([201, winner].map((slot) => concurrently(as(slot, select('socialing_benefits', 'claim', claimArgs)))));
  assert.ok(claims.every(({ error }) => !error));
  const { code } = JSON.parse(claims[0].output);
  const redemption = { code };
  assert.match(code, /^[a-f0-9]{32}$/);
  assert.ok(JSON.parse(claims[1].output).code === code);
  rejected(stranger, 'socialing_benefits', 'redeem', redemption, '사용할 수');
  rejected(216, 'socialing_benefits', 'redeem', redemption, '방문 확인');
  const previousClock = run('select test_now from app_private.runtime;');
  run(`update app_private.runtime set test_now=${quote(at(65))};`);
  for (const [index, slot] of members.entries()) {
    const { nonce } = rpc(slot, 'friend_commitment', 'challenge', payment);
    assert.equal(rpc(slot, 'friend_commitment', 'checkin', { ...payment, nonce, lat: 37.5539, lon: 126.8959,
      accuracy: 12, measuredAt: new Date().toISOString(), mocked: false }).status, 'CHECKED_IN');
    if (index === 2) rejected(216, 'socialing_benefits', 'redeem', redemption, '참가 인원');
  }
  assert.equal(status(201).engagement.state, 'ESTABLISHED');
  const used = await Promise.all([1, 2].map(() => concurrently(as(216, select('socialing_benefits', 'redeem', redemption)))));
  assert.ok(used.every(({ error }) => !error));
  assert.deepEqual(used.map(({ output }) => JSON.parse(output).state).sort(), ['REDEEMED', 'USED']);
  assert.equal(rpc(30, 'socialing_benefits', 'enable', { id: benefit, enabled: false }), true);
  rejected(216, 'socialing_benefits', 'redeem', redemption, '사용할 수');
  assert.deepEqual(rpc(201, 'socialing_benefits', 'list', { room }), []);
  run(`update app_private.runtime set test_now=${previousClock ? quote(previousClock) : 'null'};`);
  assert.equal(rpc(winner, 'socialing_shares', 'report', post), true);
  assert.deepEqual(rpc(winner, 'socialing_shares', 'list', { room }).items, []);
  assert.equal(rpc(201, 'socialing_shares', 'remove', post), true);

  run(`update app_private.runtime set test_now=${quote(at(68))};`);
  assert.ok(command(201, 'peers').some((peer) => peer.id === uid(203)));
  for (const slot of [201, 203]) rpc(slot, 'app_command', 'leave_group', { groupId: room });
  const direct = command(201, 'invite_peer', { ...conditions, peer: uid(203) });
  assert.equal(statusFor(203).id, direct.id);
  assert.equal(command(203, 'decline', { id: direct.id }).state, 'DECLINED');
  reject(201, 'invite_peer', { ...conditions, peer: uid(203) }, '지금 이 친구');
  run(`update app_private.runtime set test_now=${quote(at(93))};`);
  const retry = command(201, 'invite_peer', { ...conditions, peer: uid(203) });
  assert.equal(command(203, 'accept_peer', { id: retry.id }).state, 'ACCEPTED');
  assert.equal(command(201, 'cancel', { id: retry.id }).state, 'CANCELLED');
  assert.ok(command(201, 'peers').some((peer) => peer.id === uid(203)));
  const rejoined = solo(201, ['1+1+1+1'], 115);
  command(201, 'cancel', { id: rejoined.id });

  // Exercise the production-only report with a rollback-only cohort and shifted visit history.
  const day = 24 * 3_600_000;
  const today = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const firstQueueAt = today - 48 * day;
  const shift = `make_interval(secs=>${(firstQueueAt - stamp) / 1000})`;
  const memberIds = members.map((slot) => quote(uid(slot))).join(',');
  const observed = (through) => JSON.stringify({ cohort: members.map(uid), from: iso(firstQueueAt - day), through: iso(through) });
  const measurement = (through) => `select public.socialing_pilot_metrics(${quote(observed(through))});`;
  const [unprivileged, immature, mature] = run(`begin;
    update public.identity_verifications set provider='portone_v2',verified_at=${quote(iso(firstQueueAt - day))}
      where user_id in (${memberIds});
    update public.face_verifications set provider='operator_review' where user_id in (${memberIds});
    insert into app_private.v12_pilot_members(uid,approved) select user_id,true from public.profiles where user_id in (${memberIds});
    insert into app_private.v12_policy_acceptances(uid,version,accepted_at)
      select uid,'socialing-test',${quote(iso(firstQueueAt - day))} from app_private.v12_pilot_members where uid in (${memberIds});
    update app_private.socialing_units set created_at=created_at+${shift}
      where id=${quote(rejoined.id)} or id in (select unnest(units) from app_private.socialing_matches where match=${quote(pending.offer)});
    update public.audit_logs set created_at=created_at+${shift} where event in ('socialing_queued','socialing_invite_accepted')
      and entity in (select id from app_private.socialing_units where created_at<${quote(iso(today - 40 * day))});
    update app_private.friend_group_matches set created_at=created_at+${shift} where id=${quote(pending.offer)};
    update app_private.friend_group_engagement set activated_at=activated_at+${shift},original_deadline=original_deadline+${shift},
      deadline=deadline+${shift},established_at=established_at+${shift} where room=${quote(room)};
    update app_private.v7_proposals set created_at=created_at+${shift},verified_at=verified_at+${shift} where id=${quote(id)};
    update app_private.v7_participants set checked_at=checked_at+${shift} where proposal_id=${quote(id)};
    delete from app_private.v7_mock_deposits where proposal_id=${quote(id)};
    with subsequent as (
      insert into app_private.v7_proposals(host,direct_peer,activity,purpose,venue,starts_at,ends_at,budget,
        min_people,max_people,open,request_id,status,created_at,expires_at,verified_at)
      select p.host,peer.uid,p.activity,p.purpose,p.venue,p.verified_at+peer.delta,p.verified_at+peer.delta+interval '90 minutes',0,2,2,false,
        gen_random_uuid(),'CONFIRMED',p.verified_at+peer.delta-interval '2 days',p.verified_at+peer.delta-interval '1 day',p.verified_at+peer.delta
      from app_private.v7_proposals p cross join (values (${quote(uid(winner))}::uuid,interval '4 days'),
        (${quote(uid(203))}::uuid,interval '5 days')) peer(uid,delta) where p.id=${quote(id)}
      returning id,host,direct_peer,verified_at
    ) insert into app_private.v7_participants(proposal_id,user_id,status,consent_version,checked_at)
      select s.id,person.uid,'JOINED',1,s.verified_at from subsequent s cross join lateral (values (s.host),(s.direct_peer)) person(uid);
    update app_private.runtime set environment='production',mock=false,test_now=null;
    set local role authenticated;
    set local request.jwt.claim.sub=${quote(uid(30))};
    set local request.jwt.claims='{"aal":"aal1"}';
    ${measurement(today - day)}
    set local request.jwt.claims='{"aal":"aal2"}';
    ${measurement(firstQueueAt + 14 * day)}
    ${measurement(today - day)} rollback;`).split('\n').map(JSON.parse);
  assert.deepEqual(unprivileged, {});
  assert.equal(immature.eligiblePeople, 4);
  assert.deepEqual(immature.peopleFunnel, { first_queued:4, observed_first_meeting:0, verified_first_meeting:0,
    observed_30_days:0, met_new_contact_again:0, joined_another_search:0 });
  assert.deepEqual(mature.peopleFunnel, { first_queued:4, observed_first_meeting:4, verified_first_meeting:4,
    observed_30_days:4, met_new_contact_again:2, joined_another_search:1 });
  run(`update app_private.runtime set test_now=${previousClock ? quote(previousClock) : 'null'};`);

  pair(206, 207, ['2+1+1']);
  solo(208, ['2+1+1']);
  solo(209, ['2+1+1'], 80);
  assert.equal(matching(), 0);
  command(209, 'cancel', { id: statusFor(209).id });
  solo(209, ['2+1+1']);
  assert.equal(matching(), 1);
  assert.equal(status(206).socialing.composition, '2+1+1');
  rpc(209, 'friend_group', 'decline', { id: status(206).offer });
  assert.equal(status(206).state, 'IDLE');
  for (const slot of [210, 211, 212, 213]) solo(slot, ['1+1+1+1']);
  assert.equal(matching(), 1);
  assert.equal(status(210).socialing.quorum, 3);
  assert.equal(status(210).socialing.composition, '1+1+1+1');
  const expired = invite(214);
  run(`update app_private.socialing_units set expires_at=app_private.clock() where id=${quote(expired.id)};`);
  assert.equal(preview(expired.token), '');
  reject(215, 'accept_link', { token: expired.token }, '종료됐어요');
  assert.equal(statusFor(214).state, 'EXPIRED');
  console.log('PASS single-use and known-peer invites, dual consent, three compositions, exact windows, private photos, benefit concurrency and pilot metrics');
} else if (mode === 'conversation') {
  run(`update app_private.runtime set test_now=(date_trunc('day',app_private.clock() at time zone 'Asia/Seoul')
    +interval '1 day 8 hours') at time zone 'Asia/Seoul';`);
  eligibleDemoProfile();
  for (const slot of [1, 2, 3, 4]) rpc(slot, 'friend_group', 'join', { ...profile, interests: ['run'] });
  assert.equal(run('select app_private.friend_match_batch();'), '1');
  const offer = status(1).offer;
  for (const slot of [1, 2, 3, 4]) rpc(slot, 'friend_group', 'accept', { id: offer });
  const room = status(1).room;
  const roomSql = quote(room);
  const conversation = (slot, action = 'status', prompt) => rpc(slot, 'friend_group_conversation', action, { room, prompt });
  const send = (slot, text, replyId, promptId, clientId) =>
    rpc(slot, 'app_command', 'send_message', { groupId: room, text, replyId, promptId, clientId });
  const getStage = () => JSON.parse(run(`select app_private.friend_conversation_state(${roomSql});`));
  const advance = (minutes) => run(`update app_private.runtime set test_now=app_private.clock()+make_interval(mins=>${minutes});`);
  const countPrompts = () => Number(run(`select count(*) from app_private.friend_conversation_prompts where room=${roomSql};`));
  const countNotices = () => Number(run(`select count(*) from public.notifications
    where title='첫 대화 주제가 준비됐어요' and path='/group/'||${roomSql};`));
  const countChatPoints = () => Number(run(`select count(*) from app_private.friend_points
    where room=${roomSql} and reason in ('first','restart','reply','exchange');`));
  const countAudit = (event, id) => Number(run(`select count(*) from public.audit_logs where event=${quote(event)} and entity=${quote(id)};`));
  rejected(1, 'friend_group_conversation', 'status', { room }, '이용할 수 없어요');
  rejected(5, 'friend_group_conversation', 'status', { room }, '이용할 수 없어요');
  for (const slot of [1, 2, 3, 4]) {
    for (const peer of status(slot).intro) rpc(slot, 'friend_group', 'review', { id: room, peer: peer.id });
  }
  run(`update public.private_user_data set notifications_enabled=(user_id<>${quote(uid(3))})
    where user_id in (${[1, 2, 3, 4].map((slot) => quote(uid(slot))).join(',')});`);
  run(`select app_private.friend_group_job();`);
  assert.equal(countPrompts(), 1);
  assert.equal(countNotices(), 0, 'First prompt should send no notices at 08:00 Seoul time');
  const firstPrompt = conversation(1);
  assert.equal(firstPrompt.stage, 'not_started');
  assert.equal(firstPrompt.prompt.kind, 'ICEBREAKER');
  assert.equal(firstPrompt.prompt.theme, 'exercise');
  assert.equal(conversation(1).prompt.id, firstPrompt.prompt.id);
  assert.equal(countAudit('friend_conversation_prompt_shown', firstPrompt.prompt.id), 1);
  assert.equal(conversation(1, 'rotate', firstPrompt.prompt.id).prompt.variant, 1);
  assert.equal(conversation(1, 'rotate', firstPrompt.prompt.id).prompt.variant, 2);
  assert.equal(conversation(1, 'rotate', firstPrompt.prompt.id).prompt.variant, 2);
  assert.equal(conversation(1, 'dismiss', firstPrompt.prompt.id).prompt, null);
  assert.equal(conversation(2).prompt.variant, 0, 'A group member keeps their own variant and dismissal state');
  advance(60);
  run(`select app_private.friend_group_job(); select app_private.friend_group_job();`);
  assert.equal(countNotices(), 1, 'Notify the remaining consenting member exactly once');
  advance(299);
  assert.equal(conversation(4).prompt.kind, 'ICEBREAKER');
  assert.equal(countPrompts(), 1);
  advance(1);
  const nextPrompt = conversation(2).prompt;
  assert.equal(nextPrompt.kind, 'EXPERIENCE');
  assert.equal(countPrompts(), 2);
  assert.equal(countChatPoints(), 0);

  const firstBody = { groupId: room, text: '저는 주말마다 동네를 뛰어요.', promptId: nextPrompt.id,
    clientId: '12345678-1234-4234-9234-123456789012' };
  const call = as(2, select('app_command', 'send_message', firstBody));
  const results = await Promise.all([concurrently(call), concurrently(call),
    concurrently(as(2, select('app_command', 'mark_read', { groupId: room })))]);
  assert.deepEqual(results.flatMap(({ error }) => error ? [error.message] : []), [], 'Simultaneous sends should both succeed');
  const [first, retried] = results.slice(0, 2).map(({ output }) => JSON.parse(output));
  assert.deepEqual(first.rewards, [{ delta: 5, reason: 'first' }]);
  assert.deepEqual(retried, first);
  assert.equal(countChatPoints(), 1);
  assert.equal(countAudit('friend_conversation_prompt_answered', nextPrompt.id), 1);
  assert.equal(getStage().stage, 'one_sided');
  assert.deepEqual(send(2, '같이 할 러닝 코스도 찾아봤어요.', first.id).rewards, [], 'A self reply earns no reward');
  const reply = send(1, '좋아하는 동네 코스가 어디예요?', first.id);
  assert.deepEqual(reply.rewards, [{ delta: 1, reason: 'reply' }]);
  const response = send(2, '한강 쪽 코스에서 자주 달려요.', reply.id);
  assert.deepEqual(response.rewards.map(({ reason }) => reason).sort(), ['exchange', 'reply']);
  assert.equal(getStage().reciprocal, true);
  assert.equal(conversation(1).stage, 'active');
  assert.equal(conversation(1).prompt, null);
  assert.equal(countChatPoints(), 4);

  assert.ok(rpc(3, 'app_query', 'chat', { id: room }).find(({ id }) => id === reply.id).replyName);
  rpc(3, 'app_command', 'block', { userId: uid(2) });
  assert.equal(rpc(3, 'app_query', 'chat', { id: room }).find(({ id }) => id === reply.id).replyText, null);
  rejected(3, 'app_command', 'send_message', { groupId: room, text: '숨겨진 글에 답장', replyId: first.id }, '답장할 수 없어요');
  advance(360);
  assert.equal(getStage().stage, 'inactive');
  conversation(4);
  assert.equal(countPrompts(), 2, 'Two prompts already shown on this Seoul date');
  advance(600);
  assert.equal(conversation(4).prompt.kind, 'ACTIVITY');
  assert.equal(countPrompts(), 3);
  advance(480);
  assert.equal(getStage().stage, 'planning');
  conversation(4);
  assert.equal(countPrompts(), 3, 'Group lifetime limit survives midnight');
  advance(24 * 60);
  assert.equal(getStage().stage, 'closed');
  rejected(4, 'friend_group_conversation', 'status', { room }, '이용할 수 없어요');
  console.log('PASS themed prompts, Seoul quiet hours and caps, user-level dismiss, point receipts, reciprocal replies, blocking, deadline');
} else if (mode === 'activation') {
  run("update app_private.runtime set test_now=statement_timestamp()-interval '2 hours';");
  rejected(1, 'friend_group', 'join', profile, '프로필 사진과 기본 정보');
  eligibleDemoProfile();
  rejected(1, 'friend_group', 'join', { ...profile, disclosureConsent: false }, '그룹원 공개에 동의');
  for (const slot of [1, 2, 3]) assert.equal(rpc(slot, 'friend_group', 'join', profile).state, 'WAITING');
  assert.equal(run('select app_private.friend_match_batch();'), '0');
  addCandidates([5, 6]);
  for (const slot of [4, 5, 6]) rpc(slot, 'friend_group', 'join', profile);
  assert.equal(run('select app_private.friend_match_batch();'), '1');
  const slots = [1, 2, 3, 4, 5, 6];
  const proposed = slots.filter((slot) => status(slot).state === 'PROPOSED');
  assert.equal(proposed.length, 4);
  const [first, leaving, ...rest] = proposed;
  const before = status(first);
  const id = { id: before.offer };
  assert.equal(before.v113, true);
  assert.equal(before.intro.length, 0);
  assert.equal(rpc(first, 'friend_group', 'accept', id).state, 'ACCEPTED');
  run("update app_private.runtime set test_now=app_private.clock()+interval '1 hour';");
  assert.equal(rpc(leaving, 'friend_group', 'decline', id).state, 'IDLE');
  const spare = slots.find((slot) => !proposed.includes(slot) && status(slot).state === 'PROPOSED');
  assert.ok(spare);
  assert.equal(status(spare).offer, id.id);
  assert.equal(status(rest[0]).expiresAt, before.expiresAt);
  assert.ok(Date.parse(status(spare).expiresAt) > Date.parse(before.expiresAt));
  assert.equal(status(first).state, 'ACCEPTED');
  assert.equal(status(first).replacements, 1);
  assert.equal(status(first).intro.length, 0);
  for (const slot of [...rest, spare]) rpc(slot, 'friend_group', 'accept', id);
  const group = status(first);
  const room = group.room;
  assert.equal(group.state, 'ACTIVE');
  assert.equal(group.introRequired, true);
  assert.equal(group.intro.length, 3);
  assert.ok(group.intro.every((peer) => peer.age && peer.gender && peer.region && peer.occupation && peer.photo));
  assert.equal(status(leaving).room, null);
  assert.equal(run(as(first, `select public.can_read_group_chat(${quote(room)})`)), 'f');
  rejected(first, 'app_command', 'send_message', { groupId: room, text: '소개 전 메시지' }, '멤버 소개');
  rejected(first, 'friend_group', 'review', { id: room, peer: group.intro[1].id }, '현재 카드');
  for (const peer of group.intro) {
    rpc(first, 'friend_group', 'review', { id: room, peer: peer.id });
    assert.equal(status(first).intro.find(({ id: other }) => other === peer.id).seen, true);
  }
  assert.equal(status(first).introRequired, false);
  assert.equal(status(spare).introRequired, true);
  assert.equal(run(as(first, `select public.can_read_group_chat(${quote(room)})`)), 't');
  assert.ok(rpc(first, 'app_command', 'send_message', { groupId: room, text: '안녕하세요!' }).id);
  for (const peer of status(spare).intro) rpc(spare, 'friend_group', 'review', { id: room, peer: peer.id });
  const interestBody = { scope: 'friend_group', id: room, peer: uid(spare) };
  rejected(first, 'friend_points', 'interest', { ...interestBody, message: ' ' }, '호감 메시지를');
  rpc(first, 'friend_points', 'interest', { ...interestBody, message: '  다음에 함께 산책하고 싶어요.  ' });
  const contact = run(`select id from app_private.activity_introductions where sender=${quote(uid(first))}
    and recipient=${quote(uid(spare))} and context_id=${quote(room)};`);
  const pendingInterest = rpc(spare, 'activity_connections', 'inbox', {}).find(({ id }) => id === contact);
  assert.equal(pendingInterest.body, '다음에 함께 산책하고 싶어요.');
  assert.ok(pendingInterest.photo, 'The active room and current disclosure authorize a photo');
  assert.deepEqual(rpc(spare, 'activity_connections', 'matched_friends'), []);
  rpc(spare, 'activity_connections', 'accept', { id: contact });
  rpc(spare, 'friend_group', 'privacy', { shareBasics: false, sharePhoto: false, receive: true });
  assert.equal(status(spare).room, null);
  assert.ok(!status(first).intro.some((peer) => peer.id === uid(spare)));
  assert.equal(run(as(spare, `select public.can_read_group_chat(${quote(room)})`)), 'f');
  assert.equal(rpc(spare, 'activity_connections', 'conversation', { scope: 'private', context: contact }).context.id, contact);
  const formerMember = rpc(first, 'activity_connections', 'matched_friends').find(({ id }) => id === uid(spare));
  assert.equal(formerMember.chatId, contact);
  assert.equal(formerMember.photo, null, 'The accepted private match cannot retain a withdrawn room photo');
  const pilotRoster = `array[${quote(uid(first))}::uuid,${quote(uid(spare))}::uuid]`;
  const pilot = `app_private.friend_group_pilot(${pilotRoster},app_private.clock()-interval '3 hours',app_private.clock())`;
  assert.equal(run(`select ${pilot};`), '{}');
  assert.equal(run("select has_function_privilege('authenticated','app_private.friend_group_pilot(uuid[],timestamptz,timestamptz)','EXECUTE');"), 'f');
  const counts = JSON.parse(run(`begin;
    update public.identity_verifications set provider='local-pilot-fixture' where user_id=${quote(uid(first))};
    update public.face_verifications set provider='local-pilot-fixture' where user_id=${quote(uid(first))};
    update app_private.runtime set mock=false;
    select ${pilot};
    rollback;`));
  assert.equal(counts.matching.participants, 1);
  assert.equal(counts.matching.applied, 1);
  assert.equal(counts.matching.offered, 1);
  assert.equal(counts.matching.replacements, 1);
  assert.equal(counts.activation.textAuthors, 1);
  assert.equal(counts.outcomes.repeatDenominator, 0);
  const unused = slots.find((slot) => status(slot).state === 'WAITING');
  rpc(unused, 'friend_group', 'cancel');
  addCandidates([91, 92, 93, 94]);
  for (const slot of [91, 92, 93, 94]) rpc(slot, 'friend_group', 'join', profile);
  assert.equal(run('select app_private.friend_match_batch();'), '1');
  const nextOffer = status(91);
  rpc(91, 'friend_group', 'accept', { id: nextOffer.offer });
  run(`update app_private.runtime set test_now=${quote(nextOffer.expiresAt)}; select app_private.friend_match_batch();`);
  assert.equal(status(91).state, 'WAITING');
  for (const slot of [92, 93, 94]) assert.equal(status(slot).state, 'IDLE');
  assert.equal(run(`select count(*) from public.audit_logs
    where entity=${quote(nextOffer.offer)} and event='friend_group_offer_expired';`), '3');
  assert.equal(status(first).room, room);
  console.log('PASS exact four, retained acceptance, per-user deadline, server-sequenced intro and consent withdrawal');
  console.log('PASS pilot aggregates exclude mock identities and deny authenticated access');
  run(readFileSync(new URL('pilot-payments.sql', import.meta.url), 'utf8'));
  console.log('PASS pilot checkout isolation, min roster, GPS reward, refund retry, stale observations and MFA reconciliation');
  rpc(91, 'friend_group', 'cancel');

  const [e1, e2, e3, e4] = [101, 102, 103, 104];
  const { room: extendRoom, engagement: trial } = engagementGroup([e1, e2, e3, e4]);
  const extension = (agree) => ({ id: extendRoom, agree });
  assert.equal(status(91).identity, null);
  rejected(91, 'friend_group', 'extend', extension(true), '내 그룹');
  run(`update app_private.runtime set test_now=${quote(trial.deadline)}::timestamptz-interval '12 hours';`);
  const jobs = await Promise.all([concurrently('select app_private.friend_group_job();'), concurrently('select app_private.friend_group_job();')]);
  assert.ok(jobs.every(({ error }) => !error));
  assert.equal(status(e4).engagement.deadlineNotice, true);
  assert.equal(run(`select count(*) from public.notifications where user_id=${quote(uid(e4))} and title='초기 소셜링 종료 예정';`), '1');
  assert.equal(rpc(e1, 'friend_group', 'extend', extension(true)).engagement.extensionVotes, 1);
  const duplicateVote = as(e2, select('friend_group', 'extend', extension(true)));
  const duplicates = await Promise.all([concurrently(duplicateVote), concurrently(duplicateVote)]);
  assert.ok(duplicates.every(({ error }) => !error));
  assert.equal(status(e4).engagement.extensionVotes, 2);
  assert.equal(rpc(e2, 'friend_group', 'extend', extension(false)).engagement.extensionVotes, 1);
  rpc(e3, 'friend_group', 'extend', extension(true));
  const extended = rpc(e4, 'friend_group', 'extend', extension(true)).engagement;
  assert.equal(extended.state, 'EXTENDED');
  assert.equal(extended.extensionCount, 1);
  assert.equal(Date.parse(extended.deadline) - Date.parse(trial.deadline), 24 * 60 * 60_000);
  rejected(e2, 'friend_group', 'extend', extension(true), '연장 의사');
  run(`update app_private.runtime set test_now=${quote(extended.deadline)};`);
  assert.equal(run(as(e4, `select public.can_read_group_chat(${quote(extendRoom)})`)), 'f', 'Server access closes without cron');
  const expired = status(e4);
  assert.equal(expired.state, 'IDLE');
  assert.equal(expired.room, null);
  assert.equal(expired.engagement.state, 'EXPIRED');
  assert.equal(expired.identity, null);
  assert.equal(status(e3).state, 'IDLE');
  assert.equal(run(`select count(*) from public.audit_logs where entity=${quote(extendRoom)} and event='friend_engagement_expired';`), '1');

  const [a1, a2, a3, a4] = [111, 112, 113, 114];
  const { room: agreeRoom, engagement: agreementTrial } = engagementGroup([a1, a2, a3, a4]);
  const appointment = '88700000-0000-4000-8000-000000000001';
  const start = engagementAppointment(agreeRoom, [a1, a2, a3], appointment, 52);
  const consent = { id: appointment, version: 1, agree: true };
  assert.deepEqual(rpc(a1, 'friend_group', 'activity_agreement', consent), { required: 3, count: 0, version: 1, canAgree: true, agreed: false });
  assert.equal(rpc(a4, 'friend_group', 'activity_agreement', consent), null);
  rejected(a4, 'friend_group', 'agree_activity', consent, '참여할 수 있는 활동');
  for (const slot of [a1, a2]) rpc(slot, 'friend_group', 'agree_activity', consent);
  assert.equal(status(a1).engagement.state, 'TRIAL');
  rpc(a3, 'friend_group', 'agree_activity', consent);
  assert.equal(status(a1).engagement.state, 'ACTIVITY_AGREED');
  run(`update app_private.v7_proposals set version=2,venue='oil-tank' where id=${quote(appointment)};`);
  rejected(a3, 'friend_group', 'agree_activity', consent, '최신 활동 조건');
  assert.equal(rpc(a1, 'friend_group', 'activity_agreement', consent).count, 0);
  assert.equal(status(a1).engagement.state, 'TRIAL');
  run(`update app_private.runtime set test_now=${quote(agreementTrial.deadline)}::timestamptz-interval '1 second';`);
  const changed = { ...consent, version: 2 };
  for (const slot of [a1, a2, a3]) rpc(slot, 'friend_group', 'agree_activity', changed);
  assert.equal(status(a1).engagement.agreedActivity, appointment);
  assert.equal(status(a1).engagement.state, 'ACTIVITY_AGREED');
  assert.equal(run(`select count(*) from app_private.v7_mock_deposits where proposal_id=${quote(appointment)};`), '0');
  run(`update app_private.runtime set test_now=${quote(agreementTrial.deadline)}; select app_private.friend_group_job();`);
  assert.equal(status(a3).engagement.state, 'ACTIVITY_AGREED');
  const payment = { ...changed, amount: 5000, agreed: true };
  for (const slot of [a1, a2, a3]) rpc(slot, 'friend_commitment', 'deposit', payment);
  assert.equal(rpc(a1, 'friend_commitment', 'status', payment).status, 'CONFIRMED');
  assert.equal(rpc(a4, 'friend_commitment', 'status', payment).deposit, null);
  run(`update app_private.runtime set test_now=${quote(start)};`);
  for (const slot of [a1, a2, a3]) {
    const { nonce } = rpc(slot, 'friend_commitment', 'challenge', payment);
    assert.equal(rpc(slot, 'friend_commitment', 'checkin', {
      ...payment, nonce, lat: 37.5695, lon: 126.8933, accuracy: 12, measuredAt: new Date().toISOString(), mocked: false,
    }).status, 'CHECKED_IN');
  }
  assert.equal(status(a4).engagement.state, 'ESTABLISHED');
  assert.equal(status(a4).engagement.establishedActivity, appointment);
  assert.ok(rpc(a1, 'friend_commitment', 'status', payment).pointsEarned > 0);
  assert.equal(run(`select count(*) from app_private.v7_mock_deposits where proposal_id=${quote(appointment)} and refunded_at is not null;`), '3');
  const followupRecipients = `select string_agg(user_id::text,',' order by user_id) from public.notifications
    where title='첫 만남을 이어가 보세요' and path=${quote('/my-group?activity=' + appointment)};`;
  assert.equal(run(followupRecipients), '');
  run(`update public.private_user_data set notifications_enabled=true where user_id in (${[a1, a2, a3, a4].map((slot) => quote(uid(slot))).join(',')});
    update app_private.runtime set test_now=${quote(start)}::timestamptz+interval '2 hours';
    select app_private.friend_group_job(); select app_private.friend_group_job();`);
  assert.equal(run(followupRecipients), [a1, a2, a3].map(uid).sort().join(','));

  const [p1, p2, p3, p4] = [121, 122, 123, 124];
  const { room: preserveRoom, engagement: preserveTrial } = engagementGroup([p1, p2, p3, p4]);
  const previous = '88700000-0000-4000-8000-000000000002';
  const previousStart = engagementAppointment(preserveRoom, [p1, p2, p3], previous, 54);
  rpc(p1, 'friend_points', 'interest', { id: preserveRoom, peer: uid(p2), scope: 'friend_group', message: '다음에도 같이 산책해요.' });
  const [interest] = rpc(p2, 'activity_connections', 'inbox');
  rpc(p2, 'activity_connections', 'accept', { id: interest.id });
  rpc(p1, 'friend_points', 'interest', { id: preserveRoom, peer: uid(p3), scope: 'friend_group', message: '다음 주에도 산책할까요?' });
  const [unanswered] = rpc(p3, 'activity_connections', 'inbox');
  assert.equal(unanswered.state, 'PENDING');
  const previousPayment = { id: previous, version: 1, amount: 5000, agreed: true };
  for (const slot of [p1, p2, p3]) rpc(slot, 'friend_commitment', 'deposit', previousPayment);
  for (const slot of [p1, p2]) rpc(slot, 'friend_group', 'agree_activity', { id: previous, version: 1, agree: true });
  run(`update app_private.runtime set test_now=${quote(preserveTrial.deadline)};`);
  const [lateVote, expiryJob] = await Promise.all([
    concurrently(as(p3, select('friend_group', 'agree_activity', { id: previous, version: 1, agree: true }))),
    concurrently('select app_private.friend_group_job();'),
  ]);
  assert.ok(lateVote.error && !expiryJob.error, 'An agreement at the exact deadline cannot race past expiration');
  assert.equal(status(p1).state, 'IDLE');
  assert.equal(rpc(p1, 'friend_commitment', 'status', previousPayment).venue, '망원한강공원');
  assert.equal(rpc(p4, 'friend_commitment', 'status', previousPayment), null);
  assert.equal(rpc(p2, 'activity_connections', 'conversation', { scope: 'private', context: interest.id }).context.id, interest.id);
  const archived = rpc(p3, 'activity_connections', 'inbox').find(({ id }) => id === unanswered.id);
  assert.equal(archived.state, 'EXPIRED');
  assert.equal(archived.photo, null);
  assert.deepEqual(rpc(p4, 'activity_connections', 'inbox'), []);
  rejected(p3, 'activity_connections', 'accept', { id: unanswered.id }, '열 수 없는 메시지');
  rejected(p3, 'friend_group', 'agree_activity', { id: previous, version: 1, agree: true }, '참여할 수 있는 활동');
  run(`update app_private.runtime set test_now=${quote(previousStart)};`);
  const { nonce } = rpc(p1, 'friend_commitment', 'challenge', previousPayment);
  assert.equal(rpc(p1, 'friend_commitment', 'checkin', {
    ...previousPayment, nonce, lat: 37.5539, lon: 126.8959, accuracy: 12, measuredAt: new Date().toISOString(), mocked: false,
  }).status, 'CHECKED_IN');
  assert.equal(rpc(p1, 'friend_commitment', 'status', previousPayment).deposit, 'REFUNDED');
  assert.equal(status(p1).engagement.state, 'EXPIRED');

  const [r1, r2, r3, r4] = [131, 132, 133, 134];
  const { room: replanRoom, engagement: initialPlan } = engagementGroup([r1, r2, r3, r4]);
  const firstPlan = '88700000-0000-4000-8000-000000000003';
  const secondPlan = '88700000-0000-4000-8000-000000000004';
  const agreePlan = (id) => {
    for (const slot of [r1, r2, r3]) rpc(slot, 'friend_group', 'agree_activity', { id, version: 1, agree: true });
    assert.equal(status(r1).engagement.state, 'ACTIVITY_AGREED');
  };
  engagementAppointment(replanRoom, [r1, r2, r3], firstPlan, 54);
  agreePlan(firstPlan);
  run(`update app_private.runtime set test_now=${quote(initialPlan.deadline)};`);
  rpc(r1, 'friend_commitment', 'cancel', { id: firstPlan, version: 1 });
  const replan = status(r1).engagement;
  assert.equal(replan.state, 'EXTENDED');
  assert.equal(replan.extensionCount, 1);
  assert.equal(Date.parse(replan.deadline) - Date.parse(initialPlan.deadline), 24 * 60 * 60_000);
  engagementAppointment(replanRoom, [r1, r2, r3], secondPlan, 28);
  agreePlan(secondPlan);
  run(`update app_private.runtime set test_now=${quote(replan.deadline)};`);
  rpc(r1, 'friend_commitment', 'cancel', { id: secondPlan, version: 1 });
  assert.equal(status(r1).engagement.state, 'EXPIRED');
  assert.equal(run(`select count(*) from public.audit_logs where event='friend_engagement_replan' and entity=${quote(replanRoom)};`), '1');
  console.log('PASS V12.3 trial boundaries, concurrent cron and extension, current-version cost-free quorum, established GPS, single replan and expired-room appointment and relationship preservation');
} else if (!mode) {
  run(readFileSync(new URL('friend-group-first-activity.sql', import.meta.url), 'utf8'));
  run(readFileSync(new URL('friend-group-commitment.sql', import.meta.url), 'utf8'));
  console.log('PASS chosen venue, explicit pair, individual mock deposit, GPS refund, review and deadline');
  const offer = prepare();
  const id = { id: offer };
  for (const slot of [1, 2, 3]) assert.equal(rpc(slot, 'friend_group', 'accept', id).state, 'ACCEPTED');
  assert.equal(status(1).intro.length, 0);
  assert.equal(wallet(1).balance, 0);
  const group = rpc(4, 'friend_group', 'accept', id);
  assert.equal(group.state, 'ACTIVE');
  assert.equal(wallet(1).balance, 10);
  assert.equal(status(1).intro.length, 3);
  const intro = status(1).intro.find((person) => person.id === uid(2));
  assert.equal(typeof intro.age, 'number');
  assert.equal(intro.photo, null);
  assert.deepEqual(Object.keys(intro).sort(), ['age', 'gender', 'id', 'occupation', 'photo', 'region', 'seen']);
  assert.equal(status(1).intro.find((person) => person.id === uid(3)).age, null);
  const room = group.room;
  const ownerBody = { id: room, peer: uid(2), scope: 'friend_group' };
  const privacy = { shareBasics: false, sharePhoto: false, receive: false };
  rpc(2, 'friend_group', 'privacy', privacy);
  assert.equal(status(1).intro.find((person) => person.id === uid(2)).age, null);
  rejected(1, 'friend_points', 'interest', ownerBody, '현재 이 사람에게');
  assert.equal(wallet(1).balance, 10);
  rpc(2, 'friend_group', 'privacy', { ...privacy, receive: true });
  const interest = as(1, select('friend_points', 'interest', ownerBody));
  const retries = await Promise.all([concurrently(interest), concurrently(interest)]);
  assert.ok(retries.every((result) => !result.error && result.output === 'true'));
  assert.equal(wallet(1).balance, 5);
  assert.equal(wallet(1).entries.filter((entry) => entry.reason === 'interest').length, 1);
  const introId = run(`select id from app_private.activity_introductions where context_id='${room}';`);
  rpc(2, 'activity_connections', 'accept', { id: introId });
  assert.ok(status(1).members.find((person) => person.id === uid(2)).connected);
  assert.throws(() => run(as(1, 'select * from app_private.friend_points'), true),
    (error) => /permission denied/i.test(String(error.stderr)));

  const starts = run("select to_char(app_private.clock()+interval '4 days','YYYY-MM-DD\"T\"HH24:MI:SSOF');");
  const proposal = { room, id: '93000000-0000-4000-8000-000000000001', title: '한강 산책',
    venue: '공원 앞', budget: 0, minutes: 60, minimum: 2, options: [starts] };
  rejected(1, 'friend_activity', 'propose', { ...proposal, peer: uid(3) }, '서로 관심을 확인한');
  assert.equal(rpc(1, 'friend_points', 'program_cost', ownerBody), 0);
  assert.equal(rpc(1, 'friend_points', 'program_cost', { ...ownerBody, peer: uid(3) }), 5);
  rejected(1, 'friend_points', 'program_cost', { ...ownerBody, id: uid(4) }, '함께할 수 있는 상대');
  assert.ok(Array.isArray(rpc(1, 'friend_activity', 'suggest', { room }).interests));
  const message = rpc(1, 'app_command', 'send_message', { groupId: room, text: '주말에 산책할 사람 있나요?' });
  rpc(1, 'app_command', 'send_message', { groupId: room, text: '주말에 산책할 사람 있나요?' });
  assert.equal(wallet(1).balance, 10);
  rpc(2, 'app_command', 'send_message', { groupId: room, text: '응.', replyId: message.id });
  rpc(2, 'app_command', 'send_message', { groupId: room, text: '👍', replyId: message.id });
  assert.equal(wallet(2).entries.filter((entry) => entry.reason === 'reply').length, 1);
  const reward = wallet(2).entries.find((entry) => entry.reason === 'reply');
  const report = run(`insert into public.reports(reporter,target_user,reason,created_at)
    values('${uid(1)}','${uid(2)}','isolated test evidence',app_private.clock()) returning id;`);
  const adjustment = { id: reward.id, report, note: '검토한 신고에 따른 보상 회수' };
  rejected(30, 'friend_points', 'revoke_reward', adjustment, '위반 확인 기록');
  run(`update public.reports set status='RESOLVED' where id='${report}';`);
  const beforeAdjustment = wallet(2).balance;
  assert.equal(rpc(30, 'friend_points', 'revoke_reward', adjustment), true);
  assert.equal(rpc(30, 'friend_points', 'revoke_reward', adjustment), true);
  assert.equal(wallet(2).balance, beforeAdjustment - 1);
  assert.equal(run(`select count(*) from app_private.friend_points where reversed='${reward.id}' and moderation_report='${report}';`), '1');
  const activity = { room, id: proposal.id };
  rpc(1, 'friend_activity', 'propose', { ...proposal, costNote: '음료 각자 결제' });
  run(`update app_private.friend_group_activities set deposit_required=false where id=${quote(proposal.id)};`);
  rpc(1, 'friend_activity', 'vote', { ...activity, choices: [1] });
  rejected(1, 'friend_activity', 'confirm', { ...activity, option: 1 }, '최소 인원');
  const vote = as(2, select('friend_activity', 'vote', { ...activity, choices: [1] }));
  const votes = await Promise.all([concurrently(vote), concurrently(vote)]);
  assert.ok(votes.every((result) => !result.error && result.output === 'true'));
  assert.equal(run(`select quorum_notified from app_private.friend_group_activities where id='${proposal.id}';`), 't');
  assert.equal(wallet(2).entries.filter((entry) => entry.reason === 'vote').length, 1);
  rpc(1, 'friend_activity', 'confirm', { ...activity, option: 1 });
  assert.equal(rpc(2, 'friend_activity', 'list', { room })[0].confirmed, true);
  assert.equal(rpc(3, 'friend_activity', 'list', { room })[0].confirmed, false);
  assert.equal(rpc(3, 'friend_activity', 'list', { room })[0].costNote, '음료 각자 결제');
  rejected(1, 'friend_activity', 'attend', activity, '현재 활동 상태');
  rpc(2, 'friend_activity', 'withdraw', activity);
  assert.equal(rpc(1, 'friend_activity', 'list', { room })[0].state, 'VOTING');
  assert.deepEqual(rpc(1, 'friend_activity', 'list', { room })[0].choices, [1]);
  assert.deepEqual(rpc(2, 'friend_activity', 'list', { room })[0].choices, []);
  rpc(2, 'friend_activity', 'vote', { ...activity, choices: [1] });
  rpc(1, 'friend_activity', 'confirm', { ...activity, option: 1 });
  assert.equal(wallet(2).entries.filter((entry) => entry.reason === 'confirmed').length, 1);
  const pair = { ...proposal, id: '93000000-0000-4000-8000-000000000002', peer: uid(2) };
  const balance = wallet(1).balance;
  rpc(1, 'friend_activity', 'propose', pair);
  rpc(1, 'friend_activity', 'propose', pair);
  assert.equal(wallet(1).balance, balance);
  assert.ok(!wallet(1).entries.some((entry) => entry.reason === 'pair'));
  assert.ok(rpc(2, 'friend_activity', 'list', { room }).some((entry) => entry.id === pair.id));
  assert.ok(!rpc(3, 'friend_activity', 'list', { room }).some((entry) => entry.id === pair.id));
  rejected(3, 'friend_activity', 'vote', { room, id: pair.id, choices: [1] }, '확인할 수 없는 활동');

  run("begin; " + [1, 2, 3, 4, 5].map((n) =>
    `select app_private.friend_points_record('${uid(4)}','confirmed','cap:${n}',null,null);`).join(' ') + ' commit;');
  assert.equal(wallet(4).balance, 30);
  assert.equal(wallet(4).entries.filter((entry) => entry.reason === 'confirmed').length, 4);

  const previousClock = run('select test_now from app_private.runtime;');
  const attendance = (slot) => rpc(slot, 'friend_activity', 'list', { room }).find((item) => item.id === proposal.id).attendance;
  const earned = wallet(1).balance;
  run(`update app_private.runtime set test_now=${quote(starts)}::timestamptz+interval '2 hours';`);
  rejected(3, 'friend_activity', 'attend', activity, '확정된 참가자');
  rejected(1, 'friend_activity', 'attest', { ...activity, peers: [uid(2)] }, '먼저 내 참석');
  rpc(1, 'friend_activity', 'attend', activity);
  assert.equal(attendance(1), 'SELF');
  rejected(1, 'friend_activity', 'attest', { ...activity, peers: [uid(3)] }, '확정된 참가자');
  rpc(1, 'friend_activity', 'attest', { ...activity, peers: [uid(2)] });
  assert.equal(attendance(2), 'RECEIVED');
  rpc(2, 'friend_activity', 'attend', { ...activity, present: false });
  assert.equal(attendance(2), 'DISPUTED');
  rpc(2, 'friend_activity', 'attend', activity);
  rpc(2, 'friend_activity', 'attest', { ...activity, peers: [uid(1)] });
  assert.equal(attendance(1), 'PEER');
  assert.equal(attendance(2), 'PEER');
  assert.equal(wallet(1).balance, earned);
  run(`update app_private.runtime set test_now=${previousClock ? quote(previousClock) : 'null'};`);

  const paymentStarts = run("select to_char(app_private.clock()+interval '6 days','YYYY-MM-DD\"T\"HH24:MI:SSOF');");
  const paymentActivity = { ...proposal, id: '93000000-0000-4000-8000-000000000003', minimum: 3,
    options: [paymentStarts] };
  const payment = { id: paymentActivity.id, version: 1, amount: 5000, agreed: true };
  rpc(1, 'friend_activity', 'propose', paymentActivity);
  for (const slot of [1, 2, 3, 4]) rpc(slot, 'friend_activity', 'vote', { room, id: payment.id, choices: [1] });
  rpc(1, 'friend_activity', 'confirm', { room, id: payment.id, option: 1, venueId: 'mangwon' });
  const results = await Promise.all([1, 1, 2, 3].map((slot) =>
    concurrently(as(slot, select('friend_commitment', 'deposit', payment)))));
  assert.ok(results.every((result) => !result.error), 'Simultaneous deposits and retry should complete');
  assert.equal(rpc(1, 'friend_commitment', 'status', payment).funded, 3);
  assert.equal(rpc(4, 'friend_commitment', 'status', payment).deposit, null);
  assert.equal(run(`select count(*) from app_private.v7_mock_deposits where proposal_id=${quote(payment.id)};`), '3');
  assert.equal(rpc(3, 'friend_commitment', 'withdraw', payment).status, 'CANCELLED');
  assert.equal(rpc(1, 'friend_commitment', 'status', payment).deposit, 'REFUNDED');
  assert.equal(rpc(2, 'friend_commitment', 'status', payment).deposit, 'REFUNDED');
  assert.equal(rpc(4, 'friend_commitment', 'status', payment).deposit, null);
  console.log('PASS concurrent individual deposits, duplicate request and withdrawal below quorum');

  const wish = { activity: 'tennis', region: '마포구', slot: 'WEEKEND_AM', budget: 10000,
    beginner: true, frequency: 'ONCE', nearby: false, groupRoom: room };
  rpc(1, 'activity_demand', 'save', wish);
  assert.equal(rpc(1, 'activity_demand', 'mine', { groupRoom: room }).length, 1);
  assert.equal(rpc(2, 'activity_demand', 'mine', { groupRoom: room }).length, 0);
  rpc(1, 'activity_demand', 'withdraw', wish);
  assert.equal(rpc(1, 'activity_demand', 'mine', { groupRoom: room }).length, 0);
  rpc(2, 'app_command', 'block', { userId: uid(1) });
  assert.equal(status(2).intro.some((person) => person.id === uid(1)), false);
  assert.equal(run(as(2, `select count(*) from public.messages where id='${message.id}'`)), '0');
  rpc(2, 'app_command', 'leave_group', { groupId: room });
  assert.equal(status(2).state, 'IDLE');
  rejected(2, 'friend_activity', 'list', { room }, '내 친구 그룹');
  assert.equal(rpc(2, 'friend_group', 'join', profile).state, 'WAITING');
  assert.ok(wallet(2).balance >= 10);
  console.log('PASS matching preferences, access, concurrent point writes, free pair proposals, voting, withdrawal, attendance and requeue');
} else {
  assert.fail(`Unknown friend-group fixture: ${mode}`);
}
