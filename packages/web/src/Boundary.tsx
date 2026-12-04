import { Component, type ReactNode } from 'react';

/** One plugin's crash stays in its own slot. */
export class Boundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <p role="alert" className="p-3 text-sm text-red-500">
        A plugin failed here: {this.state.error.message}
      </p>
    );
  }
}
