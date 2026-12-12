import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { applyLocalMigrations, projectRoot, runDatabase } from './local-db.mjs';
import { stackEnvironment } from './local-env.mjs';
import browser from '../frontend/tests/e2e/run.cjs';

const integration = 'frontend/tests/integration/';
const database = {
  'friend-groups': [integration + 'friend-groups.mjs'],
  socialing: [integration + 'friend-groups.mjs', 'socialing'],
  'pilot-readiness': [integration + 'pilot-readiness.mjs'],
  'release-security': [integration + 'release-security.mjs'],
  'friend-group-activation': [integration + 'friend-groups.mjs', 'activation'],
  'friend-group-conversation': [integration + 'friend-groups.mjs', 'conversation'],
  'social-groups': ['--test', '--test-force-exit', integration + 'social-groups.test.mjs'],
  'meeting-proposals': [integration + 'meeting-proposals.mjs'],
  'program-enrollment': [integration + 'program-enrollment.mjs'],
  'supplier-direct-meetings': [integration + 'supplier-programs.mjs'],
  'joint-enrollment': [integration + 'supplier-programs.mjs', 'joint-business'],
  'activity-connections': [integration + 'supplier-programs.mjs', 'activity-connections'],
  'community-quality': [integration + 'supplier-programs.mjs', 'community-quality'],
};
const benchmarks = {
  'friend-groups': [integration + 'friend-groups.mjs', 'benchmark'],
  socialing: [integration + 'friend-groups.mjs', 'benchmark-socialing'],
  proposals: [integration + 'meeting-proposals.mjs', 'benchmark'],
  programs: [integration + 'program-enrollment.mjs', 'benchmark'],
  suppliers: [integration + 'supplier-programs.mjs', 'benchmark'],
  'suppliers-scaled': [integration + 'supplier-programs.mjs', 'benchmark-scaled'],
  'community-pods': [integration + 'supplier-programs.mjs', 'community-pods-benchmark'],
  'people-search': [integration + 'supplier-programs.mjs', 'benchmark-search'],
};
const configurations = { database, e2e: Object.fromEntries(browser.map((name) =>
  [name, ['frontend/tests/e2e/run.cjs', name]])), benchmark: benchmarks };

// Resolve the stack by the temporary working directory, even if a developer selected another stack.
delete process.env.SUPABASE_STACK;
const env = { ...process.env, SUPABASE_EXPERIMENTAL_STACK: '1' };

async function command(executable, args, options = {}) {
  const child = spawn(executable, args, { cwd: projectRoot, env, stdio: 'inherit', ...options });
  const [code, signal] = await once(child, 'exit');
  if (code !== 0) throw new Error(`${args[0]} failed (${signal ?? code}).`);
}

function stackFiles() {
  const options = { cwd: projectRoot, encoding: 'utf8' };
  const tracked = execFileSync('git', ['ls-files', '-z', '--', 'infrastructure/supabase'], options);
  const newFixturesAndMigrations = execFileSync('git', ['ls-files', '-z', '--other', '--exclude-standard',
    '--', 'infrastructure/supabase/migrations/*.sql', 'infrastructure/supabase/fixtures/', 'infrastructure/supabase/functions/'], options);
  return (tracked + newFixturesAndMigrations).split('\0').filter((file) =>
    /^infrastructure\/supabase\/(?:config\.toml$|seed\.sql$|supabase\.lock$|(?:fixtures|functions|migrations)\/)/.test(file)
    && !file.split('/').some((part) => part.startsWith('.env')));
}

function supabase(workdir, args) {
  return command('npm', ['exec', '--yes', '--package=supabase@3.5.0', '--',
    'supabase', ...args, '--workdir', workdir], { stdio: ['ignore', 'ignore', 'inherit'] });
}

function copyStackFiles(root, accepts) {
  for (const file of stackFiles()) {
    if (!accepts(file)) continue;
    const source = join(projectRoot, file);
    if (!lstatSync(source, { throwIfNoEntry: false })?.isFile()) continue;
    const target = join(root, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
  }
}

const versionOf = (file) => file.match(/\/migrations\/(\d+)_/)?.[1];

function prepareStack(root, ports, version = '999999999999') {
  copyStackFiles(root, (file) => !versionOf(file) || versionOf(file) <= version);
  const config = join(root, 'infrastructure/supabase/config.toml');
  const contents = readFileSync(config, 'utf8').replace(
    /^(port\s*=\s*)5432([123])$/gm, (_, assignment, index) => assignment + ports[Number(index) - 1],
  );
  writeFileSync(config, contents);
}

async function verifyUpgrade(label, version, explain) {
  const ports = ['61651', '61652', '61653'];
  const [apiPort, dbPort] = ports;
  const root = mkdtempSync(join(homedir(), '.find-friend-upgrade-'));
  const workdir = join(root, 'infrastructure');
  let installed = false;
  try {
    prepareStack(root, ports, version);
    runDatabase('install', { workdir });
    installed = true;
    runDatabase('start', { workdir });
    const url = new URL(stackEnvironment({ workdir, apiPort, dbPort }).DB_URL);
    assert.equal(url.port, dbPort);
    const psql = (input) => execFileSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], {
      input, encoding: 'utf8', env: { ...env, PGHOST: url.hostname, PGPORT: url.port,
        PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1) },
    }).trim();
    const friendGroups = label !== 'v10';
    const exchange = ['v11.1', 'v11.2', 'v11.3', 'v12', 'v12.1', 'v12.2'].includes(label);
    const fixture = readFileSync(join(projectRoot, integration, 'friend-group-upgrade.sql'), 'utf8');
    const [baseFixtures, groupFixtures, exchangeFixtures] = fixture.split(/^-- V11(?:\.1)? fixture follows\.$/m);
    psql(baseFixtures + (friendGroups ? groupFixtures : '') + (exchange ? exchangeFixtures : ''));
    const tables = ['public.profiles', 'public.groups', 'public.group_members', 'public.messages',
      'app_private.experience_members', 'app_private.experience_finance', 'app_private.experience_attendance'];
    if (friendGroups) tables.push('app_private.friend_group_matches', 'app_private.friend_group_offers',
      'app_private.friend_group_queue', 'app_private.friend_group_activities',
      'app_private.friend_group_ballots', 'app_private.friend_points');
    if (exchange) tables.push('app_private.program_exchange_plans');
    if (['v12', 'v12.1', 'v12.2'].includes(label)) {
      psql(`insert into app_private.v12_payments(proposal,person,version,policy_version,channel_mode,store_id,channel_key,
        transaction_id,state,pending_until,paid_at,returned_at,provider_at,refund_reason,retry_count,next_attempt)
        values('60000000-0000-4000-8000-000000000070','10000000-0000-4000-8000-000000000001',1,
          'old-policy','LIVE','fixture-store','fixture-channel','old-payment','REFUNDED',statement_timestamp(),
          statement_timestamp()-interval '1 day',statement_timestamp()-interval '1 hour',statement_timestamp()-interval '1 hour',
          'ATTENDED',3,null)`);
      tables.push('app_private.v12_payments');
    }
    const addedColumns = {
      'app_private.v12_payments': ['lease_expires_at'],
      'app_private.friend_group_matches': ['activation_v113','created_at','replacements'],
      'app_private.friend_group_queue': ['disclosure_at','respond_by','reminder_at', ...(version < '202612090083' ? ['interests'] : [])],
      'app_private.friend_group_activities': ['deposit_required','system_template','closes_at',
        ...(version < '202612090085' ? ['cost_note','quorum_notified'] : [])],
      'app_private.friend_group_ballots': version < '202612090085' ? ['absent','peers'] : [],
      'app_private.friend_points': version < '202612090084' ? ['moderation_report','adjustment_note'] : [],
    };
    const columns = (table) => (addedColumns[table] ?? []).map((name) => `'${name}'`).join(',');
    const snapshot = () => tables.map((table) => psql(`select count(*)||':'||md5(string_agg(row,row order by row)) from
      (select (to_jsonb(t)-array[${columns(table)}]::text[])::text row from ${table} t) s;`));
    const before = snapshot();
    assert.ok(before.every(Boolean), 'Historical tables must contain fixture data');
    const plans = explain && readFileSync(join(projectRoot, integration, 'friend-group-plans.sql'), 'utf8');
    if (plans) console.log('V11.2 execution plans\n' + psql(plans));
    const pending = stackFiles().filter((file) => versionOf(file) > version);
    copyStackFiles(root, (file) => pending.includes(file));
    assert.equal(applyLocalMigrations({ workdir }), pending.length);
    assert.equal(applyLocalMigrations({ workdir }), 0);
    assert.deepEqual(snapshot(), before);
    if (plans) console.log('Current execution plans\n' + psql(plans));
    process.stdout.write(`PASS ${label.toUpperCase()} → current, ${pending.length} migrations, ${tables.length} preserved tables, no second application\n`);
  } finally {
    if (installed) await supabase(workdir, ['stack', 'destroy', '--yes']);
    rmSync(root, { recursive: true, force: true });
  }
}

async function waitForExpo(url, web) {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (web.exitCode !== null || web.signalCode !== null) throw new Error('Expo exited before it was ready.');
    const response = await fetch(url + '/status', { signal: AbortSignal.timeout(1_000) }).catch(() => null);
    if (response?.ok && await response.text() === 'packager-status:running') return;
    await delay(1_000);
  }
  throw new Error('Expo did not become ready.');
}

async function verifyDevSession(apiUrl) {
  const response = await fetch(apiUrl + '/functions/v1/dev-session', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    signal: AbortSignal.timeout(10_000),
  });
  const body = await response.json().catch(() => null);
  if (response.status !== 400 || body?.error !== 'Invalid account') {
    throw new Error(`Supabase dev-session is unavailable (HTTP ${response.status}). Check the native Edge Function project path.`);
  }
}

async function run(kind, names, extra) {
  const ports = kind === 'e2e' ? ['61641', '61642', '61643'] : ['61631', '61632', '61633'];
  const [apiPort, dbPort] = ports;
  // Supabase CLI v3.5.0's native Edge Runtime on Linux cannot read projects under /tmp.
  const root = mkdtempSync(join(homedir(), '.find-friend-test-'));
  const workdir = join(root, 'infrastructure');
  let started = false;
  let web;
  let webExited;
  try {
    prepareStack(root, ports);
    runDatabase('install', { workdir });
    started = true;
    runDatabase('start', { workdir });
    const stack = stackEnvironment({ workdir, apiPort, dbPort });
    await verifyDevSession(stack.API_URL);

    const testEnv = { ...env, DONGNE_TEST_STACK_DIR: workdir, DONGNE_TEST_API_PORT: apiPort, DONGNE_TEST_DB_PORT: dbPort };
    if (kind === 'e2e') {
      const webPort = '18081';
      const url = 'http://localhost:' + webPort;
      Object.assign(testEnv, {
        DONGNE_E2E_STACK_DIR: workdir, DONGNE_E2E_API_PORT: apiPort, DONGNE_E2E_DB_PORT: dbPort,
        DONGNE_E2E_URL: url,
      });
      web = spawn(process.execPath, [join(projectRoot, 'node_modules/expo/bin/cli'), 'start',
        '--web', '--host', 'localhost', '--port', webPort], {
        cwd: join(projectRoot, 'frontend'), stdio: ['ignore', 'inherit', 'inherit'],
        env: { ...env, CI: 'true', EXPO_NO_DOTENV: '1',
          EXPO_PUBLIC_DONGNE_DEV_SUPABASE_URL: stack.API_URL, EXPO_PUBLIC_DONGNE_DEV_SUPABASE_KEY: stack.PUBLISHABLE_KEY,
          EXPO_PUBLIC_DONGNE_DEV_APP_MODE: 'mock' },
      });
      webExited = once(web, 'close');
      await Promise.race([
        waitForExpo(url, web),
        webExited.then(() => { throw new Error('Expo exited before it was ready.'); }),
      ]);
    }

    let failures = 0;
    for (const [index, name] of names.entries()) {
      console.log(`\n[${kind}] ${name}`);
      if (index) {
        await supabase(workdir, ['db', 'reset', '--local']);
        await verifyDevSession(stack.API_URL);
      }
      try {
        await command(process.execPath, [...configurations[kind][name], ...extra], { env: testEnv });
        console.log(`PASS ${name}`);
      } catch (error) {
        failures++;
        console.error(`FAIL ${name}: ${error.message}`);
      }
    }
    if (failures) throw new Error(`${failures}/${names.length} ${kind} suites failed.`);
  } finally {
    if (web) {
      web.kill();
      await webExited.catch(() => undefined);
    }
    if (started) await supabase(workdir, ['stack', 'destroy', '--yes']);
    rmSync(root, { recursive: true, force: true });
  }
}

async function main() {
  const [kind, ...selection] = process.argv.slice(2);
  if (kind === 'upgrade') {
    const explain = selection[0] === '--plans';
    if (selection.length && (!explain || selection.length !== 1)) throw new Error('Use upgrade or upgrade --plans.');
    for (const [label, version] of [
      ['v10', '202612090078'], ['v11', '202612090081'], ['v11.1', '202612090086'],
      ['v11.2', '202612100087'], ['v11.3', '202612100091'], ['v12', '202612100097'], ['v12.1', '202612100102'], ['v12.2', '202612110104'], ['v12.3', '202612110108'],
    ]) {
      await verifyUpgrade(label, version, explain && label === 'v11.2');
    }
    return;
  }
  if (!Object.hasOwn(configurations, kind)) throw new Error('Choose database, e2e, benchmark, or upgrade.');
  const available = configurations[kind];
  if (selection.length === 1 && selection[0] === '--list') {
    console.log(Object.keys(available).join('\n'));
    return;
  }
  if (kind === 'benchmark' && (!selection.length || selection[0].startsWith('--'))) selection.unshift('people-search');
  const extra = kind === 'benchmark' ? selection.splice(1) : [];
  const names = [...new Set(selection.length ? selection : Object.keys(available))];
  if (names.some((name) => !Object.hasOwn(available, name))) {
    throw new Error('Choose from: ' + Object.keys(available).join(', '));
  }
  await run(kind, names, extra);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
