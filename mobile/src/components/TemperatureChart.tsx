import React from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Line, Polyline, Text as SvgText } from "react-native-svg";
import { useTheme } from "../theme/ThemeProvider";

export interface ChartPoint {
  label: string;
  value: number;
  baseline?: number | null;
}

interface Props {
  points: ChartPoint[];
  height?: number;
  showThreshold?: boolean;
}

export const TemperatureChart: React.FC<Props> = ({
  points,
  height = 190,
  showThreshold = true,
}) => {
  const { palette } = useTheme();
  const width = 320;
  const padLeft = 38;
  const padRight = 14;
  const padTop = 16;
  const padBottom = 26;

  const validPoints = points.filter((p) => Number.isFinite(p.value));

  if (!validPoints.length) {
    return (
      <View style={[styles.empty, { height, borderColor: palette.border, backgroundColor: palette.surfaceSubtle }]}>
        <Text style={{ color: palette.muted }}>No readings in this window.</Text>
      </View>
    );
  }

  const values = validPoints.flatMap((p) =>
    p.baseline != null && Number.isFinite(p.baseline)
      ? [p.value, p.baseline, 38.0]
      : [p.value, 38.0]
  );
  const minVal = Math.floor((Math.min(...values) - 0.3) * 10) / 10;
  const maxVal = Math.ceil((Math.max(...values) + 0.3) * 10) / 10;
  const span = Math.max(0.5, maxVal - minVal);

  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const toX = (idx: number) =>
    validPoints.length === 1
      ? padLeft + innerW / 2
      : padLeft + (idx / (validPoints.length - 1)) * innerW;

  const toY = (val: number) =>
    padTop + innerH - ((val - minVal) / span) * innerH;

  const tempLine = validPoints.map((p, i) => `${toX(i)},${toY(p.value)}`).join(" ");
  const baselinePts = validPoints
    .map((p, i) =>
      p.baseline != null && Number.isFinite(p.baseline) ? `${toX(i)},${toY(p.baseline)}` : null
    )
    .filter(Boolean)
    .join(" ");

  const thresholdY = toY(38.0);
  const ticks = [minVal, minVal + span / 2, maxVal];
  const hasBaseline = baselinePts.length > 0;

  return (
    <View style={styles.wrap}>
      <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
        {ticks.map((tick, idx) => {
          const y = toY(tick);
          return (
            <React.Fragment key={idx}>
              <Line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke={palette.chartGrid}
                strokeWidth={1}
              />
              <SvgText
                x={4}
                y={y + 4}
                fontSize="10"
                fill={palette.muted}
              >
                {tick.toFixed(1)}
              </SvgText>
            </React.Fragment>
          );
        })}

        {showThreshold && (
          <Line
            x1={padLeft}
            y1={thresholdY}
            x2={width - padRight}
            y2={thresholdY}
            stroke={palette.fever}
            strokeWidth={1.2}
            strokeDasharray="4,4"
          />
        )}

        {baselinePts.length > 0 && (
          <Polyline
            points={baselinePts}
            fill="none"
            stroke={palette.muted}
            strokeWidth={1.6}
            strokeDasharray="5,4"
          />
        )}

        <Polyline
          points={tempLine}
          fill="none"
          stroke={palette.primary}
          strokeWidth={2.4}
        />

        {validPoints.map((p, idx) => (
          <Circle
            key={idx}
            cx={toX(idx)}
            cy={toY(p.value)}
            r={validPoints.length > 25 ? 2 : 3.5}
            fill={p.value >= 38.0 ? palette.fever : palette.primary}
          />
        ))}

        <SvgText x={padLeft} y={height - 6} fontSize="9" fill={palette.muted}>
          {validPoints[0].label}
        </SvgText>
        {validPoints.length > 1 && (
          <SvgText
            x={width - padRight}
            y={height - 6}
            fontSize="9"
            fill={palette.muted}
            textAnchor="end"
          >
            {validPoints[validPoints.length - 1].label}
          </SvgText>
        )}
      </Svg>

      <View style={styles.legendRow}>
        <View style={styles.legendItem}>
          <View style={[styles.legendSwatch, { backgroundColor: palette.primary }]} />
          <Text style={[styles.legendText, { color: palette.muted }]}>Actual</Text>
        </View>
        {hasBaseline && (
          <View style={styles.legendItem}>
            <View style={[styles.legendDash, { borderColor: palette.muted }]} />
            <Text style={[styles.legendText, { color: palette.muted }]}>Baseline</Text>
          </View>
        )}
        {showThreshold && (
          <View style={styles.legendItem}>
            <View style={[styles.legendDash, { borderColor: palette.fever }]} />
            <Text style={[styles.legendText, { color: palette.fever }]}>38.0 °C threshold</Text>
          </View>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { width: "100%" },
  empty: {
    borderWidth: 1,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  legendRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
    paddingHorizontal: 8,
    marginTop: 4,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  legendSwatch: {
    width: 12,
    height: 3,
    borderRadius: 2,
  },
  legendDash: {
    width: 12,
    height: 0,
    borderTopWidth: 2,
    borderStyle: "dashed",
  },
  legendText: {
    fontSize: 11,
    fontWeight: "600",
  },
});
