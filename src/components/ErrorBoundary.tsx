import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  details?: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    try {
      const parsed = JSON.parse(error.message);
      if (parsed?.operationType && parsed?.error) {
        return {
          hasError: true,
          message: `Database permission or connectivity error during ${parsed.operationType} on ${parsed.path || 'workspace'}.`,
          details: parsed.error,
        };
      }
    } catch {
      // Standard error
    }
    return {
      hasError: true,
      message: error.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('ROADSHADOW ErrorBoundary caught error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F5F8F2] text-[#344B45] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-6 space-y-4 shadow-sm">
            <div className="flex items-center gap-3 text-[#D97868]">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h1 className="text-lg font-semibold text-[#344B45]">
                ROADSHOW Application Recovery
              </h1>
            </div>
            <p className="text-sm text-[#52645C] leading-relaxed">{this.state.message}</p>
            {this.state.details && (
              <pre className="text-xs font-mono bg-[#EDF4EC] border border-[#DCE5DC] rounded-lg p-3 text-[#344B45] overflow-x-auto">
                {this.state.details}
              </pre>
            )}
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '', details: undefined });
                window.location.reload();
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-[#344B45] hover:bg-[#2F7565] text-white rounded-full transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
