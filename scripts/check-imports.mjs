import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';

const root = resolve('frontend/src');
const routeRoot = join(root, 'app');
const sourcePattern = /\.[cm]?tsx?$/;
const platformSuffixes = ['', '.web', '.native', '.ios', '.android'];
const extensions = ['.ts', '.tsx'];
const files = readdirSync(root, { recursive: true }).filter((name) => sourcePattern.test(name) && !name.endsWith('.d.ts'));
const sourceFiles = new Set(files.map((file) => join(root, file)));

function dependencies(file) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const dependencies = [];
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const isTypeOnly = ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly : node.isTypeOnly;
      const names = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
      const hasOnlyTypeSpecifiers = names && (ts.isNamedImports(names) || ts.isNamedExports(names))
        && names.elements.length > 0 && names.elements.every((item) => item.isTypeOnly)
        && !(ts.isImportDeclaration(node) && node.importClause?.name);
      if (!isTypeOnly && !hasOnlyTypeSpecifiers && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))
        dependencies.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])
      && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      dependencies.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return dependencies.flatMap((name) => {
    const path = name.startsWith('@/') ? resolve(root, name.slice(2))
      : name.startsWith('.') ? resolve(dirname(file), name) : null;
    if (!path) return [];
    const options = [path, ...[path, join(path, 'index')].flatMap((base) =>
      platformSuffixes.flatMap((platform) => extensions.map((extension) => base + platform + extension)))];
    return options.filter((target) => sourceFiles.has(target));
  });
}

const graph = new Map([...sourceFiles].map((file) => [file, dependencies(file)]));
const visited = new Set();
const path = new Set();
const problems = new Set();
function inspect(file) {
  if (path.has(file)) {
    const cycle = [...path].slice([...path].indexOf(file)).concat(file);
    problems.add('Circular import: ' + cycle.map((item) => relative(root, item)).join(' → '));
    return;
  }
  if (visited.has(file)) return;
  path.add(file);
  for (const target of graph.get(file)) {
    if (target.startsWith(routeRoot + '/') && !file.startsWith(routeRoot + '/'))
      problems.add('Route imported by ' + relative(root, file) + ': ' + relative(root, target));
    inspect(target);
  }
  path.delete(file);
  visited.add(file);
}
for (const file of graph.keys()) inspect(file);
if (problems.size) {
  console.error([...problems].join('\n'));
  process.exitCode = 1;
} else console.log(`Checked ${graph.size} source files for runtime cycles and imports into routes.`);
