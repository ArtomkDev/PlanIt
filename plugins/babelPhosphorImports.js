module.exports = ({ types, caller }) => {
  const nativeRelease = caller(info => info?.isDev === false && ['android', 'ios'].includes(info.platform));
  return {
    visitor: {
      ExportDefaultDeclaration(exportPath, state) {
        if (!nativeRelease) return;
        const icon = /[/\\]phosphor-react-native[/\\]src[/\\]defs[/\\]([^/\\]+)\.tsx$/.exec(state.filename)?.[1];
        if (!icon) return;
        const weights = exportPath.node.declaration;
        if (!types.isNewExpression(weights) || !types.isIdentifier(weights.callee, { name: 'Map' })
          || !types.isArrayExpression(weights.arguments[0])) return;
        // Each weight embeds a separate set of SVG paths. Only winter artwork uses thin.
        const entries = weights.arguments[0];
        entries.elements = entries.elements.filter(entry => {
          const weight = entry?.elements?.[0]?.value;
          return weight !== 'light' && (weight !== 'thin' || icon === 'Snowflake');
        });
      },
      ImportDeclaration(importPath) {
        const { node } = importPath;
        if (node.source.value !== 'phosphor-react-native' || node.importKind === 'type') return;
        const remaining = [];
        const icons = [];
        for (const specifier of node.specifiers) {
          if (!types.isImportSpecifier(specifier) || specifier.importKind === 'type' || specifier.imported.name === 'IconContext') {
            remaining.push(specifier);
            continue;
          }
          const name = specifier.imported.name;
          const icon = name.endsWith('Icon') ? name.slice(0, -4) : name;
          icons.push(types.importDeclaration([specifier], types.stringLiteral(`phosphor-react-native/src/icons/${icon}`)));
        }
        if (icons.length === 0) return;
        if (remaining.length) icons.unshift(types.importDeclaration(remaining, node.source));
        importPath.replaceWithMultiple(icons);
      },
    },
  };
};
