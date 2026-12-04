import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected application error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0A1310] text-[#F7F2E7] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#111E19] border border-[#243930] rounded-2xl p-6 space-y-4 shadow-2xl">
            <h2 className="text-xl font-display font-bold text-[#FDE68A]">
              Something Went Wrong
            </h2>
            <p className="text-sm text-[#A1B0A8] leading-relaxed">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#E03E24] text-white text-sm font-semibold hover:bg-[#C8321A] transition-colors cursor-pointer"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
