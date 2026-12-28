import { Component, type ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle, Button } from "@second-brain/ui";
import { ru } from "../i18n/ru";

interface Props {
  children: ReactNode;
  // Extra way out of the failed page, e.g. a link to the plugins screen.
  action?: ReactNode;
  // The fallback sits on a reading panel when the page has no panel of its own around it.
  surface?: boolean;
}

interface State {
  failed: boolean;
}

// Catches a screen's render error so the menu and status bar keep working. Shell keys it by pathname, so navigation resets it.
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error): void {
    // Only the name: the message may contain user data.
    console.error("[ui] page failed to render", error.name);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const alert = (
      <Alert variant="destructive" className="max-w-xl">
        <AlertTitle>{ru["boundary.title"]}</AlertTitle>
        <AlertDescription>
          <p>{ru["boundary.hint"]}</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => this.setState({ failed: false })}>
            {ru["state.retry"]}
          </Button>
          {this.props.action}
        </AlertDescription>
      </Alert>
    );
    if (!this.props.surface) return alert;
    return <div className="panel-read rounded-[18px] p-6">{alert}</div>;
  }
}
