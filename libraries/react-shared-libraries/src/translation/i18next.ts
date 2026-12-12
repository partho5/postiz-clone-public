import i18next from 'i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import resourcesToBackend from 'i18next-resources-to-backend';
import { initReactI18next } from 'react-i18next/initReactI18next';
import { fallbackLng, languages, defaultNS } from './i18n.config';
import { PRODUCT_NAME } from '@gitroom/helpers/brand/brand.identity';
const runsOnServerSide = typeof window === 'undefined';

i18next
  .use(initReactI18next)
  .use(LanguageDetector)
  .use(
    resourcesToBackend((language: any, namespace: any) => {
      return import(`./locales/${language}/${namespace}.json`);
    })
  )
  .init({
    supportedLngs: languages,
    fallbackLng,
    lng: undefined,
    fallbackNS: defaultNS,
    defaultNS,
    detection: {
      order: ['cookie', 'header'],
    },
    // the product name is injected into every string as {{productName}}; React escapes text itself, so
    // i18next must not (an apostrophe in a value showed as &#39;)
    interpolation: {
      escapeValue: false,
      defaultVariables: { productName: PRODUCT_NAME },
    },
    preload: runsOnServerSide ? languages : [],
  });

export default i18next;
