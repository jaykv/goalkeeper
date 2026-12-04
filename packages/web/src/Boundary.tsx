import { Component, type ReactNode } from 'react';

/** One integration's crash stays in its own slot. */
export class Boundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <p role="alert" className="p-3 text-sm text-red-700 dark:text-red-400">
        An integration failed here: {this.state.error.message}
      </p>
    );
  }
}
