import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { kernel } from "../kernel";
import { errorMessage } from "../errors";

interface KernelBoundaryProps {
  moduleId: string;
  onReset?: () => void;
  children: React.ReactNode;
}

interface KernelBoundaryState {
  error: Error | null;
}

/**
 * Граница ошибок модуля: падение рендера одного модуля не уносит всё
 * приложение, а превращается в компактную карточку с перезапуском.
 */
class KernelBoundary extends React.Component<KernelBoundaryProps, KernelBoundaryState> {
  state: KernelBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): KernelBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error): void {
    kernel.reportFault(this.props.moduleId, error, "render");
  }

  private reset = (): void => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  render(): React.ReactNode {
    const error = this.state.error;
    if (!error) return this.props.children;
    return (
      <div className="module-host-state is-error" role="alert">
        <span className="module-host-icon">
          <AlertTriangle aria-hidden />
        </span>
        <p className="module-host-title">Модуль «{this.props.moduleId}» упал при отрисовке</p>
        <p className="module-host-text">{errorMessage(error)}</p>
        <div className="module-host-actions">
          <button type="button" className="module-host-btn" onClick={this.reset}>
            <RotateCcw aria-hidden />
            <span>Перезапустить модуль</span>
          </button>
        </div>
      </div>
    );
  }
}

export default KernelBoundary;
