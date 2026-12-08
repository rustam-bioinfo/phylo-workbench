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

function parseCommentMeta(comment) {
  const inner = comment.slice(1, -1).trim();
  const meta = {};
  if (inner.startsWith('&&NHX:')) {
    for (const part of inner.slice(6).split(':')) {
      const eq = part.indexOf('=');
      if (eq > 0) meta[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
    }
    return meta;
  }
  if (inner.startsWith('&')) {
    const body = inner.slice(1);
    let i = 0;
    while (i < body.length) {
      while (i < body.length && (body[i] === ',' || /\s/.test(body[i]))) i += 1;
      const eq = body.indexOf('=', i);
      if (eq < 0) break;
      const key = body.slice(i, eq).trim();
      i = eq + 1;
      let val = '';
      if (body[i] === '{') {
        const end = body.indexOf('}', i);
        val = end < 0 ? body.slice(i) : body.slice(i, end + 1);
        i = end < 0 ? body.length : end + 1;
      } else if (body[i] === '"' || body[i] === "'") {
        const q = body[i];
        i += 1;
        const start = i;
        while (i < body.length && body[i] !== q) i += 1;
        val = body.slice(start, i);
        if (i < body.length) i += 1;
      } else {
        const start = i;
        while (i < body.length && body[i] !== ',') i += 1;
        val = body.slice(start, i).trim();
      }
      if (key) meta[key] = val;
    }
  }
  return meta;
}

function extractNexus(text) {
  const commands = text
    .replace(/^\s*#nexus\b/i, '')
    .matchAll(/(?:'(?:''|[^'])*'|\[[^\]]*\]|[^;'\[])+;/g);
  const stripLeadingComments = value =>
    value.replace(/^(?:\s|\[[^\]]*\])*/, '');
  const decodeLabel = value =>
    value.replace(/^'|'$/g, '').replaceAll("''", "'");

  let inTrees = false;
  let foundTreesBlock = false;
  let tree = null;
  let translate = new Map();

  for (const [raw] of commands) {
    const command = stripLeadingComments(raw.slice(0, -1)).trim();

    if (/^begin\s+trees$/i.test(command)) {
      inTrees = true;
      foundTreesBlock = true;
      translate = new Map();
      continue;
    }

    if (!inTrees) continue;
    if (/^(?:end|endblock)$/i.test(command)) {
      inTrees = false;
      continue;
    }

    const translation = command.match(/^translate\s+([\s\S]*)$/i);
    if (translation) {
      const tokens = translation[1].match(/'(?:''|[^'])*'|[^\s,;]+/g) ?? [];
      for (let i = 0; i + 1 < tokens.length; i += 2) {
        translate.set(decodeLabel(tokens[i]), decodeLabel(tokens[i + 1]));
      }
      continue;
    }

    if (!/^(?:tree|utree)\b/i.test(command)) continue;
    if (tree) {
      throw new Error('NEXUS contains multiple trees. Export one tree and load it again.');
    }

    const definition = command.match(
      /^(?:tree|utree)\s+(?:\*\s*)?(?:'(?:''|[^'])*'|[^\s=]+)\s*=\s*([\s\S]+)$/i
    );
    if (!definition) throw new Error('Invalid NEXUS tree definition');
    tree = { newick: `${definition[1]};`, translate };
  }

  if (!foundTreesBlock) throw new Error('NEXUS file has no TREES block');
  if (!tree) throw new Error('NEXUS TREES block has no tree definition');
  return tree;
}

function applyTranslate(root, translate) {
  if (!translate.size) return root;
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node.children.length && translate.has(node.name)) {
      node.name = translate.get(node.name);
    }
    for (let i = 0; i < node.children.length; i += 1) stack.push(node.children[i]);
  }
  return root;
}

export function parseNewick(rawText) {
  const cleaned = rawText.replace(/^\uFEFF/, '');
  let text = cleaned;
  let translate = null;
  if (/^\s*#nexus\b/i.test(cleaned)) {
    const extracted = extractNexus(cleaned);
    text = extracted.newick;
    translate = extracted.translate;
  }
  const tokens = /\s+|\[[^\]]*\]|'(?:''|[^'])*'|[(),:;]|[^\s(),:;\[\]']+/y;
  let offset = 0;
  let pendingComments = [];
  function read() {
    while (offset < text.length) {
      tokens.lastIndex = offset;
      const match = tokens.exec(text);
      if (!match) throw new Error(`Invalid Newick token at offset ${offset}`);
      offset = tokens.lastIndex;
      const tok = match[0];
      if (tok[0] === '[') { pendingComments.push(tok); continue; }
      if (!/^\s/.test(tok)) return tok;
    }
    return null;
  }
  function attachComments(node) {
    if (!pendingComments.length) return;
    for (const c of pendingComments) {
      const parsed = parseCommentMeta(c);
      if (Object.keys(parsed).length) node.meta = { ...(node.meta ?? {}), ...parsed };
    }
    pendingComments = [];
  }
  let token = read();
  pendingComments = [];
  const stack = [];
  let root;
  const isLabel = value => value !== null && !'(),:;'.includes(value);
  function suffix(node) {
    attachComments(node);
    if (isLabel(token)) {
      node.name = token.startsWith("'") ? token.slice(1, -1).replaceAll("''", "'") : token;
      token = read();
      attachComments(node);
    }
    if (token === ':') {
      token = read();
      if (token === null || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(token)) throw new Error('Invalid branch length');
      const length = Number(token);
      if (!Number.isFinite(length) || length < NEGATIVE_EPSILON) throw new Error('Invalid branch length');
      node.length = length < 0 ? 0 : length;
      token = read();
      attachComments(node);
    }
  }
  let expectNode = true;
  for (;;) {
    if (expectNode) {
      if (token !== '(' && !isLabel(token)) throw new Error('Expected a named tip or subtree');
      const node = { name: '', children: [] };
      if (stack.length) stack.at(-1).children.push(node);
      else root = node;
      if (token === '(') { stack.push(node); token = read(); pendingComments = []; }
      else { suffix(node); if (!node.name) throw new Error('Empty tip label'); expectNode = false; }
    } else if (token === ',' && stack.length) {
      token = read(); pendingComments = []; expectNode = true;
    } else if (token === ')' && stack.length) {
      token = read(); suffix(stack.pop());
    } else if (token === ';' && !stack.length && read() === null) {
      return translate ? applyTranslate(root, translate) : root;
    } else throw new Error('Expected exactly one complete Newick tree');
  }
}

export function emptyMetadata() {
  return {
    annotations: { variants: new Map(), unmatched: [], missing: [], unused: [] },
    metadata: { columns: [], byTip: new Map(), valuesByColumn: new Map() },
    idColumn: '',
    variantColumn: '',
    hasMetadata: false
  };
}

export function attachMetadata(project, tableText, idColumn, variantColumn) {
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
  const tipIds = project.layout.tips.map(point => point.node.name);
  const annotations = joinAnnotations(tipIds, records);
  const metadata = joinMetadataTable(tipIds, headers, rows, idColumn);
  return { annotations, metadata, idColumn, variantColumn, hasMetadata: true };
}

export function importProject(newick, tableText = '', idColumn = '', variantColumn = '') {
  const root = parseNewick(newick);
  const seen = new Set();
  const duplicates = new Set();
  const pending = [root];

  while (pending.length) {
    const node = pending.pop();
    if (node.children.length) {
      for (const child of node.children) pending.push(child);
      continue;
    }
    if (seen.has(node.name)) duplicates.add(node.name);
    seen.add(node.name);
  }

  if (duplicates.size) {
    const preview = [...duplicates].slice(0, 10).join(', ');
    const remaining = duplicates.size > 10
      ? ` (and ${duplicates.size - 10} more)`
      : '';
    throw new Error(`Duplicate tree tip IDs: ${preview}${remaining}`);
  }

  const layout = layoutTree(root);
  const base = { root, layout };
  const meta = tableText && tableText.trim()
    ? attachMetadata(base, tableText, idColumn, variantColumn)
    : emptyMetadata();
  return { ...base, ...meta };
}
