import React from 'react';
import LazyScreen from '../../../components/LazyScreen';

const loadDocument = () => import('./LegalDocumentScreen.jsx');

export default function LegalDocumentScreen() {
  return <LazyScreen name="LegalDocument" load={loadDocument} />;
}
