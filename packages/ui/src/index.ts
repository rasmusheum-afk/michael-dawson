// @md/ui: rooms, panels, canvas painters and design tokens.
// See the package table in docs/spec/systems/architecture.md for what this package may import.
export const PACKAGE = "ui" as const;
export { App, type AppProps } from "./App.tsx";
export { Deck, type DeckProps, type GridAction, type GridEdit, type Seam, type Flash, type TempoK } from "./deck/Deck.tsx";
export { Automation, type AutomationProps } from "./automation/Automation.tsx";
export * from "./deck/geometry.ts";
export { zoneAt, type Zone } from "./deck/zones.ts";
export { FxCard, FxWindows, type FxCardProps } from "./deck/ClipFx.tsx";
export { HistoryWindow, type HistoryWindowProps } from "./history/HistoryWindow.tsx";
export { Desk, type DeskProps, type DeskWindow, type NoiseAudition, type NoiseRequest, type NoiseStats, type NoiseView, type NoiseLook, type NoisePicture, type PanView, type PitchView, type BloomView, type BloomLoomView, type SatView, type SatLoud, type ChorusView, type ChorusQuadView, type ReverbQuadView, type ReverbAudition, type SpectralView, type DelayView, type SendCompView, type RiderAudition, type RiderView, type RiderLanesView, type EqSpectrum, type EqListen, type EqSolo, type EqReadout, type EqLevels, type CompView, type CompAudition } from "./desk/Desk.tsx";
export { zoneOf } from "./desk/windows.tsx";
export type { ShaperView } from "./desk/ShaperBody.tsx";
export { MASTER_MS_WHY } from "./desk/MasterStrip.tsx";
export { settleFaders } from "./desk/Slider.tsx";
export * from "./desk/taper.ts";
export * from "./desk/meq.ts";
export type { MeqView, MeqRefView, MeqRefAction, MeqHear } from "./desk/MeqWindow.tsx";
export type { MaxHear } from "./desk/MaxWindow.tsx";
export * from "./desk/max.ts";
export * from "./desk/metrics.ts";
export { maxGeo1, maxGeo2, maxHandles1, maxHandles2, maxPx1, maxPx2, g1lx as maxG1lx, g2lx as maxG2lx, MAX_COLOURS, type MaxHandle } from "./desk/maxPaint.ts";
export { BIG_SHARE, frameFor, useFill, useMovable, type Frame } from "./desk/movable.ts";
export { ExportPanel, type ExportPanelProps, type ExportPanelState } from "./export/ExportPanel.tsx";
export * from "./guide/entries.ts";
export * from "./guide/resolve.ts";
export { cardPlace, FaqWindow, GuideCard, ShortcutSheet, TourCard } from "./guide/Guide.tsx";
export * from "./guide/faq.ts";
export { alpha, readPalette, type Palette } from "./deck/paint.ts";
