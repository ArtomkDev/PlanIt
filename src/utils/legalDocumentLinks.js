import legalMetadata from "../config/legalMetadata.generated.json";
import { WEBSITE_URL } from "../config/website.cjs";

import { normalizeLanguage } from "./i18n";

export const getLegalDocumentLocale = normalizeLanguage;

export const getLegalDocumentBrowserUrl = (documentType, lang) => {
  const { slug } = Object.hasOwn(legalMetadata, documentType) ? legalMetadata[documentType] : legalMetadata.privacy;
  const locale = getLegalDocumentLocale(lang);

  return `${WEBSITE_URL}/${locale}/wiki/${slug}`;
};
