import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const containers = new Set([
  'View', 'SafeAreaView', 'ScrollView', 'Pressable', 'TouchableOpacity', 'Row', 'Card', 'Screen', 'GlassSurface',
]);

export function rawTextIssues(content, file = 'screen.tsx', program) {
  const source = program?.getSourceFile(file) ?? ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const checker = program?.getTypeChecker();
  const issues = [];
  const report = (node, message) => {
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
    issues.push(`${file}:${line + 1}:${character + 1} ${message}`);
  };
  function mayRenderText(condition) {
    if (ts.isPropertyAccessExpression(condition) && condition.name.text === 'length') return true;
    if (ts.isStringLiteralLike(condition)) return condition.text === '';
    if (ts.isNumericLiteral(condition)) return Number(condition.text) === 0;
    function canBeEmpty(type) {
      if (type.isUnion()) return type.types.some(canBeEmpty);
      if (type.isLiteral()) return type.value === '' || type.value === 0;
      return Boolean(type.flags & (ts.TypeFlags.String | ts.TypeFlags.Number));
    }
    return checker ? canBeEmpty(checker.getTypeAtLocation(condition)) : false;
  }
  function checkChild(node) {
    if (ts.isJsxText(node)) {
      if (node.getFullText(source).trim()) report(node, 'Wrap raw JSX text in Text or T.');
    } else if (ts.isJsxFragment(node)) node.children.forEach(checkChild);
    else if (ts.isJsxExpression(node) && node.expression) checkChild(node.expression);
    else if (ts.isParenthesizedExpression(node)) checkChild(node.expression);
    else if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node) || ts.isTemplateExpression(node)) {
      report(node, 'Wrap text and number expressions in Text or T.');
    } else if (ts.isConditionalExpression(node)) {
      checkChild(node.whenTrue);
      checkChild(node.whenFalse);
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      if (mayRenderText(node.left)) report(node.left, 'Use a boolean condition or return null instead of rendering an empty string or zero.');
      checkChild(node.right);
    }
  }
  function visit(node) {
    if (ts.isJsxElement(node) && containers.has(node.openingElement.tagName.getText(source))) {
      node.children.forEach(checkChild);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return issues;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = ts.getParsedCommandLineOfConfigFile('frontend/tsconfig.json', {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
  if (!config) throw new Error('Cannot read tsconfig.json.');
  const program = ts.createProgram(config.fileNames, config.options);
  const issues = program.getSourceFiles().filter((file) => /(?:^|\/)src\/.*\.tsx$/.test(file.fileName) && !file.fileName.includes('/node_modules/'))
    .flatMap((file) => rawTextIssues(file.text, file.fileName, program));
  if (issues.length) {
    console.error(issues.join('\n'));
    process.exitCode = 1;
  } else console.log('Native JSX text checks passed.');
}
