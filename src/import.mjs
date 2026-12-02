import { layoutTree } from './layout.mjs';
import { joinAnnotations, joinMetadataTable } from './annotations.mjs';

const NEGATIVE_EPSILON = -1e-6;

export function detectDelimiter(headerLine) {
  if (headerLine.includes('\t')) return '\t';
  if (headerLine.includes(',')) return ',';
  return '\t';
}

export function parseDelimitedRow(line, delimiter) {
  if (delimiter !== ',') return line.split(delimiter);
  const fields = [];
  let field = '', quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') {
      quoted = true;
    } else if (ch === ',') {
      fields.push(field); field = '';
    } else {
      field += ch;
    }
  }
  if (quoted) throw new Error('Unterminated quoted CSV field');
  fields.push(field);
  return fields;
}

export function previewTableHeaders(text) {
  const cleaned = text.replace(/^\uFEFF/, '');
  const firstLine = cleaned.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = detectDelimiter(firstLine);
  const headers = parseDelimitedRow(firstLine, delimiter);
  if (headers.some(value => !value) || new Set(headers).size !== headers.length) {
    throw new Error('Empty or duplicate table headers');
  }
  return { headers, delimiter };
}

export function parseNewick(text) {
  const tokens = /\s+|\[[^\]]*\]|'(?:''|[^'])*'|[(),:;]|[^\s(),:;\[\]']+/y;
  let offset = 0;
  function read() {
    while (offset < text.length) {
      tokens.lastIndex = offset;
      const match = tokens.exec(text);
      if (!match) throw new Error(`Invalid Newick token at offset ${offset}`);
      offset = tokens.lastIndex;
      if (!/^[\s[]/.test(match[0])) return match[0];
    }
    return null;
  }
  let token = read();
  const stack = [];
  let root;
  const isLabel = value => value !== null && !'(),:;'.includes(value);
  function suffix(node) {
    if (isLabel(token)) {
      node.name = token.startsWith("'") ? token.slice(1, -1).replaceAll("''", "'") : token;
      token = read();
    }
    if (token === ':') {
      token = read();
      if (token === null || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(token)) throw new Error('Invalid branch length');
      const length = Number(token);
      if (!Number.isFinite(length) || length < NEGATIVE_EPSILON) throw new Error('Invalid branch length');
      node.length = length < 0 ? 0 : length;
      token = read();
    }
  }
  let expectNode = true;
  for (;;) {
    if (expectNode) {
      if (token !== '(' && !isLabel(token)) throw new Error('Expected a named tip or subtree');
      const node = { name: '', children: [] };
      if (stack.length) stack.at(-1).children.push(node);
      else root = node;
      if (token === '(') { stack.push(node); token = read(); }
      else { suffix(node); if (!node.name) throw new Error('Empty tip label'); expectNode = false; }
    } else if (token === ',' && stack.length) {
      token = read(); expectNode = true;
    } else if (token === ')' && stack.length) {
      token = read(); suffix(stack.pop());
    } else if (token === ';' && !stack.length && read() === null) {
      return root;
    } else throw new Error('Expected exactly one complete Newick tree');
  }
}

export function importProject(newick, tableText, idColumn, variantColumn) {
  const lines = tableText.replace(/^\uFEFF/, '').split(/\r?\n/);
  const headerLine = lines.shift() ?? '';
  const delimiter = detectDelimiter(headerLine);
  const headers = parseDelimitedRow(headerLine, delimiter);
  if (headers.some(value => !value) || new Set(headers).size !== headers.length) throw new Error('Empty or duplicate table headers');
  const id = headers.indexOf(idColumn), variant = headers.indexOf(variantColumn);
  if (id < 0 || variant < 0 || id === variant) throw new Error('Select distinct ID and variant columns');
  const rows = [];
  const records = lines.flatMap((line, i) => {
    if (line === '') return [];
    const fields = parseDelimitedRow(line, delimiter);
    if (fields.length !== headers.length) throw new Error(`Incorrect table field count on line ${i + 2}`);
    rows.push(fields);
    return [{ id: fields[id], variant: fields[variant] }];
  });
  const root = parseNewick(newick);
  const layout = layoutTree(root);
  const tipIds = layout.tips.map(point => point.node.name);
  const annotations = joinAnnotations(tipIds, records);
  const metadata = joinMetadataTable(tipIds, headers, rows, idColumn);
  return { root, layout, annotations, metadata, idColumn, variantColumn };
}
