import React from 'react';
import { logger } from '../core/logger';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  label?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

// Menangkap error render di dalamnya agar 1 baris rusak tidak memutihkan
// seluruh halaman — sekaligus menampilkan pesannya buat diagnosis.
export default class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error): void {
    logger.error('SYS_ERROR', `ErrorBoundary:${this.props.label || 'section'}`, error);
  }

  render(): React.ReactNode {
    if (this.state.error) {
      return (
        <div className="border border-rose-500/30 bg-rose-950/10 rounded-xl p-3 text-[11px]">
          <div className="font-bold text-rose-400 mb-1">
            Bagian “{this.props.label || 'ini'}” gagal tampil — app aman.
          </div>
          <div className="font-mono text-[10px] text-slate-400 break-words">
            {String(this.state.error?.message || this.state.error)}
          </div>
          <button
            onClick={() => this.setState({ error: null })}
            className="mt-2 text-[10px] font-bold text-sky-400 hover:text-sky-300 underline cursor-pointer"
          >
            Coba lagi
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
