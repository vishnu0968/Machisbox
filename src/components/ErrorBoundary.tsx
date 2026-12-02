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
        <div className="min-h-screen bg-[#F6F4EE] text-[#14181F] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-[#E4DFD3] rounded-2xl p-6 space-y-4 shadow-sm">
            <h2 className="text-xl font-display font-bold text-[#14181F]">
              Something Went Wrong
            </h2>
            <p className="text-sm text-[#5A6270] leading-relaxed">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-[#D9381E] text-white text-sm font-semibold hover:bg-[#be2e17] transition-colors cursor-pointer"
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
