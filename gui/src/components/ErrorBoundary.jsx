import { Component } from "react";

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error("[ErrorBoundary] Caught render error:", error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: "100vh",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: "24px",
            background: "var(--bg-primary, #0f1117)",
            color: "var(--text-primary, #f4f4f5)",
            textAlign: "center",
            gap: "12px",
          }}
        >
          <h2 style={{ margin: 0, fontSize: "20px" }}>
            Something went wrong in the UI
          </h2>
          <p
            style={{
              margin: 0,
              maxWidth: "520px",
              fontSize: "13px",
              opacity: 0.75,
              wordBreak: "break-word",
            }}
          >
            {this.state.error?.message || "Unexpected rendering error"}
          </p>
          <button
            onClick={() => window.location.reload()}
            style={{
              marginTop: "8px",
              padding: "8px 16px",
              borderRadius: "8px",
              border: "none",
              background: "var(--accent, #6366f1)",
              color: "#fff",
              cursor: "pointer",
              fontWeight: 600,
            }}
          >
            Reload App
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
