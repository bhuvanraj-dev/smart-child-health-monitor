import React from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { LIGHT_PALETTE, ThemePalette, useTheme } from "../theme/ThemeProvider";

interface ErrorBoundaryProps {
  children: React.ReactNode;
  palette?: ThemePalette;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  resetCounter: number;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    resetCounter: 0,
  };

  static getDerivedStateFromError(_error: unknown): Partial<ErrorBoundaryState> {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _errorInfo: React.ErrorInfo): void {
    // Keep internal stack traces and user data out of rendered fallback UI.
  }

  handleRetry = (): void => {
    this.setState((prev) => ({
      hasError: false,
      resetCounter: prev.resetCounter + 1,
    }));
    this.props.onReset?.();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return (
        <React.Fragment key={this.state.resetCounter}>
          {this.props.children}
        </React.Fragment>
      );
    }

    const activePalette = this.props.palette || LIGHT_PALETTE;
    return (
      <View
        style={[
          styles.container,
          { backgroundColor: activePalette.background },
        ]}
      >
        <ScrollView contentContainerStyle={styles.scroll}>
          <View
            style={[
              styles.card,
              {
                backgroundColor: activePalette.surface,
                borderColor: activePalette.border,
              },
            ]}
          >
            <Text style={[styles.eyebrow, { color: activePalette.primary }]}>
              SMART CHILD HEALTH MONITOR
            </Text>
            <Text style={[styles.title, { color: activePalette.heading }]}>
              Display Temporarily Interrupted
            </Text>
            <Text style={[styles.message, { color: activePalette.muted }]}>
              The app encountered an unexpected rendering issue. Your session and child monitoring records remain safe.
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={this.handleRetry}
              style={[
                styles.button,
                { backgroundColor: activePalette.primary },
              ]}
            >
              <Text style={[styles.buttonText, { color: activePalette.primaryText }]}>
                Reload Screen
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>
    );
  }
}

export const ThemeAwareErrorBoundary: React.FC<{
  children: React.ReactNode;
  onReset?: () => void;
}> = ({ children, onReset }) => {
  const { palette } = useTheme();
  return (
    <ErrorBoundary palette={palette} onReset={onReset}>
      {children}
    </ErrorBoundary>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scroll: {
    flexGrow: 1,
    justifyContent: "center",
    padding: 24,
  },
  card: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 20,
    gap: 12,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.1,
  },
  title: {
    fontSize: 22,
    fontWeight: "700",
  },
  message: {
    fontSize: 14,
    lineHeight: 20,
  },
  button: {
    marginTop: 6,
    borderRadius: 12,
    paddingVertical: 13,
    paddingHorizontal: 16,
    alignItems: "center",
  },
  buttonText: {
    fontSize: 15,
    fontWeight: "700",
  },
});
