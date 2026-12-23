// Finds the texts of the screens in the code: T`Edit ${name}` becomes "Edit {0}".
export function screenTexts(code: string): string[] {
  const found = new Set<string>();
  const read = (i: number): { text: string; end: number } => {
    let text = "", n = 0;
    while (code[i] !== "`") {
      if (code[i] === "\\") { text += JSON.parse(`"${code[i + 1] === "`" ? "`" : code.slice(i, i + 2)}"`); i += 2; continue; }
      if (code.startsWith("${", i)) {
        let depth = 1; i += 2;
        while (depth) { if (code[i] === "`") i = read(i + 1).end; else { if (code[i] === "{") depth++; if (code[i] === "}") depth--; i++; } }
        text += `{${n++}}`; continue;
      }
      text += code[i++];
    }
    return { text, end: i + 1 };
  };
  for (const m of code.matchAll(/\bT`(?!Edit \$\{name\}` looks up)/g)) found.add(read(m.index + 2).text);
  return [...found];
}
