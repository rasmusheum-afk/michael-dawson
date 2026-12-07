// @md/ui: rooms, panels, canvas painters and design tokens.
// See the package table in docs/spec/systems/architecture.md for what this package may import.
export const PACKAGE = "ui" as const;
export { App, type AppProps } from "./App.tsx";
export { Deck, type DeckProps } from "./deck/Deck.tsx";
export * from "./deck/geometry.ts";
export { zoneAt, type Zone } from "./deck/zones.ts";
export { HistoryWindow, type HistoryWindowProps } from "./history/HistoryWindow.tsx";
