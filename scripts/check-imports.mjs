import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';

const root = resolve(process.argv[2] ?? 'frontend/src');
const platformSuffixes = ['', '.web', '.native', '.ios', '.android'];
const extensions = ['.ts', '.tsx'];
const files = readdirSync(root, { recursive: true }).filter((name) => /\.[cm]?tsx?$/.test(name) && !name.endsWith('.d.ts'));
const sourceFiles = new Set(files.map((file) => join(root, file)));
const retiredPaths = ['features/v7-market', 'components/invite-card', 'components/person-card', 'components/profile-form',
  'components/social-mode', 'features/discovery/seoul-boundaries'];

// Cross-feature composition uses these named entry points. Each entry lists its consumers and the UI or contract shared.
const publicModules = new Map([
  ['activity-connections/EligiblePeerPicker', ['joint-experiences']], // Shared eligible recipients for joint requests.
  ['activity-connections/InterestMessageComposer', ['experiences', 'friend-groups']], // Same interest composer after verified attendance.
  ['activity-connections/ParticipantBoard', ['experience-programs', 'recruitment']], // Participant visibility on both activity types.
  ['activity-connections/ProgramReport', ['experience-programs']], // Reporting and safety surfaces mounted by programs.
  ['activity-connections/SafetyForm', ['experience-programs']],
  ['activity-connections/SocialPod', ['experience-programs']], // Pod UI inside the cohort journey.
  ['ai/config', ['activities', 'experience-programs', 'meeting-intents', 'social-profile']], // Gateway capability flags.
  ['contact-privacy/ContactPrivacy', ['social-profile']], // Contact controls in account settings.
  ['discovery/PreferenceSettings', ['social-profile']], // Discovery and transit settings from the account screen.
  ['discovery/TransitConsent', ['social-profile']],
  ['discovery/preferences', ['groups']], // Refresh eligibility of an existing invitation.
  ['experience-programs/ActivitySearchFilters', ['joint-experiences']], // Same search controls in the contextual activity picker.
  ['experience-programs/activity-search', ['joint-experiences']],
  ['experience-programs/ActivityDemand', ['discovery', 'friend-groups']], // Report unmet activity demand from both entry points.
  ['experience-programs/ActivityList', ['discovery']], // Shared public program rail.
  ['experience-programs/MyProgramList', ['meetings']], // Program bookings on the appointments screen.
  ['experience-programs/ProgramCard', ['recruitment']], // Program summary alongside open groups.
  ['experience-programs/availability', ['discovery']], // Shared rules for activity filters.
  ['experience-programs/connections-api', ['discovery', 'joint-experiences']], // Program participation facts and query keys.
  ['experiences/Followup', ['meetings']], // Follow-up after a verified meeting.
  ['experiences/Preferences', ['social-profile']], // Activity notification settings.
  ['experiences/lightning-sharing', ['lightning-meetings']], // Sharing a meeting in group memories.
  ['friend-groups/GroupChatActions', ['chat']], // Friend-group prompts embedded in chat.
  ['friend-groups/GroupChatIntro', ['chat']], // First-use and revisitable introductions in chat.
  ['friend-groups/PointWallet', ['social-profile']], // Wallet embedded in the profile tab.
  ['groups/ChatGroupSettings', ['chat']], // Existing chat room membership and settings UI.
  ['lightning-meetings/LightningList', ['meetings']], // Lightning plans on the appointments screen.
  ['maps/KakaoBase', ['discovery']], // Map rendering for discovery and group memories.
  ['maps/SeoulBase', ['discovery', 'experiences']],
  ['meeting-intents/ActivityPicker', ['discovery', 'people-discovery']], // Shared activity and intent inputs.
  ['meeting-intents/IntentConditions', ['discovery']],
  ['meeting-intents/IntentSummary', ['discovery']],
  ['meeting-opportunities/Discovery', ['activities', 'meeting-proposals', 'people-discovery']], // Person/activity entry sections.
  ['meeting-proposals/ProposalRow', ['meeting-opportunities', 'meetings']], // Proposal summaries and terms.
  ['meeting-proposals/ProposalTerms', ['meeting-opportunities', 'people-discovery']],
  ['meetings/state', ['deposits']], // Version-specific deposit eligibility.
  ['people-discovery/DiscoveryPreview', ['activity-connections', 'chat', 'experience-programs', 'recruitment']], // Contextual people preview.
  ['people-discovery/People', ['discovery']], // People results inside combined search.
  ['recruitment/navigation', ['activities', 'market-experiments', 'meeting-opportunities']], // Named navigation for recruitment criteria.
  ['relationships/MeetingGroup', ['meeting-proposals']], // Create a group after a verified proposal.
  ['situations/FriendSituations', ['relationships']], // Activity presets in the relationship flow.
  ['social-profile/lifestyle', ['experiences', 'people-discovery', 'recruitment']], // Public lifestyle field presentation.
  ['social-stories/DiscoveryStories', ['meeting-opportunities']], // Story entry in discovery.
  ['social-stories/StoryPreview', ['discovery', 'meeting-opportunities', 'social-profile']],
]);
const pureRules = new Set(['discovery/model', 'discovery/search', 'experience-programs/availability', 'meetings/state']);
const problems = new Set();

function references(file) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const imports = [];
  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const isTypeOnly = ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly : node.isTypeOnly;
      const names = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
      const hasOnlyTypeSpecifiers = names && (ts.isNamedImports(names) || ts.isNamedExports(names))
        && names.elements.length > 0 && names.elements.every((item) => item.isTypeOnly)
        && !(ts.isImportDeclaration(node) && node.importClause?.name);
      imports.push({ name: node.moduleSpecifier.text, runtime: !isTypeOnly && !hasOnlyTypeSpecifiers });
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      imports.push({ name: node.argument.literal.text, runtime: false });
    } else if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])
      && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      imports.push({ name: node.arguments[0].text, runtime: true });
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return imports;
}

const describe = (file) => relative(root, file);
function resolveTargets(file, name) {
  if (name.startsWith('@/assets/')) {
    const assets = resolve(root, '../assets');
    const filePath = resolve(assets, name.slice('@/assets/'.length));
    if (!filePath.startsWith(assets + '/') || !statSync(filePath, { throwIfNoEntry: false })?.isFile())
      problems.add(`Unresolved asset alias: ${describe(file)} → ${name}`);
    return [];
  }
  const path = name.startsWith('@/') ? resolve(root, name.slice(2))
    : name.startsWith('.') ? resolve(dirname(file), name) : null;
  if (!path) return [];
  const module = describe(path).replace(/\.[cm]?tsx?$/, '');
  if (retiredPaths.some((retired) => module === retired || module.startsWith(retired + '/')))
    problems.add(`Retired module: ${describe(file)} → ${name}`);
  const options = [path, ...[path, join(path, 'index')].flatMap((base) =>
    platformSuffixes.flatMap((platform) => extensions.map((extension) => base + platform + extension)))];
  const targets = options.filter((target) => sourceFiles.has(target));
  if (name.startsWith('@/') && !targets.length) problems.add(`Unresolved alias: ${describe(file)} → ${name}`);
  return targets;
}

const featureOf = (file) => file.startsWith('features/') ? file.split('/')[1] : undefined;
const isPure = (module) => module.endsWith('/contract') || module.endsWith('-contract') || pureRules.has(module);
function checkLayer(from, to) {
  const [sourceLayer, owner] = from.split('/');
  const [targetLayer] = to.split('/');
  const destination = to.replace(/\.[cm]?tsx?$/, '').replace(/\.(web|native|ios|android)$/, '');
  const targetFeature = featureOf(to);
  let reason;
  if (targetLayer === 'app' && sourceLayer !== 'app') reason = 'Route imported outside app';
  else if (['components', 'design'].includes(sourceLayer) && targetFeature) reason = 'Shared UI imported feature';
  else if (sourceLayer === 'infrastructure' && ['app', 'components', 'design', 'features'].includes(targetLayer))
    reason = 'Infrastructure imported app or UI';
  else if (sourceLayer === 'features' && isPure(from.replace(/\.[cm]?tsx?$/, '')) && (to.endsWith('.tsx')
    || ['components', 'design'].includes(targetLayer) || (targetFeature && destination.endsWith('/api'))))
    reason = 'Domain rule imported UI or feature request hooks';
  else if (sourceLayer === 'features' && targetFeature && owner !== targetFeature && !/^[^/]+\/(?:api|contract)$/.test(destination.slice(9))
    && !publicModules.get(destination.slice(9))?.includes(owner))
    reason = 'Feature imported a private module';
  if (reason) problems.add(`${reason}: ${from} → ${to}`);
}

const runtimeGraph = new Map();
const crossFeatureEdges = new Set();
for (const file of sourceFiles) {
  const from = describe(file);
  const runtime = new Set();
  const pure = featureOf(from) && isPure(from.replace(/\.[cm]?tsx?$/, ''));
  for (const { name, runtime: atRuntime } of references(file)) {
    if (pure && ['react', 'react-native', 'expo-router', '@tanstack/react-query'].includes(name))
      problems.add(`Domain rule imported a UI or request library: ${from} → ${name}`);
    for (const target of resolveTargets(file, name)) {
      const to = describe(target);
      checkLayer(from, to);
      if (atRuntime) {
        runtime.add(target);
        if (featureOf(from) && featureOf(to) && featureOf(from) !== featureOf(to)) crossFeatureEdges.add(`${from} → ${to}`);
      }
    }
  }
  runtimeGraph.set(file, runtime);
}

const visited = new Set();
const path = new Set();
function inspect(file) {
  if (path.has(file)) {
    const cycle = [...path].slice([...path].indexOf(file)).concat(file);
    problems.add('Circular import: ' + cycle.map(describe).join(' → '));
    return;
  }
  if (visited.has(file)) return;
  path.add(file);
  for (const target of runtimeGraph.get(file)) inspect(target);
  path.delete(file);
  visited.add(file);
}

for (const file of runtimeGraph.keys()) inspect(file);
console.log(`Checked ${runtimeGraph.size} source files and ${crossFeatureEdges.size} cross-feature runtime imports.`);
if (problems.size) {
  console.error([...problems].join('\n'));
  process.exitCode = 1;
}
