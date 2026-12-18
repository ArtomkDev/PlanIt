import { SaxesParser } from 'saxes';
import contract from './contract.cjs';

const { RecognitionError, MAX_FILES } = contract;
const invalid = () => { throw new RecognitionError('invalid'); };
const tooLarge = () => { throw new RecognitionError('size', 413); };

export function readWordBody(parts) {
  const decode = name => parts.has(name) ? new TextDecoder().decode(parts.get(name)) : '';
  const document = decode('word/document.xml');
  const relations = 'word/_rels/document.xml.rels';
  if (!document || !decode('[Content_Types].xml').includes('wordprocessingml.document.main+xml')) invalid();
  const targets = new Map();
  if (parts.has(relations)) {
    const links = new SaxesParser();
    links.on('doctype', invalid);
    links.on('opentag', ({ name, attributes }) => {
      if (name !== 'Relationship' || attributes.TargetMode === 'External') return;
      if (/^media\/[^/]+$/.test(attributes.Target)) targets.set(attributes.Id, 'word/' + attributes.Target);
    });
    links.write(decode(relations)).close();
  }
  const pictures = new Set();
  let text = '';
  let inText = false;
  let depth = 0;
  let inCell = false;
  const parser = new SaxesParser({ xmlns: true });
  parser.on('doctype', invalid);
  parser.on('opentag', node => {
    if (++depth > 80) tooLarge();
    if (depth === 1 && node.local !== 'document') invalid();
    if (['altChunk', 'object', 'pict', 'vanish'].includes(node.local)) throw new RecognitionError('convert');
    if (node.local === 'blip') {
      const target = targets.get(node.attributes['r:embed']?.value);
      if (!target || !parts.has(target)) throw new RecognitionError('convert');
      pictures.add(target);
      if (pictures.size > MAX_FILES) tooLarge();
    }
    if (node.local === 't') inText = true;
    if (node.local === 'tc') {
      inCell = true;
      text += ' | ';
    }
    if (node.local === 'tr') text += '\n';
    if (node.local === 'tab' || node.local === 'br') text += ' ';
    if (node.local === 'vMerge') text += '[vertical merge]';
    if (node.local === 'gridSpan') text += '[span ' + (Number(node.attributes['w:val']?.value) || 1) + ']';
  });
  parser.on('text', value => { if (inText) text += value; });
  parser.on('closetag', node => {
    depth--;
    if (node.local === 't') inText = false;
    if (node.local === 'tc') inCell = false;
    if (node.local === 'p') text += inCell ? ' ' : '\n';
    if (text.length > 16_000) tooLarge();
  });
  parser.write(document).close();
  return { text, pictures };
}
