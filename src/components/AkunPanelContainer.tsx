// src/components/AkunPanelContainer.tsx
import React, { useState } from 'react';
import AkunPanel from './AkunPanel';
import { logger } from '../core/logger';

interface AkunPanelContainerProps {
  userId?: string;
  token?: string;
}

export default function AkunPanelContainer({ userId, token }: AkunPanelContainerProps) {
  const activeUserId = userId || (typeof window !== 'undefined' ? localStorage.getItem('warera_user_id') || '' : '');
  const activeToken = token || '';

  const [searchId, setSearchId] = useState<string | null>(() => {
    try {
      return localStorage.getItem('warera_akun_last') || null;
    } catch {
      return null;
    }
  });

  const handleSelectPlayer = (id: string | null) => {
    setSearchId(id);
    try {
      if (id) localStorage.setItem('warera_akun_last', id);
      else localStorage.removeItem('warera_akun_last');
    } catch (error) {
      logger.warn('SYS_ERROR', 'failed saving selected account', error);
    }
  };

  return (
    <AkunPanel
      userId={searchId || activeUserId}
      token={activeToken}
      isSearchResult={Boolean(searchId && searchId !== activeUserId)}
      onSelectPlayer={handleSelectPlayer}
      onClearSearch={() => handleSelectPlayer(null)}
    />
  );
}
