// src/i18n/I18nContext.tsx
import React, { createContext, useContext, useState, useEffect } from 'react';
import { translations, Language } from './translations';
import { logger } from '../core/logger';

interface I18nContextType {
  lang: Language;
  setLang: (lang: Language) => void;
  t: (key: keyof typeof translations['id']) => string;
}

const I18nContext = createContext<I18nContextType>({
  lang: 'id',
  setLang: () => {},
  t: (key) => key,
});

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Language>(() => {
    try {
      const saved = localStorage.getItem('warera_lang');
      if (saved === 'en' || saved === 'id') return saved;
    } catch (error) {
      logger.warn('SYS_ERROR', 'failed reading language preference', error);
    }
    return 'id'; // default ID
  });

  const setLang = (newLang: Language) => {
    setLangState(newLang);
    try {
      localStorage.setItem('warera_lang', newLang);
    } catch (error) {
      logger.warn('SYS_ERROR', 'failed saving language preference', error);
    }
  };

  const t = (key: keyof typeof translations['id']): string => {
    const dict = translations[lang] || translations['id'];
    return dict[key] || translations['id'][key] || key;
  };

  return (
    <I18nContext.Provider value={{ lang, setLang, t }}>
      {children}
    </I18nContext.Provider>
  );
};

export const useI18n = () => useContext(I18nContext);
