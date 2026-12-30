const fs = require("fs");
const path = require("path");
const { createHash } = require("crypto");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const DEFAULT_SOURCE_DIR = path.join(PROJECT_ROOT, "content", "legal");
const SOURCE_DIR = process.env.PLANIT_LEGAL_SOURCE_DIR
  ? path.resolve(process.env.PLANIT_LEGAL_SOURCE_DIR)
  : DEFAULT_SOURCE_DIR;
const OUTPUT_FILE = path.join(PROJECT_ROOT, "src", "config", "legalDocuments.generated.js");
const METADATA_FILE = path.join(PROJECT_ROOT, "src", "config", "legalMetadata.generated.json");
const WEBSITE_LEGAL_DIR = process.env.PLANIT_LEGAL_WEBSITE_DIR
  ? path.resolve(process.env.PLANIT_LEGAL_WEBSITE_DIR)
  : path.resolve(PROJECT_ROOT, "..", "planit-website", "public", "content", "legal");
const SHOULD_SYNC_WEBSITE = process.env.PLANIT_LEGAL_SYNC_WEBSITE !== "0";

const DOCUMENTS = [
  { type: "privacy", file: "privacy.mdx" },
  { type: "terms", file: "terms.mdx" },
  { type: "cookies", file: "cookies.mdx" },
  { type: "delete", file: "delete.mdx" },
  { type: "licenses", file: "licenses.mdx" },
  { type: "provider", file: "provider.mdx", websiteOnly: true },
];

const HTML_ENTITIES = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"',
  ndash: "-",
  mdash: "-",
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
};

function decodeEntities(value) {
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity) => {
    if (entity.startsWith("#x")) {
      return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    }
    if (entity.startsWith("#")) {
      return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
    }
    return HTML_ENTITIES[entity] || match;
  });
}

function stripTags(value) {
  return value
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(p|li|dd|dt|th|td|h2|h3)>/gi, " ")
    .replace(/<[^>]+>/g, " ");
}

function resolveMetadataExpression(fragment, metadata) {
  return fragment.replace(/\{legalMetadata\.([A-Za-z0-9_]+)\}/g, (_match, key) => (
    Object.prototype.hasOwnProperty.call(metadata, key) ? metadata[key] : ""
  ));
}

function textFromHtml(fragment, metadata) {
  const withMetadata = resolveMetadataExpression(fragment, metadata);
  const withLinks = withMetadata.replace(
    /<a\b[^>]*href=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi,
    (_match, _quote, href, label) => {
      const cleanLabel = decodeEntities(stripTags(resolveMetadataExpression(label, metadata)))
        .replace(/\s+/g, " ")
        .trim();
      const cleanHref = decodeEntities(href).trim();

      if (!cleanHref || cleanHref.startsWith("./") || cleanHref.startsWith("#")) {
        return cleanLabel;
      }

      if (cleanHref.startsWith("mailto:")) {
        const email = cleanHref.slice("mailto:".length).split("?")[0];
        return cleanLabel === email ? cleanLabel : `${cleanLabel} (${email})`;
      }

      return `${cleanLabel} (${cleanHref})`;
    },
  );

  return decodeEntities(stripTags(withLinks))
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?%)])/g, "$1")
    .replace(/([([])\s+/g, "$1")
    .trim();
}

function extractMetadata(mdx, sourceFile) {
  const match = mdx.match(/export\s+const\s+legalMetadata\s*=\s*({[\s\S]*?});/);

  if (!match) {
    throw new Error(`Missing legalMetadata export in ${sourceFile}`);
  }

  return {
    metadata: JSON.parse(match[1]),
    content: mdx.slice(match.index + match[0].length),
  };
}

function getTagText(fragment, tagName, metadata) {
  const match = fragment.match(new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i"));
  return match ? textFromHtml(match[1], metadata) : "";
}

function removeFirstTag(fragment, tagName) {
  return fragment.replace(new RegExp(`<${tagName}\\b[^>]*>[\\s\\S]*?<\\/${tagName}>`, "i"), "");
}

function getClassName(fragment) {
  const match = fragment.match(/className=(["'])(.*?)\1/i);
  return match ? match[2] : "";
}

function extractTopLevelDivsBeforeSections(content) {
  const firstSectionIndex = content.search(/<section\b/i);
  const preSectionContent = firstSectionIndex === -1 ? content : content.slice(0, firstSectionIndex);
  const divs = [];
  const divRe = /<div\b[^>]*>([\s\S]*?)<\/div>/gi;
  let match;

  while ((match = divRe.exec(preSectionContent)) !== null) {
    divs.push({
      attributes: match[0].slice(0, match[0].indexOf(">") + 1),
      body: match[1],
    });
  }

  return divs;
}

function parseIntroSection(div, metadata, index) {
  const className = getClassName(div.attributes);
  const heading = getTagText(div.body, "strong", metadata);
  const contentWithoutHeading = removeFirstTag(div.body, "strong");
  const blocks = parseBlocks(contentWithoutHeading, metadata);

  if (!heading && blocks.length === 0) {
    return null;
  }

  return {
    title: heading || metadata.summary || `Notice ${index + 1}`,
    kind: className || "intro",
    blocks,
  };
}

function parseBlocks(fragment, metadata) {
  const blocks = [];
  const tokenRe = /<(h3|p|li|dt|dd|tr|strong|a)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match;
  let pendingDefinitionTerm = null;

  while ((match = tokenRe.exec(fragment)) !== null) {
    const [, tagName, innerHtml] = match;

    if (tagName.toLowerCase() === "tr") {
      const cells = [];
      const cellRe = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
      let cellMatch;

      while ((cellMatch = cellRe.exec(innerHtml)) !== null) {
        const cellText = textFromHtml(cellMatch[1], metadata);
        if (cellText) {
          cells.push(cellText);
        }
      }

      if (cells.length > 0) {
        blocks.push({ type: "tableRow", cells });
      }
      continue;
    }

    const text = textFromHtml(innerHtml, metadata);

    if (!text) {
      continue;
    }

    if (tagName === "p" && /^<a href="\.\/provider">[^<]+<\/a>$/.test(innerHtml.trim())) {
      blocks.push({ type: "link", documentType: "provider", text });
      continue;
    }

    switch (tagName.toLowerCase()) {
      case "h3":
      case "strong":
        blocks.push({ type: "subheading", text });
        break;
      case "a":
        blocks.push({ type: "paragraph", text });
        break;
      case "li":
        blocks.push({ type: "bullet", text });
        break;
      case "dt":
        pendingDefinitionTerm = text;
        break;
      case "dd":
        if (pendingDefinitionTerm) {
          blocks.push({
            type: "definition",
            term: pendingDefinitionTerm,
            text,
          });
          pendingDefinitionTerm = null;
        } else {
          blocks.push({ type: "paragraph", text });
        }
        break;
      case "p":
      default:
        blocks.push({ type: "paragraph", text });
        break;
    }
  }

  return blocks;
}

function parseSections(content, metadata) {
  const sections = [];
  const sectionRe = /<section\b[^>]*>([\s\S]*?)<\/section>/gi;
  let match;

  for (const [index, div] of extractTopLevelDivsBeforeSections(content).entries()) {
    const introSection = parseIntroSection(div, metadata, index);
    if (introSection) {
      sections.push(introSection);
    }
  }

  while ((match = sectionRe.exec(content)) !== null) {
    const sectionHtml = match[1];
    const title = getTagText(sectionHtml, "h2", metadata);
    const body = removeFirstTag(sectionHtml, "h2");
    const blocks = parseBlocks(body, metadata);

    if (title || blocks.length > 0) {
      sections.push({
        title: title || `Section ${sections.length + 1}`,
        kind: "section",
        blocks,
      });
    }
  }

  return sections;
}

function parseDocument(documentConfig, language = "en") {
  const sourceFile = path.join(SOURCE_DIR, language === "en" ? "" : language, documentConfig.file);
  const mdx = fs.readFileSync(sourceFile, "utf8");
  const { metadata, content } = extractMetadata(mdx, sourceFile);

  return {
    ...metadata,
    type: documentConfig.type,
    effectiveDateLine: `${metadata.effectiveDateLabel} ${metadata.effectiveDateDisplay}`,
    sourceFile: path.relative(PROJECT_ROOT, sourceFile).replace(/\\/g, "/"),
    sections: parseSections(content, metadata),
  };
}

function validateTranslation(original, translated, config) {
  const source = fs.readFileSync(path.join(SOURCE_DIR, config.file), "utf8").replace(/\r\n/g, "\n");
  const hash = createHash("sha256").update(source).digest("hex");
  if (translated.translationSourceHash !== hash) throw new Error("Outdated legal translation: " + config.file);
  for (const key of ["slug", "version", "effectiveDate"]) {
    if (original[key] !== translated[key]) throw new Error("Legal metadata mismatch: " + config.file + " " + key);
  }
  if (original.sections.length !== translated.sections.length) throw new Error("Incomplete legal translation: " + config.file);
  original.sections.forEach((section, index) => {
    const translation = translated.sections[index];
    if (!translation.title || section.kind !== translation.kind || section.blocks.length !== translation.blocks.length) {
      throw new Error("Legal section mismatch: " + config.file + " section " + index);
    }
    section.blocks.forEach((block, blockIndex) => {
      const target = translation.blocks[blockIndex];
      if (block.type !== target.type || block.documentType !== target.documentType || (block.cells && block.cells.length !== target.cells?.length)) {
        throw new Error("Legal block mismatch: " + config.file + " section " + index);
      }
      for (const key of ["text", "term"]) {
        if (block[key] && !target[key]?.trim()) throw new Error("Empty legal translation: " + config.file);
      }
      const urls = (JSON.stringify(block).match(/https?:\/\/[^\s"<>)]*/g) || []).sort();
      const translatedUrls = (JSON.stringify(target).match(/https?:\/\/[^\s"<>)]*/g) || []).sort();
      if (JSON.stringify(urls) !== JSON.stringify(translatedUrls)) throw new Error("Legal links mismatch: " + config.file + " section " + index + " block " + blockIndex);
    });
  });
}

function buildGeneratedSource(documents, ukrainianDocuments) {
  const types = Object.fromEntries(documents.map((document) => [document.type, document.type]));
  const source = `// This file is generated by scripts/generate-legal-documents.js.
// Source of truth: content/legal/*.mdx and content/legal/uk/*.mdx
// Do not edit this file manually.

import { normalizeLanguage } from "../utils/i18n";

export const LEGAL_DOCUMENT_TYPES = ${JSON.stringify(types, null, 2)};

export const LEGAL_DOCUMENTS = ${JSON.stringify(
    Object.fromEntries(documents.map((document) => [document.type, document])),
    null,
    2,
  )};

export const LEGAL_DOCUMENTS_UK = ${JSON.stringify(Object.fromEntries(ukrainianDocuments.map((document) => [document.type, document])), null, 2)};

export const getLegalDocument = (documentType, language = "en") => {
  const documents = normalizeLanguage(language) === "uk" ? LEGAL_DOCUMENTS_UK : LEGAL_DOCUMENTS;
  return Object.hasOwn(documents, documentType) ? documents[documentType] : documents.privacy;
};
`;

  return `${source}\n`;
}

function ensureDirectoryFor(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function getDocumentSourceFile(documentConfig) {
  return path.join(SOURCE_DIR, documentConfig.file);
}

function getWebsiteTargetFile(documentConfig) {
  return path.join(WEBSITE_LEGAL_DIR, documentConfig.file);
}

function hasWebsiteLegalDirectory() {
  return fs.existsSync(WEBSITE_LEGAL_DIR);
}

function syncWebsiteDocuments() {
  if (!SHOULD_SYNC_WEBSITE) {
    return false;
  }

  if (!hasWebsiteLegalDirectory()) {
    console.warn(`PlanIt website legal directory not found at ${WEBSITE_LEGAL_DIR}. Skipping website MDX sync.`);
    return false;
  }

  for (const documentConfig of DOCUMENTS) {
    const sourceFile = getDocumentSourceFile(documentConfig);
    const targetFile = getWebsiteTargetFile(documentConfig);
    ensureDirectoryFor(targetFile);
    fs.copyFileSync(sourceFile, targetFile);
  }

  return true;
}

function assertWebsiteDocumentsCurrent() {
  if (!SHOULD_SYNC_WEBSITE || !hasWebsiteLegalDirectory()) {
    return;
  }

  for (const documentConfig of DOCUMENTS) {
    const sourceFile = getDocumentSourceFile(documentConfig);
    const targetFile = getWebsiteTargetFile(documentConfig);
    const sourceContent = fs.readFileSync(sourceFile, "utf8");
    const targetContent = fs.existsSync(targetFile) ? fs.readFileSync(targetFile, "utf8") : "";

    if (sourceContent !== targetContent) {
      throw new Error(`Website legal MDX is out of date: ${targetFile}. Run npm run legal:sync.`);
    }
  }
}

function main() {
  const checkOnly = process.argv.includes("--check");

  if (!fs.existsSync(SOURCE_DIR)) {
    throw new Error(`Legal MDX source not found at ${SOURCE_DIR}`);
  }

  const documents = DOCUMENTS.map((config) => parseDocument(config));
  const ukrainianDocuments = DOCUMENTS.map((config, index) => {
    const translated = parseDocument(config, "uk");
    validateTranslation(documents[index], translated, config);
    return translated;
  });
  const inApp = (_, index) => !DOCUMENTS[index].websiteOnly;
  const metadata = Object.fromEntries(documents.map(({ type, slug, version }) => [type, { slug, version }]));
  const outputs = [
    [OUTPUT_FILE, buildGeneratedSource(documents.filter(inApp), ukrainianDocuments.filter(inApp))],
    [METADATA_FILE, JSON.stringify(metadata, null, 2) + "\n"],
  ];

  if (checkOnly) {
    for (const [file, source] of outputs) {
      if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== source) {
        throw new Error(`${path.basename(file)} is out of date. Run npm run legal:sync.`);
      }
    }
    assertWebsiteDocumentsCurrent();
    return;
  }

  for (const [file, source] of outputs) {
    ensureDirectoryFor(file);
    fs.writeFileSync(file, source, "utf8");
  }
  const syncedWebsite = syncWebsiteDocuments();
  console.log(`Generated ${documents.length} legal documents from ${SOURCE_DIR}`);
  if (syncedWebsite) {
    console.log(`Synced legal MDX to ${WEBSITE_LEGAL_DIR}`);
  }
}

main();
