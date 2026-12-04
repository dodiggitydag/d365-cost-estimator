import { Component, type ReactNode } from 'react';
import { RecoveryScreen } from './RecoveryScreen';

/**
 * Last resort. React unmounts the whole tree when a render throws, which leaves a
 * blank page and no way to reach Save JSON. Everything upstream is meant to stop a
 * bad state before it gets this far (see the store); this catches what was missed.
 */
export class ErrorBoundary extends Component<
  { children: ReactNode; reload?: () => void },
  { error: unknown; failed: boolean }
> {
  // `failed` is tracked apart from `error` because anything can be thrown,
  // including undefined.
  state = { error: undefined as unknown, failed: false };

  static getDerivedStateFromError(error: unknown) {
    return { error, failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <RecoveryScreen error={this.state.error} reload={this.props.reload} />;
  }
}
